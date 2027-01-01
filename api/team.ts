import type {Express,RequestHandler} from 'express';
import {createHash,randomBytes} from 'node:crypto';
import {z} from 'zod';
import type {ScanStore} from './store.js';
import {administrativeWrite,audit,workspace,pauseActions,paused} from './operations.js';

export const inviteHash=(code:string)=>createHash('sha256').update(code).digest('hex');
const role=z.enum(['admin','developer','operator','approver','auditor']);
export function team(app:Express,store:ScanStore,auth:RequestHandler){
  const db=store.db;
  app.get('/operator/team',auth,(_req,res)=>{
    const {id,role}=res.locals.user;
    res.json({workspace,id,role,members:db.prepare('SELECT * FROM members ORDER BY joined').all(),
      invites:role==='owner'?db.prepare('SELECT digest,role,expires FROM invitations WHERE expires>?').all(Date.now()):[],
      events:['owner','admin','auditor'].includes(role)?db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT 100').all():[]});
  });
  // Team mutations already require the current owner and recent assurance.
  app.put('/operator/team/pauses',auth,administrativeWrite(store,(req,res)=>{
    const parsed=z.strictObject({action:z.enum(pauseActions),paused:z.boolean(),
      reason:z.string().trim().min(3).max(150)}).safeParse(req.body);
    if(!parsed.success)return {status:400,body:{error:'Specify a pause action, boolean state and reason.'}};
    const {action,paused:stop,reason}=parsed.data;
    const before=!!db.prepare('SELECT 1 FROM emergency_stops WHERE action=?').get(action);
    if(before!==stop){
      if(stop)db.prepare('INSERT INTO emergency_stops VALUES(?,?,?)').run(action,res.locals.user.id,new Date().toISOString());
      else db.prepare('DELETE FROM emergency_stops WHERE action=?').run(action);
      audit(store,res,'emergency stop',action,{before,after:stop,reason});
    }
    return {status:200,body:{action,requested:stop,effective:paused(action,store)}};
  }));
  app.post('/operator/team/invite',auth,administrativeWrite(store,(req,res)=>{
    const parsed=role.safeParse(req.body?.role);
    if(!parsed.success){return {status:400,body:{error:'Select a role.'}};}
    const code=randomBytes(32).toString('base64url');
    const expires=Date.now()+86400000;
    db.prepare('DELETE FROM invitations WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO invitations VALUES(?,?,?)').run(inviteHash(code),parsed.data,expires);
    audit(store,res,'invite',inviteHash(code),{role:parsed.data,expires});
    return {status:201,body:{code,expires}};
  }));
  app.delete('/operator/team/invite/:digest',auth,administrativeWrite(store,(req,res)=>{
    const digest=String(req.params.digest);
    const before=db.prepare('SELECT role,expires FROM invitations WHERE digest=?').get(digest);
    if(!before)return {status:404,body:{error:'Invitation not found.'}};
    db.prepare('DELETE FROM invitations WHERE digest=?').run(digest);
    audit(store,res,'cancel invite',digest,{before,after:null});
    return {status:200,body:{ok:true}};
  }));
  app.post('/operator/team/member',auth,administrativeWrite(store,(req,res)=>{
    const input=z.object({id:z.string().min(1),role:z.union([role,z.literal('remove'),z.literal('owner')]),reason:z.string().trim().min(3).max(150)}).safeParse(req.body);
    if(!input.success){return {status:400,body:{error:'Select a member and give a reason.'}};}
    const {id,role:after,reason}=input.data;
    const before=db.prepare('SELECT role FROM members WHERE id=?').get(id)?.role;
    if(!before||before==='owner'||id===res.locals.user.id){return {status:409,body:{error:'Select another active member. Transfer ownership before removing an owner.'}};}
    db.prepare('DELETE FROM policy_proposals WHERE author=?').run(id);
    if(after==='owner'){
      db.prepare("UPDATE members SET role='admin' WHERE id=?").run(res.locals.user.id);
      db.exec('DELETE FROM invitations');
    }
    if(after==='remove'){
      db.prepare('DELETE FROM members WHERE id=?').run(id);
      db.prepare('DELETE FROM operator_links WHERE user_id=?').run(id);
      db.prepare('DELETE FROM assignments WHERE assignee=?').run(id);
    }else db.prepare('UPDATE members SET role=? WHERE id=?').run(after,id);
    audit(store,res,'membership',id,{before,after,reason});
    return {status:200,body:{ok:true}};
  }));
}
