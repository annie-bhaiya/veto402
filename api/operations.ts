import type { Express, Request, RequestHandler, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { ScanStore } from './store.js';

export const workspace=process.env.VETO_WORKSPACE || 'local';
export const buildId=process.env.VETO_BUILD_ID || 'development';
export const production=process.env.VETO_STAGE==='production';
export const sandbox=process.env.VETO_SANDBOX==='true'||process.env.VETO_LOCAL_PREVIEW==='1';
if(sandbox&&(process.env.VETO_HEDERA_NETWORK==='mainnet'||(process.env.VETO_CHAIN_ID&&!['84532','11155111','421614','11155420'].includes(process.env.VETO_CHAIN_ID))))throw Error('Sandbox requires test networks');
export const pauseActions=['fees','signing','broadcast'] as const;
export const paused=(action:typeof pauseActions[number],store?:ScanStore)=>
  sandbox||process.env['VETO_PAUSE_'+action.toUpperCase()]==='true'||
  !!store?.db.prepare('SELECT 1 FROM emergency_stops WHERE action=?').get(action);
export function migrate(store:ScanStore){
  const db=store.db;
  db.exec('BEGIN IMMEDIATE');
  try{
    db.exec(`
      CREATE TABLE IF NOT EXISTS installation(id INTEGER PRIMARY KEY CHECK(id=1),workspace TEXT NOT NULL,version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY,role TEXT NOT NULL,joined TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS invitations(digest TEXT PRIMARY KEY,role TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,at TEXT NOT NULL,request TEXT NOT NULL,detail TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS immutable_events BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Append only'); END;
      CREATE TRIGGER IF NOT EXISTS retain_events BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Append only'); END;
      CREATE TABLE IF NOT EXISTS worker_state(id INTEGER PRIMARY KEY CHECK(id=1),heartbeat INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS assignments(scan TEXT PRIMARY KEY,assignee TEXT NOT NULL,due INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS scan_agent_state ON scans(json_extract(body,'$.agentId'),json_extract(body,'$.execution'));
      CREATE INDEX IF NOT EXISTS scan_state ON scans(json_extract(body,'$.execution'));
    `);
    db.prepare('INSERT OR IGNORE INTO installation VALUES(1,?,1)').run(workspace);
    const row=db.prepare('SELECT * FROM installation').get()!;
    if(row.workspace!==workspace||row.version!==1)throw Error('Unexpected workspace or schema version');
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
export function audit(store:ScanStore,res:Response,action:string,subject:string,detail:object={}){
  store.db.prepare('INSERT INTO events(actor,action,subject,at,request,detail) VALUES(?,?,?,?,?,?)')
    .run(res.locals.user?.id??res.locals.agent?.keyId??'system',action,subject,new Date().toISOString(),res.locals.requestId,JSON.stringify({reason:res.locals.changeReason??action,...detail,workspace},(_key,value)=>
      typeof value==='string'?value.replace(/veto_(?:live|test)_[\w-]{43}|Bearer\s+[^\s]+|\b[\w-]{43}\b/gi,'[redacted]'):value));
}
// Keep both authorization and the event inside the write lock. Never return a
// credential or acknowledge a change before SQLite has committed it.
export function administrativeWrite(store:ScanStore,
  work:(req:Request,res:Response)=>{status:number;body:unknown}):RequestHandler {
  return (req,res)=>{
    const result=store.immediate(()=>{
      const actor=res.locals.user;
      if(store.db.prepare('SELECT role FROM members WHERE id=?').get(actor.id)?.role!==actor.role)
        return {status:403,body:{error:'Membership changed. Sign in again.'}};
      return work(req,res);
    });
    res.status(result.status).json(result.body);
  };
}
export function installOperations(app:Express,store:ScanStore){
  migrate(store);
  const limits=new Map<string,{end:number,count:number}>();
  const stats={requests:0,errors:0,limited:0,inflight:0};
  function take(key:string,max:number){
    const now=Date.now();
    let slot=limits.get(key);
    if(!slot||slot.end<=now){
      if(limits.size>=10000){
        for(const [id,bucket] of limits)if(bucket.end<=now)limits.delete(id);
        if(limits.size>=10000)return false;
      }
      slot={end:now+60000,count:0};
      limits.set(key,slot);
    }
    return ++slot.count<=max;
  }
  app.use((req,res,next)=>{
    const id=randomUUID(),start=Date.now();
    res.locals.requestId=id;
    res.locals.changeReason=req.get('X-Change-Reason')?.trim().slice(0,150)||undefined;
    res.set({'X-Request-ID':id,'X-API-Version':'1','X-Build-ID':buildId,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    if(req.path==='/health'||req.path==='/ready')return next();
    stats.requests++;
    const reject=()=>{stats.limited++;res.set('Retry-After','60').status(429).json({error:'Request limit reached. Retry in one minute.',requestId:id});};
    res.locals.allow=(key:string,max:number)=>{if(take(key,max))return true;reject();return false;};
    const group=req.path==='/auth/link'?'login':req.method==='GET'?'read':'write';
    if(stats.inflight>=64||!take('total',3600)||!take(req.ip+':'+group,group==='login'?30:group==='read'?600:120))return reject();
    stats.inflight++;
    res.once('close',()=>{
      stats.inflight--;
      if(res.statusCode>=500)stats.errors++;
      if(production||res.statusCode>=500)console.info(JSON.stringify({id,route:req.route?.path??'unknown',status:res.statusCode,ms:Date.now()-start}));
    });
    next();
  });
  return ()=>({...stats,workspace,buildId,version:1,sandbox,paused:{fees:paused('fees',store),signing:paused('signing',store),broadcast:paused('broadcast',store)},
    overdueReviews:store.db.prepare("SELECT count(*) AS n FROM assignments a JOIN scans s ON a.scan=s.id WHERE a.due<? AND json_extract(s.body,'$.execution')='awaiting review'").get(Date.now())!.n,
    recentPolicyChanges:store.db.prepare("SELECT count(*) AS n FROM events WHERE action IN ('policy','propose policy') AND at>=?").get(new Date(Date.now()-300000).toISOString())!.n,
    overdue:store.db.prepare("SELECT count(*) AS n FROM retries WHERE kind='economics' AND attempts>=12").get()!.n,
    worker:store.db.prepare('SELECT heartbeat FROM worker_state').get()?.heartbeat??null,
    queue:store.db.prepare("SELECT json_extract(body,'$.execution') AS state,count(*) AS total,min(CASE WHEN json_extract(body,'$.queueError') IS NULL THEN json_extract(body,'$.queuedAt') END) AS oldest FROM scans GROUP BY state").all()});
}
