import {createHmac} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import type {Express,RequestHandler} from 'express';
import {matches} from './clearance.js';
import type {ScanStore} from './store.js';

const url='https://nhsasemkkdgygwiejlye.supabase.co';
const publishableKey='sb_publishable_FFnmO5X1JygJs0HP0DXeAQ_7sP4ZSHA';
const client=createClient(url,publishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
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
  async function identify(header:string){
    if(!operator||!header.startsWith('Bearer '))return null;
    const id=await verify(header.slice(7));
    if(!id)return null;
    const row=db.prepare('SELECT proof FROM operator_links WHERE user_id=?').get(id);
    return {id,linked:!!row&&matches(String(row.proof),proof(id))};
  }
  app.get('/auth/config',(_req,res)=>res.json({url,publishableKey,localPreview:process.env.VETO_LOCAL_PREVIEW==='1'}));
  app.post('/auth/link',async(req,res)=>{
    if(!operator){res.status(503).json({error:'Operator access has not been configured.'});return;}
    let user;
    try { user=await identify(req.get('authorization')??''); }
    catch {
      res.status(503).json({error:'The server could not check your session. Retry the access check in a moment.'});
      return;
    }
    if(!user){res.status(401).json({error:'Sign in again with a confirmed email address.'});return;}
    if(!user.linked && req.body?.code!==undefined){
      if(typeof req.body.code!=='string'||!matches(req.body.code,operator)){
        res.status(403).json({error:'Check that you copied the entire operator code for this workspace. Ask the administrator if it changed.'});return;
      }
      db.prepare('INSERT OR REPLACE INTO operator_links VALUES(?,?)').run(user.id,proof(user.id));
      user.linked=true;
    }
    res.json({linked:user.linked});
  });
  const auth:RequestHandler=async(req,res,next)=>{
    const user=await identify(req.get('authorization')??'');
    if(!user?.linked){res.status(user?403:401).json({error:'A linked Supabase operator account is required.'});return;}
    next();
  };
  return {auth,identify};
}
