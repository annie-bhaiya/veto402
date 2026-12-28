import {selected} from './networks.js';
import {policyFor,policyCheck,policySchema,validatePolicy,submissionError} from './policy.js';
import {createHash,randomBytes} from 'node:crypto';
import type {Express,RequestHandler} from 'express';
import {view,paymentConfigured as paymentReady} from './broker.js';
import {z} from 'zod';
import type {Settings} from './config.js';
import {payloadSchema,relaySelector} from './model.js';
import type {ScanStore} from './store.js';
import {particlePreflight} from './treasury.js';

const id=()=>randomBytes(12).toString('hex');
const now=()=>new Date().toISOString();
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const label=z.string().trim().min(1).max(64).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const named=z.strictObject({name:label});
const status=z.strictObject({active:z.boolean()});

export function installAgents(app:Express,store:ScanStore,config:Settings,operator:RequestHandler){
  const {db}=store;
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents(
      id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL, active INTEGER NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS developer_keys(
      id TEXT PRIMARY KEY, agentId TEXT NOT NULL REFERENCES agents(id), name TEXT NOT NULL,
      digest TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, createdAt TEXT NOT NULL,
      lastUsedAt TEXT, revokedAt TEXT
    );
    CREATE INDEX IF NOT EXISTS agent_keys ON developer_keys(agentId);
  `);
  app.get('/operator/agents',operator,(_req,res)=>{
    const agents=db.prepare('SELECT * FROM agents ORDER BY rowid DESC').all();
    const keys=db.prepare('SELECT id,agentId,name,prefix,createdAt,lastUsedAt,revokedAt FROM developer_keys ORDER BY rowid DESC').all();
    res.json({agents:agents.map(a=>({...a,active:!!a.active,policy:policyFor(store,config,String(a.id))})),keys});
  });
  app.put('/operator/agents/:id/policy',operator,(req,res)=>{
    const input=policySchema.safeParse(req.body);
    if(!input.success){res.status(400).json({error:'Use whole non-negative amounts in wei.'});return;}
    const error=validatePolicy(config,input.data);
    if(error){res.status(400).json({error});return;}
    const id=String(req.params.id);
    const current=policyFor(store,config,id);
    if(!db.prepare('SELECT id FROM agents WHERE id=?').get(id)){res.status(404).json({error:'Agent not found.'});return;}
    if(current.revision!==input.data.revision){res.status(409).json({error:'Policy changed. Refresh before editing.'});return;}
    const body=JSON.stringify({...input.data,revision:current.revision+1});
    const saved=db.prepare(`INSERT INTO agent_policy VALUES(?,?) ON CONFLICT(agentId) DO UPDATE
      SET body=excluded.body WHERE json_extract(agent_policy.body,'$.revision')=?`).run(id,body,current.revision);
    if(!saved.changes){res.status(409).json({error:'Policy changed. Refresh before editing.'});return;}
    res.json(policyFor(store,config,id));
  });
  app.post('/operator/agents',operator,(req,res)=>{
    const input=named.safeParse(req.body);
    if(!input.success){res.status(400).json({error:'Enter an agent name of 1 to 64 printable characters.'});return;}
    const agent={id:id(),name:input.data.name,active:true,createdAt:now()};
    const result=db.prepare('INSERT OR IGNORE INTO agents VALUES(?,?,1,?)').run(agent.id,agent.name,agent.createdAt);
    if(!result.changes){res.status(409).json({error:'An agent already uses that name.'});return;}
    res.status(201).json(agent);
  });
  app.patch('/operator/agents/:id',operator,(req,res)=>{
    const input=status.safeParse(req.body);
    if(!input.success){res.status(400).json({error:'Choose an active or paused state.'});return;}
    const result=db.prepare('UPDATE agents SET active=? WHERE id=?').run(Number(input.data.active),String(req.params.id));
    if(!result.changes){res.status(404).json({error:'Agent not found.'});return;}
    res.json(input.data);
  });
  app.post('/operator/agents/:id/keys',operator,(req,res)=>{
    const input=named.safeParse(req.body);
    if(!input.success){res.status(400).json({error:'Enter a key label of 1 to 64 printable characters.'});return;}
    const secret=(selected.live?'veto_live_':'veto_test_')+randomBytes(32).toString('base64url');
    const keyId=id();
    const result=db.prepare(`INSERT INTO developer_keys(id,agentId,name,digest,prefix,createdAt)
      SELECT ?,id,?,?,?,? FROM agents WHERE id=? AND active=1`)
      .run(keyId,input.data.name,hash(secret),secret.slice(0,18),now(),String(req.params.id));
    if(!result.changes){res.status(409).json({error:'Select an active agent to issue a key.'});return;}
    res.status(201).json({id:keyId,secret});
  });
  app.delete('/operator/keys/:id',operator,(req,res)=>{
    const result=db.prepare('UPDATE developer_keys SET revokedAt=? WHERE id=? AND revokedAt IS NULL').run(now(),String(req.params.id));
    if(!result.changes){res.status(404).json({error:'Key unavailable or already revoked.'});return;}
    res.json({revoked:true});
  });
  function authenticate(header?:string){
    if(!header || !header.startsWith(selected.live?'Bearer veto_live_':'Bearer veto_test_')||!/^Bearer veto_(?:test|live)_[A-Za-z0-9_-]{43}$/.test(header))return;
    const row=db.prepare(`SELECT k.id AS keyId,a.id,a.name FROM developer_keys k JOIN agents a ON a.id=k.agentId
      WHERE digest=? AND revokedAt IS NULL AND a.active=1`).get(hash(header.slice(7)));
    if(!row)return;
    db.prepare('UPDATE developer_keys SET lastUsedAt=? WHERE id=?').run(now(),row.keyId);
    return {id:String(row.id),name:String(row.name),keyId:String(row.keyId)};
  }
  const developer:RequestHandler=(req,res,next)=>{
    const agent=authenticate(req.get('authorization'));
    if(!agent){res.status(401).json({error:'Use a valid API key for an active agent.'});return;}
    res.locals.agent=agent;
    next();
  };
  app.get('/developer/me',developer,(_req,res)=>res.json({
    ...res.locals.agent,policy:policyFor(store,config,res.locals.agent.id),chainId:selected.info.id,chainName:selected.info.name,network:selected.network,account:config.treasury??null,target:config.target??null,
    calldata:relaySelector,broker:config.broker??null,fee:config.fee,acceptsPayments:paymentReady(config),
  }));
  const preflight:RequestHandler=async(req,res)=>{
    const parsed=payloadSchema.safeParse(req.body);
    if(!parsed.success||parsed.data.account!==config.treasury){
      res.status(400).json({error:'Use a valid payout from the configured treasury.'});return;
    }
    const {settings,error}=policyCheck(store,config,res.locals.agent.id,parsed.data);
    if(error){res.json({route:'blocked',simulation:'skipped',checks:[{label:'Agent policy',status:'blocked',detail:error}]});return;}
    res.json(await particlePreflight(settings,parsed.data));
  };
  app.post('/developer/preflight',developer,preflight);
  app.post('/operator/agents/:id/preflight',operator,(req,res,next)=>{
    const agent=db.prepare('SELECT id,active FROM agents WHERE id=?').get(String(req.params.id));
    if(!agent?.active){res.status(409).json({error:'Choose an active agent or resume it in Agents.'});return;}
    res.locals.agent=agent;
    next();
  },preflight);
  app.post('/developer/executions/:id',developer,(req,res)=>{
    const agent=res.locals.agent;
    let reason='';
    const scan=store.change(String(req.params.id),row=>{
      if(row.agentId!==agent.id||row.keyId!==agent.keyId)return null;
      if(row.digest!==req.body?.digest){reason='Confirm the exact scan digest.';return null;}
      if(row.queuedAt||row.execution!=='unsubmitted')return row;
      reason=submissionError(store,config,row,true)??'';
      return reason?null:{...row,queuedAt:now()};
    });
    if(!scan){res.status(reason?409:404).json({error:reason||'No scan for this key.'});return;}
    res.status(202).json(view(config,scan));
  });
  return {authenticate,developer};
}
