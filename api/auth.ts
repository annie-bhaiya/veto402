import {audit,production} from './operations.js';
import {inviteHash,team} from './team.js';
import {createHmac} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import type {Express,RequestHandler} from 'express';
import {matches} from './clearance.js';
import type {ScanStore} from './store.js';

export const url=process.env.SUPABASE_URL||'https://nhsasemkkdgygwiejlye.supabase.co';
const publishableKey=process.env.SUPABASE_PUBLISHABLE_KEY||'sb_publishable_FFnmO5X1JygJs0HP0DXeAQ_7sP4ZSHA';
if(!/^https:\/\/[a-z0-9.-]+$/.test(url)||!!process.env.SUPABASE_URL!==!!process.env.SUPABASE_PUBLISHABLE_KEY)throw Error('Configure a Supabase HTTPS origin and publishable key together');
const client=createClient(url,publishableKey,{global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(8000)})},auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
export async function verifySession(token:string){
  if(!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))return null;
  const {data:{user},error}=await client.auth.getUser(token);
  // Supabase uses status 0 for network failures. Only a rejected session
  // should prompt a user to sign in again.
  if(error){
    if(error.status===401||error.status===403||error.code==='bad_jwt'||error.code==='session_not_found')return null;
    throw error;
  }
  return user?.email_confirmed_at&&!user.is_anonymous?user.id:null;
}
export function installAuth(app:Express,store:ScanStore,operator:string|undefined,verify=verifySession){
  const {db}=store;
  db.exec('CREATE TABLE IF NOT EXISTS operator_links (user_id TEXT PRIMARY KEY, proof TEXT NOT NULL)');
  const proof=(id:string)=>createHmac('sha256',operator!).update(url+'|'+id).digest('hex');
  // Preserve a single existing local operator only after validating their existing proof.
  if(process.env.VETO_LOCAL_PREVIEW==='1'&&!production&&operator){
    const previous=db.prepare('SELECT * FROM operator_links LIMIT 2').all();
    if(previous.length===1&&matches(String(previous[0].proof),proof(String(previous[0].user_id)))){
      db.prepare("INSERT OR IGNORE INTO members SELECT ?,'owner',? WHERE NOT EXISTS(SELECT 1 FROM members)").run(previous[0].user_id,new Date().toISOString());
    }
  }
  async function identify(header:string){
    if(!operator||!header.startsWith('Bearer '))return null;
    const id=await verify(header.slice(7));
    if(!id)return null;
    const row=db.prepare('SELECT proof FROM operator_links WHERE user_id=?').get(id);
    const member=db.prepare('SELECT role FROM members WHERE id=?').get(id);
    const linked=!!member&&!!row&&matches(String(row.proof),proof(id));
    let recent=false,assured=true;
    if(production||process.env.VETO_MFA==='true'){
      // Only inspect assurance after getUser has authenticated this exact token.
      const claims=JSON.parse(Buffer.from(header.split('.')[1],'base64url').toString());
      assured=claims.sub===id&&claims.aal==='aal2';
      recent=assured&&claims.amr?.some((entry:{method:string;timestamp:number})=>
        entry.method==='totp'&&entry.timestamp>Date.now()/1000-900);
    }else recent=true;
    return {id,recent,assured,linked:linked&&assured,role:String(member?.role??'')};
  }
  app.get('/auth/config',(_req,res)=>res.json({url,publishableKey,mfa:production||process.env.VETO_MFA==="true",localPreview:process.env.VETO_LOCAL_PREVIEW==='1'}));
  app.post('/auth/link',async(req,res)=>{
    if(!operator){res.status(503).json({error:'Operator access has not been configured.'});return;}
    let user;
    try { user=await identify(req.get('authorization')??''); }
    catch {
      res.status(503).json({error:'The server could not check your session. Retry the access check in a moment.'});
      return;
    }
    if(!user){res.status(401).json({error:'Sign in again with a confirmed email address.'});return;}
    res.locals.user=user;
    if(!res.locals.allow('link:'+user.id,20))return;
    if(!user.recent){res.status(403).json({mfa:true,error:'Confirm your authenticator code.'});return;}
    if(!user.linked && req.body?.code!==undefined){
      const code=typeof req.body.code==='string'?req.body.code:'';
      const linked=store.immediate(()=>{
        const owner=db.prepare("SELECT id FROM members WHERE role='owner'").get();
        const bootstrap=(!owner||owner.id===user.id)&&matches(code,operator)&&
          (owner?.id===user.id||!(production||process.env.VETO_OWNER_ID)||user.id===process.env.VETO_OWNER_ID);
        const invitation=db.prepare('SELECT role FROM invitations WHERE digest=? AND expires>?').get(inviteHash(code),Date.now());
        if(!bootstrap&&(!invitation||owner?.id===user.id)){
          return false;
        }
        const role=bootstrap?'owner':String(invitation!.role);
        if(!bootstrap)db.prepare('DELETE FROM invitations WHERE digest=?').run(inviteHash(code));
        db.prepare('INSERT OR REPLACE INTO operator_links VALUES(?,?)').run(user.id,proof(user.id));
        db.prepare('INSERT OR REPLACE INTO members VALUES(?,?,?)').run(user.id,role,new Date().toISOString());
        audit(store,res,'join',user.id,{role});
        return true;
      });
      if(!linked){res.status(403).json({error:'Use an unused workspace invitation or ask the owner for a new one.'});return;}
      user.linked=true;
    }
    res.json({linked:user.linked});
  });
  const auth:RequestHandler=async(req,res,next)=>{
    const user=await identify(req.get('authorization')??'');
    if(!user?.linked){res.status(user?403:401).json({error:'A linked Supabase operator account is required.'});return;}
    res.locals.user=user;
    if(!res.locals.allow('user:'+user.id,300))return;
    const path=String(req.route.path).toLowerCase();
    const write=req.method!=='GET'&&req.method!=='HEAD';
    if(write&&!user.recent){res.status(403).json({error:'Reload and confirm your authenticator code before changing this workspace.'});return;}
    const allowed=path.startsWith('/operator/team')?['owner']:
      path.endsWith('/preflight')?['owner','admin','operator','developer']:
      (path.endsWith('/policy')||path.endsWith('/resume'))?['owner','admin']:
      path.endsWith('/review-intent')?['owner','approver']:
      path.endsWith('/assign')?['owner','admin','operator','approver']:['owner','admin','developer'];
    if(write&&!allowed.includes(user.role)){res.status(403).json({error:'Your workspace role does not permit this action.'});return;}
    next();
  };
  team(app,store,auth);
  return {auth,identify};
}
