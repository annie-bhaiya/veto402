import {administrativeWrite,audit,paused,production} from './operations.js';
import {selected} from './networks.js';
import {policyFor,policyCheck,policySchema,validatePolicy,submissionError} from './policy.js';
import {createHash,randomBytes} from 'node:crypto';
import type {Express,RequestHandler} from 'express';
import {view,paymentConfigured as paymentReady} from './broker.js';
import {z} from 'zod';
import type {Settings} from './config.js';
import {address,payloadSchema,relaySelector,transactionDigest} from './model.js';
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
    CREATE TABLE IF NOT EXISTS policy_proposals(agentId TEXT PRIMARY KEY,author TEXT NOT NULL,body TEXT NOT NULL,expires INTEGER NOT NULL);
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
  const columns=db.prepare('PRAGMA table_info(developer_keys)').all();
  if(!columns.some(c=>c.name==='scopes'))db.exec("ALTER TABLE developer_keys ADD COLUMN scopes TEXT NOT NULL DEFAULT 'read,simulate'");
  if(!columns.some(c=>c.name==='feeBudget'))db.exec('ALTER TABLE developer_keys ADD COLUMN feeBudget TEXT');
  if(!columns.some(c=>c.name==='expiresAt'))db.exec("ALTER TABLE developer_keys ADD COLUMN expiresAt TEXT");
  app.get('/operator/agents',operator,(_req,res)=>{
    const agents=db.prepare('SELECT * FROM agents ORDER BY rowid DESC').all();
    const keys=db.prepare('SELECT id,agentId,name,prefix,scopes,feeBudget,expiresAt,createdAt,lastUsedAt,revokedAt FROM developer_keys ORDER BY rowid DESC').all();
    const proposals=db.prepare("SELECT * FROM policy_proposals WHERE expires>?").all(Date.now());
    res.json({proposals:proposals.map(p=>({agentId:p.agentId,author:p.author,expires:p.expires,draft:JSON.parse(String(p.body))})),agents:agents.map(a=>({...a,active:!!a.active,policy:policyFor(store,config,String(a.id))})),keys});
  });
  app.put('/operator/agents/:id/policy',operator,administrativeWrite(store,(req,res)=>{
    const input=policySchema.safeParse(req.body);
    if(!input.success){return {status:400,body:{error:'Use whole non-negative amounts in wei.'}};}
    const error=validatePolicy(config,input.data);
    if(error){return {status:400,body:{error}};}
    const id=String(req.params.id);
    const current=policyFor(store,config,id);
    if(!db.prepare('SELECT id FROM agents WHERE id=?').get(id)){return {status:404,body:{error:'Agent not found.'}};}
    if(current.revision!==input.data.revision){return {status:409,body:{error:'Policy changed. Refresh before editing.'}};}
    const body=JSON.stringify({...input.data,revision:current.revision+1});
    const increase=(!current.automation&&input.data.automation)||
      (['daily','maximum','reviewAbove'] as const).some(field=>BigInt(input.data[field])>BigInt(current[field]));
    if(increase&&(production||selected.live||process.env.VETO_DUAL_APPROVAL==='true')){
      const existing=db.prepare("SELECT p.* FROM policy_proposals p JOIN members m ON p.author=m.id WHERE p.agentId=? AND m.role IN ('owner','admin') AND p.expires>?").get(id,Date.now());
      const actor=res.locals.user.id;
      if(req.get('X-Approve-Policy')==='true'){
        if(!existing||existing.author===actor||existing.body!==JSON.stringify(input.data)){
          return {status:409,body:{error:'A different administrator must approve the unchanged, active proposal.'}};
        }
        audit(store,res,'approve policy',id,{author:existing.author,revision:current.revision});
      }else{
        db.prepare('INSERT OR REPLACE INTO policy_proposals VALUES(?,?,?,?)').run(id,actor,JSON.stringify(input.data),Date.now()+86400000);
        audit(store,res,'propose policy',id,{before:current,after:input.data});
        return {status:202,body:{pending:true}};
      }
    }
    const saved=db.prepare(`INSERT INTO agent_policy VALUES(?,?) ON CONFLICT(agentId) DO UPDATE
      SET body=excluded.body WHERE json_extract(agent_policy.body,'$.revision')=?`).run(id,body,current.revision);
    if(!saved.changes){return {status:409,body:{error:'Policy changed. Refresh before editing.'}};}
    db.prepare('DELETE FROM policy_proposals WHERE agentId=?').run(id);
    audit(store,res,'policy',id,{before:current,after:JSON.parse(body)});
    return {status:200,body:policyFor(store,config,id)};
  }));
  app.post('/operator/agents',operator,administrativeWrite(store,(req,res)=>{
    const input=named.safeParse(req.body);
    if(!input.success){return {status:400,body:{error:'Enter an agent name of 1 to 64 printable characters.'}};}
    const agent={id:id(),name:input.data.name,active:true,createdAt:now()};
    const result=db.prepare('INSERT OR IGNORE INTO agents VALUES(?,?,1,?)').run(agent.id,agent.name,agent.createdAt);
    if(!result.changes){return {status:409,body:{error:'An agent already uses that name.'}};}
    audit(store,res,'register',agent.id,{name:agent.name});
    return {status:201,body:agent};
  }));
  app.patch('/operator/agents/:id',operator,administrativeWrite(store,(req,res)=>{
    const input=status.safeParse(req.body);
    if(!input.success){return {status:400,body:{error:'Choose an active or paused state.'}};}
    const previous=db.prepare('SELECT active FROM agents WHERE id=?').get(String(req.params.id));
    const result=db.prepare('UPDATE agents SET active=? WHERE id=?').run(Number(input.data.active),String(req.params.id));
    if(!result.changes){return {status:404,body:{error:'Agent not found.'}};}
    audit(store,res,'agent status',String(req.params.id),{before:!!previous?.active,after:input.data.active});
    return {status:200,body:input.data};
  }));
  app.post('/operator/agents/:id/keys',operator,administrativeWrite(store,(req,res)=>{
    const input=named.extend({scopes:z.array(z.enum(['read','simulate','buy','execute'])).max(4).default(['read','simulate']),
      feeBudget:z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),days:z.number().int().min(1).max(365).default(90)}).safeParse(req.body);
    if(!input.success){return {status:400,body:{error:'Enter a key label of 1 to 64 printable characters.'}};}
    const scopes=[...new Set(['read',...input.data.scopes])].join(',');
    if(scopes.includes('execute')&&!scopes.includes('buy')){return {status:400,body:{error:'Execution requires the key that purchased the check.'}};}
    if((scopes.includes('buy')||scopes.includes('execute'))&&!['owner','admin'].includes(res.locals.user.role)){
      return {status:403,body:{error:'An administrator must issue paid or execution credentials.'}};
    }
    const expiresAt=new Date(Date.now()+86400000*input.data.days).toISOString();
    const secret=(selected.live?'veto_live_':'veto_test_')+randomBytes(32).toString('base64url');
    const keyId=id();
    const feeBudget=input.data.feeBudget??String(BigInt(config.fee)*100n);
    const result=db.prepare(`INSERT INTO developer_keys(id,agentId,name,digest,prefix,createdAt,scopes,expiresAt,feeBudget)
      SELECT ?,id,?,?,?,?,?,?,? FROM agents WHERE id=? AND active=1`)
      .run(keyId,input.data.name,hash(secret),secret.slice(0,18),now(),scopes,expiresAt,feeBudget,String(req.params.id));
    if(!result.changes){return {status:409,body:{error:'Select an active agent to issue a key.'}};}
    audit(store,res,'issue key',keyId,{before:null,after:{agent:req.params.id,scopes,expiresAt,feeBudget}});
    return {status:201,body:{id:keyId,secret,scopes,expiresAt}};
  }));
  app.delete('/operator/keys/:id',operator,administrativeWrite(store,(req,res)=>{
    const before=db.prepare('SELECT agentId,scopes,expiresAt,feeBudget FROM developer_keys WHERE id=? AND revokedAt IS NULL').get(String(req.params.id));
    const revokedAt=now();
    const result=db.prepare('UPDATE developer_keys SET revokedAt=? WHERE id=? AND revokedAt IS NULL').run(revokedAt,String(req.params.id));
    if(!result.changes){return {status:404,body:{error:'Key unavailable or already revoked.'}};}
    audit(store,res,'revoke key',String(req.params.id),{before,after:{revokedAt}});
    return {status:200,body:{revoked:true}};
  }));
  function canCharge(keyId?:string, agentId?:string){
    const ceiling=process.env.VETO_DAILY_TINYBARS;
    if (!!keyId !== !!agentId) return false;
    const key=keyId?db.prepare(`SELECT k.feeBudget FROM developer_keys k JOIN agents a ON a.id=k.agentId
      WHERE k.id=? AND a.id=? AND a.active=1 AND k.revokedAt IS NULL
      AND (k.expiresAt IS NULL OR k.expiresAt>?) AND instr(','||k.scopes||',',',buy,')>0`).get(keyId,agentId!,now()):undefined;
    if(keyId&&!key)return false;
    if(!ceiling&&!key?.feeBudget)return true;
    const rows=db.prepare("SELECT json_extract(body,'$.keyId') AS keyId,coalesce(json_extract(body,'$.incoming.amount'),json_extract(body,'$.feeReserved')) AS fee FROM scans WHERE json_extract(body,'$.createdAt')>?").iterate(new Date(Date.now()-86400000).toISOString());
    let total=BigInt(config.fee),perKey=total;
    for(const row of rows){
      const amount=BigInt(String(row.fee??config.fee));
      total+=amount;
      if(row.keyId===keyId)perKey+=amount;
    }
    return (!ceiling||total<=BigInt(ceiling))&&(!key?.feeBudget||perKey<=BigInt(String(key.feeBudget)));
  }
  function authenticate(header?:string,scope='read'){
    if(!header || !header.startsWith(selected.live?'Bearer veto_live_':'Bearer veto_test_')||!/^Bearer veto_(?:test|live)_[A-Za-z0-9_-]{43}$/.test(header))return;
    const row=db.prepare(`SELECT k.id AS keyId,k.scopes,a.id,a.name FROM developer_keys k JOIN agents a ON a.id=k.agentId
      WHERE digest=? AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?) AND a.active=1`).get(hash(header.slice(7)),now());
    if(!row||!String(row.scopes).split(',').includes(scope))return;
    db.prepare('UPDATE developer_keys SET lastUsedAt=? WHERE id=?').run(now(),row.keyId);
    return {id:String(row.id),name:String(row.name),keyId:String(row.keyId)};
  }
  const developer:RequestHandler=(req,res,next)=>{
    const route=String(req.route.path);
    const scope=route==='/scan'?'buy':route.endsWith('preflight')?'simulate':route.includes('executions')?'execute':'read';
    const agent=authenticate(req.get('authorization'),scope);
    if(!agent&&scope!=='read'&&authenticate(req.get('authorization'))){res.status(403).json({error:'This key lacks '+scope+' permission.'});return;}
    if(!agent){res.status(401).json({error:'Use a valid API key for an active agent.'});return;}
    if(!res.locals.allow('key:'+agent.keyId,180)||!res.locals.allow('agent:'+agent.id,360))return;
    res.locals.agent=agent;
    next();
  };
  app.get('/developer/me',developer,(_req,res)=>res.json({
    ...res.locals.agent,policy:policyFor(store,config,res.locals.agent.id),chainId:selected.info.id,chainName:selected.info.name,network:selected.network,account:config.treasury??null,target:config.target??null,
    calldata:relaySelector,broker:config.broker??null,fee:config.fee,acceptsPayments:paymentReady(config,store),
  }));
  const preflight:RequestHandler=async(req,res)=>{
    const parsed=payloadSchema.safeParse(req.body);
    if(!parsed.success||parsed.data.account!==config.treasury){
      res.status(400).json({error:'Use a valid payout from the configured treasury.'});return;
    }
    const {settings,error}=policyCheck(store,config,res.locals.agent.id,parsed.data);
    if(error){res.json({route:'blocked',simulation:'skipped',checks:[{label:'Agent policy',status:'blocked',detail:error}]});return;}
    if(process.env.VETO_FIXTURES==='true'){
      const route=BigInt(parsed.data.value)>BigInt(settings.reviewAbove??'0')?'review':'automatic';
      res.json({route,simulation:'skipped',checks:[{label:'Example policy',status:'passed',detail:'Fixture only. No chain request or authorization.'}]});return;
    }
    res.json(await particlePreflight(settings,parsed.data));
  };
  app.post('/developer/preflight',developer,preflight);
  const supplierPreview=z.strictObject({
    version:z.literal(1),route:z.literal('treasury'),operationId:z.string().uuid(),
    expiresAt:z.number().int().positive(),policyRevision:z.number().int().nonnegative(),
    recipient:address,payload:payloadSchema,
  });
  app.post('/developer/operations/preflight',developer,async(req,res)=>{
    res.set('Cache-Control','no-store');
    const parsed=supplierPreview.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:'Invalid treasury operation.'});return;}
    const op=parsed.data;
    const agent=res.locals.agent;
    const valid=()=>{
      const now=Math.floor(Date.now()/1000);
      const check=policyCheck(store,config,agent.id,op.payload);
      if(op.expiresAt<=now || op.expiresAt>now+300 || op.recipient!==config.recipient ||
        check.error || check.policy.revision!==op.policyRevision ||
        authenticate(req.get('authorization'),'simulate')?.keyId!==agent.keyId) return;
      return check.settings;
    };
    const settings=valid();
    if(!settings){res.status(409).json({error:'Refresh the operation and supplier policy.'});return;}
    const preview=await particlePreflight(settings,op.payload);
    if(!valid()){res.status(409).json({error:'Operation expired or policy changed.'});return;}
    res.json({...op,digest:transactionDigest(op.payload),preview,authorized:false});
  });
  app.post('/operator/agents/:id/preflight',operator,(req,res,next)=>{
    const agent=db.prepare('SELECT id,active FROM agents WHERE id=?').get(String(req.params.id));
    if(!agent?.active){res.status(409).json({error:'Choose an active agent or resume it in Agents.'});return;}
    res.locals.agent=agent;
    next();
  },preflight);
  app.post('/developer/executions/:id',developer,(req,res)=>{
    if(paused('signing',store)||paused('broadcast',store)){res.status(503).json({error:'Execution paused.'});return;}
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
    audit(store,res,'queue',scan.id);
    res.status(202).json(view(config,scan));
  });
  return {authenticate,developer,canCharge};
}
