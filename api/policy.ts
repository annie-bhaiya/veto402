import {paused} from './operations.js';
import {selected} from './networks.js';
import {z} from 'zod';
import {relaySelector,uint,transactionDigest,type Payload} from './model.js';
import type {Settings} from './config.js';
import type {Scan,ScanStore} from './store.js';
import {acceptsClearance,matches,signClearance} from './clearance.js';

export const policySchema=z.strictObject({
  maximum:uint,daily:uint,reviewAbove:uint,automation:z.boolean(),revision:z.number().int().nonnegative()
});
type Policy=z.infer<typeof policySchema>;
export function validatePolicy(config:Settings,p:Policy){
  if(!config.cap||BigInt(p.maximum)>BigInt(config.cap)||BigInt(p.maximum)===0n)
    return 'Set a positive maximum within the configured treasury cap.';
  if(BigInt(p.daily)<BigInt(p.maximum))return 'The 24-hour budget must cover at least one maximum payment.';
  if(BigInt(p.reviewAbove)>BigInt(p.maximum)||BigInt(p.reviewAbove)>BigInt(config.reviewAbove??config.cap))
    return 'The review threshold cannot exceed the agent maximum or the treasury review threshold.';
  if(p.automation&&(!config.target||!config.recipient||!config.treasury))
    return 'Configure the treasury, payout contract and fixed supplier before enabling execution.';
}

export function policyFor(store:ScanStore,config:Settings,agentId:string){
  const row=store.db.prepare('SELECT body FROM agent_policy WHERE agentId=?').get(agentId);
  const cap=config.cap??'0';
  const p:Policy=row?policySchema.parse(JSON.parse(String(row.body))):{
    maximum:cap,daily:cap,reviewAbove:config.reviewAbove??cap,automation:false,revision:0
  };
  // Reserve pending and timelocked amounts until their final outcome is known.
  const entries=store.db.prepare(`SELECT body FROM scans WHERE json_extract(body,'$.agentId')=?
    AND json_extract(body,'$.execution') IN ('pending','awaiting review','executed')`).all(agentId);
  let used=0n;
  for(const entry of entries){
    const scan=JSON.parse(String(entry.body)) as Scan;
    if(scan.execution==='executed'&&scan.completedAt&&Date.parse(scan.completedAt)<=Date.now()-86400000)continue;
    used+=BigInt(scan.payload.value);
  }
  return {...p,used:used.toString(),treasuryCap:config.cap??null,treasuryReview:config.reviewAbove??cap,
    target:config.target??null,recipient:config.recipient??null,account:config.treasury??null};
}
export function policyCheck(store:ScanStore,config:Settings,agentId:string,payload:Payload){
  const policy=policyFor(store,config,agentId);
  const value=BigInt(payload.value);
  let error=validatePolicy(config,policy);
  if(!error&&(payload.chainId!==selected.info.id||payload.account!==config.treasury||payload.target!==config.target||payload.calldata!==relaySelector||value<=0n))
    error='Use the approved supplier contract and a positive ETH payout.';
  if(!error&&value>BigInt(policy.maximum))error='Amount exceeds the agent payment maximum.';
  if(!error&&value+BigInt(policy.used)>BigInt(policy.daily))error='Amount exceeds the remaining 24-hour budget.';
  return {policy,error,settings:{...config,reviewAbove:policy.reviewAbove}};
}

export function submissionError(store:ScanStore,config:Settings,scan:Scan,automated:boolean){
  if(paused('signing',store)||paused('broadcast',store))return 'Execution paused.';
  const limit=process.env.VETO_WORKSPACE_DAILY_WEI;
  if(limit){
    const rows=store.db.prepare("SELECT body FROM scans WHERE json_extract(body,'$.execution') IN ('pending','awaiting review','executed')").all();
    const reserved=rows.reduce((sum,row)=>{
      const other=JSON.parse(String(row.body)) as Scan;
      if(other.execution==='executed'&&other.completedAt&&Date.parse(other.completedAt)<=Date.now()-86400000)return sum;
      return sum+BigInt(other.payload.value);
    },0n);
    if(reserved+BigInt(scan.payload.value)>BigInt(limit))return 'Workspace 24-hour limit exceeded.';
  }
  const result=scan.result;
  const digest=transactionDigest(scan.payload);
  const key=config.clearanceKey;
  if(scan.payload.chainId!==selected.info.id||!key||!result||!scan.audit||result.id!==scan.id||scan.digest!==digest||result.digest!==digest||
     result.simulation!=='passed'||!(Date.parse(result.expiresAt)>Date.now())||
     !(acceptsClearance(key,result,digest)||result.verdict==='review'&&result.clearance&&matches(result.clearance,signClearance(key,result))))
    return 'A fresh authenticated verdict and published audit are required.';
  if(!scan.agentId)return automated?'Only authenticated agent scans can use automation.':undefined;
  const active=store.db.prepare(`SELECT 1 FROM developer_keys k JOIN agents a ON a.id=k.agentId
    WHERE k.id=? AND k.agentId=? AND a.active=1 AND k.revokedAt IS NULL AND (k.expiresAt IS NULL OR k.expiresAt>?) AND instr(','||k.scopes||',',',execute,')>0`).get(scan.keyId??'',scan.agentId,new Date().toISOString());
  if(!active)return 'The agent is paused or the original key was revoked.';
  const {policy,error}=policyCheck(store,config,scan.agentId,scan.payload);
  if(error)return error;
  if(policy.revision!==scan.policyRevision)return 'The policy changed. Run a new check.';
  if(automated&&(!policy.automation||scan.incoming?.fees===undefined))return 'Automation is disabled or payment is unconfirmed.';
  if(BigInt(scan.payload.value)>BigInt(policy.reviewAbove)&&result.verdict!=='review')return 'Owner review required.';
}

export function nextExecution(store:ScanStore,config:Settings){
  if(paused('signing',store)||paused('broadcast',store)||store.pendingExecution().length)return;
  const rows=store.db.prepare(`SELECT id FROM scans WHERE json_extract(body,'$.execution')='unsubmitted'
    AND json_extract(body,'$.queuedAt') IS NOT NULL AND json_extract(body,'$.queueError') IS NULL
    ORDER BY json_extract(body,'$.queuedAt') LIMIT 50`).all();
  for(const row of rows){
    const scan=store.get(String(row.id))!;
    const reason=submissionError(store,config,scan,true);
    if(!reason)return scan;
    store.change(scan.id,current=>current.execution==='unsubmitted'?{...current,queueError:reason}:null);
  }
}
