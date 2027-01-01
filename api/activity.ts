import type {Express,RequestHandler} from 'express';
import type {ScanStore,Scan} from './store.js';
import type {Settings} from './config.js';
import {view} from './broker.js';
import {administrativeWrite,audit,paused} from './operations.js';

export function activity(app:Express,store:ScanStore,config:Settings,auth:RequestHandler){
  const db=store.db;
  app.get('/operator/deferred',auth,(_req,res)=>{
    res.json(db.prepare("SELECT scan,attempts FROM retries WHERE kind='economics' AND attempts>=12 ORDER BY due LIMIT 100").all());
  });
  app.post('/operator/deferred/:id/resume',auth,(req,res)=>{
    const scan=String(req.params.id);
    const reason=typeof req.body?.reason==='string'?req.body.reason.trim():'';
    if(reason.length<3||reason.length>180){res.status(400).json({error:'Give a reason for resuming reconciliation.'});return;}
    const resumed = store.immediate(() => {
      const result=db.prepare("DELETE FROM retries WHERE scan=? AND kind='economics' AND attempts>=12").run(scan);
      if (!result.changes) return false;
      audit(store,res,'resume reconciliation',scan,{reason});
      return true;
    });
    if(!resumed){res.status(409).json({error:'This scan is not deferred.'});return;}
    res.json({resumed:true});
  });
  app.post('/operator/review-intent',auth,(req,res)=>{
    if(paused('signing',store)||paused('broadcast',store)){res.status(503).json({error:'Signing paused.'});return;}
    const {reviewId,approve}=req.body??{};
    if(typeof approve!=='boolean'||typeof reviewId!=='string'||!/^\d{1,78}$/.test(reviewId)){
      res.status(400).json({error:'Select a review and decision.'});return;
    }
    audit(store,res,'wallet review intent',reviewId,{approve});
    res.json({ok:true});
  });
  app.get('/operator/reviews',auth,(_req,res)=>{
    const count=db.prepare("SELECT count(*) AS count FROM scans WHERE json_extract(body,'$.execution')='awaiting review'").get()!.count;
    const now=Date.now();
    const alerts=db.prepare(`SELECT s.id,CASE
      WHEN json_extract(body,'$.execution')='awaiting review' AND a.due<? THEN 'Overdue owner follow-up'
      WHEN json_extract(body,'$.execution')='awaiting review' AND CAST(json_extract(body,'$.reviewReleaseAt') AS INTEGER)<=? THEN 'Owner review available'
      WHEN json_extract(body,'$.queueError') IS NOT NULL OR json_extract(body,'$.execution')='reverted' THEN 'Payment needs attention'
      WHEN json_extract(body,'$.execution')='unsubmitted' AND json_extract(body,'$.result.expiresAt') BETWEEN ? AND ? THEN 'Clearance expires soon'
      END AS reason FROM scans s LEFT JOIN assignments a ON s.id=a.scan
      WHERE reason IS NOT NULL ORDER BY s.rowid DESC LIMIT 8`).all(now,Math.floor(now/1000),new Date(now).toISOString(),new Date(now+60000).toISOString());
    res.json({count,alerts});
  });
  app.post('/operator/reviews/:id/assign',auth,administrativeWrite(store,(req,res)=>{
    const id=String(req.params.id),user=req.body?.assignee;
    if(store.get(id)?.execution!=='awaiting review'||typeof user!=='string'||!db.prepare('SELECT id FROM members WHERE id=?').get(user)){
      return {status:409,body:{error:'Select an outstanding review and an active member.'}};
    }
    const before=db.prepare('SELECT assignee,due FROM assignments WHERE scan=?').get(id)??null;
    const due=Date.now()+86400000;
    db.prepare('INSERT OR REPLACE INTO assignments VALUES(?,?,?)').run(id,user,due);
    audit(store,res,'assign',id,{before,after:{assignee:user,due}});
    return {status:200,body:{user,due}};
  }));
  app.get('/operator/history',auth,(req,res)=>{
    const where=['s.rowid < ?'];
    const args:(string|number)[]=[Number(req.query.before)||Number.MAX_SAFE_INTEGER];
    for(const [field,query] of Object.entries({agentId:'agent',execution:'status'})){
      if(req.query[query]){
        where.push("json_extract(s.body,'$."+field+"')=?");
        args.push(String(req.query[query]));
      }
    }
    for(const [key,op] of [['from','>='],['to','<=']]){
      if(req.query[key]){
        const date=String(req.query[key]);
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){res.status(400).json({error:'Use ISO dates.'});return;}
        where.push("json_extract(s.body,'$.createdAt')"+op+"?");
        args.push(date+(key==='to'?'T23:59:59.999Z':''));
      }
    }
    if(req.query.q){
      where.push("instr(lower(s.id||' '||s.digest||' '||coalesce(json_extract(s.body,'$.payload.target'),'')),lower(?))>0");
      args.push(String(req.query.q).slice(0,128));
    }
    const rows=db.prepare('SELECT s.rowid AS cursor,s.body,a.assignee,a.due FROM scans s LEFT JOIN assignments a ON a.scan=s.id WHERE '+where.join(' AND ')+' ORDER BY s.rowid DESC LIMIT 51').all(...args);
    const items=rows.slice(0,50).map(row=>({...view(config,JSON.parse(String(row.body)) as Scan,true),assignee:row.assignee,due:row.due}));
    res.json({items,next:rows.length>50?rows[49].cursor:null});
  });
}
