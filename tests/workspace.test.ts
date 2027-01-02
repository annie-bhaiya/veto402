import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {buildApp} from '../api/app.js';
import {ScanStore} from '../api/store.js';
import {settings} from '../api/config.js';
import {payloadSchema,relaySelector,transactionDigest} from '../api/model.js';
import {Veto402} from '../sdk/src/index.js';
import {TransactionNotFoundError} from 'viem';
import {missingStatus,confirmReceipt} from '../api/execution.js';
import {policyFor} from '../api/policy.js';

const payload=payloadSchema.parse({chainId:84532,account:'0x'+'1'.repeat(40),target:'0x'+'2'.repeat(40),calldata:relaySelector,value:'1'});
async function fixture(){
  const store=new ScanStore(':memory:');
  const operator=randomBytes(32).toString('hex');
  const config={...settings(),operator,treasury:payload.account,target:payload.target,cap:'10000'};
  const {app}=buildApp(config,store,async token=>['owner','second','third'].includes(token)?token:null);
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  const request=(token:string,url:string,body?:object,method=body?'POST':'GET')=>fetch(origin+url,{
    method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)
  });
  const admin=(url:string,body?:object)=>request('owner','/operator/'+url,body);
  assert.equal((await request('owner','/auth/link',{code:operator})).status,200);
  return {store,config,request,admin,operator,close(){server.close();store.close();}};
}

test('supplier preview binds the current policy and recipient without reserving funds',async t=>{
  const f=await fixture();t.after(f.close);
  const recipient=payload.account;
  Object.assign(f.config,{recipient,rpc:undefined});
  const agent=await (await f.admin('agents',{name:'Supplier'})).json();
  const key=async(scope:string)=>(await (await f.admin('agents/'+agent.id+'/keys',{
    name:'Preview '+scope,scopes:[scope],days:1})).json()).secret;
  const secret=await key('simulate');
  const op={version:1,route:'treasury',operationId:crypto.randomUUID(),recipient,payload,
    expiresAt:Math.floor(Date.now()/1000)+120,policyRevision:0};
  const run=(body:object,token=secret)=>f.request(token,'/developer/operations/preflight',body);
  assert.equal((await run(op,await key('read'))).status,403);
  for(const change of [{recipient:payload.target},{policyRevision:1},{expiresAt:1},
    {payload:{...payload,calldata:'0x'}}])assert.equal((await run({...op,...change})).status,409);
  for(const change of [{route:'vault'},{payload:{...payload,chainId:1}}])
    assert.equal((await run({...op,...change})).status,400);
  const response=await run(op);
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.digest,transactionDigest(payload));
  assert.equal(body.authorized,false);
  assert.equal(body.preview.route,'blocked');
  assert.equal(f.store.list().length,0);
});

test('ownership, invitation expiry, single use, offboarding and role checks',async t=>{
  const f=await fixture();t.after(f.close);
  const invite=async()=> (await f.admin('team/invite',{role:'auditor'})).json();
  const link=(code:string,user='second')=>f.request(user,'/auth/link',{code});
  assert.equal((await link(f.operator)).status,403);
  const expired=await invite();
  f.store.db.exec('UPDATE invitations SET expires=0');
  assert.equal((await link(expired.code)).status,403);
  const valid=await invite();
  assert.equal((await link(valid.code)).status,200);
  assert.equal((await link(valid.code,'third')).status,403);
  assert.equal((await f.request('second','/operator/agents',{name:'test'})).status,403);
  assert.equal((await f.request('second','/operator/agents')).status,200);
  const member=(id:string,role:string)=>f.admin('team/member',{id,role,reason:'Team changes'});
  assert.equal((await member('owner','remove')).status,409);
  assert.equal((await member('second','remove')).status,200);
  assert.equal((await f.request('second','/operator/agents')).status,403);
  await link((await invite()).code,'third');
  assert.equal((await member('third','owner')).status,200);
  assert.equal((await member('third','remove')).status,403);
  assert.equal(f.store.db.prepare("SELECT id FROM members WHERE role='owner'").get()?.id,'third');
  assert.ok(!JSON.stringify((await (await f.admin('team')).json()).events).includes(valid.code));
});

test('isolated deployments permit identical labels and request IDs without sharing keys, scans or invitations',async t=>{
  const a=await fixture(),b=await fixture();t.after(a.close);t.after(b.close);
  const register=async(f:typeof a)=>(await f.admin('agents',{name:'Purchases'})).json();
  const agent=await register(a),other=await register(b);
  assert.notEqual(agent.id,other.id);
  const {secret}=await (await a.admin('agents/'+agent.id+'/keys',{name:'Read',scopes:['read'],days:1})).json();
  assert.equal((await a.request(secret,'/developer/me')).status,200);
  assert.equal((await b.request(secret,'/developer/me')).status,401);
  assert.notEqual((await a.request(secret,'/developer/preflight',payload)).status,200);
  const one=a.store.reserve('same',transactionDigest(payload),payload,'same',agent.id)!;
  const two=b.store.reserve('same',transactionDigest(payload),payload,'same',other.id)!;
  assert.notEqual(one.id,two.id);
  assert.equal((await b.request('owner','/scans/'+one.id)).status,404);
  const {code}=await (await a.admin('team/invite',{role:'developer'})).json();
  assert.equal((await b.request('second','/auth/link',{code})).status,403);
  a.store.db.exec("UPDATE developer_keys SET expiresAt='2000-01-01'");
  assert.equal((await a.request(secret,'/developer/me')).status,401);
});

test('older reviews remain visible, history pages are disjoint and reconciliation batches advance',async t=>{
  const f=await fixture();t.after(f.close);
  const digest=transactionDigest(payload);
  for(let i=0;i<110;i++){
    const row=f.store.reserve(String(i),digest,payload,String(i),'agent')!;
    if(!i)f.store.change(row.id,s=>({...s,execution:'awaiting review'}));
  }
  assert.equal((await (await f.admin('reviews')).json()).count,1);
  assert.equal((await (await f.admin('history?status=awaiting%20review')).json()).items.length,1);
  const first=await (await f.admin('history')).json();
  const next=await (await f.admin('history?before='+first.next)).json();
  assert.equal(new Set([...first.items,...next.items].map(s=>s.id)).size,100);
  const batch=f.store.batch('economics');
  assert.equal(batch.length,12);
  for(const s of batch)f.store.reschedule(s,'economics');
  assert.ok(!f.store.batch('economics').some(row=>batch.some(b=>b.id===row.id)));
  assert.equal(policyFor(f.store,f.config,'agent').used,'1');
  for(let n=1;n<12;n++)f.store.reschedule(batch[0],'economics');
  assert.equal((await (await f.admin('deferred')).json())[0].scan,batch[0].id);
  assert.equal((await f.admin('deferred/'+batch[0].id+'/resume',{reason:'Provider recovered'})).status,200);
  assert.equal((await (await f.admin('deferred')).json()).length,0);
});

test('a recent second factor is required for privileged changes',async t=>{
  const store=new ScanStore(':memory:');
  const operator=randomBytes(32).toString('hex');
  process.env.VETO_MFA='true';
  const {app}=buildApp({...settings(),operator},store,async()=> 'verified-user');
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();store.close();delete process.env.VETO_MFA;});
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const port=address.port;
  function send(path:string,age:number,aal='aal2'){
    const claims={sub:'verified-user',aal,amr:[{method:'totp',timestamp:Math.floor(Date.now()/1000)-age}]};
    const token='fixture.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.test';
    return fetch('http://127.0.0.1:'+port+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify(path==='/auth/link'?{code:operator}:{name:'Example'})});
  }
  assert.equal((await send('/auth/link',0,'aal1')).status,403);
  assert.equal((await send('/auth/link',0)).status,200);
  assert.equal((await send('/operator/agents',1000)).status,403);
  assert.equal((await send('/operator/agents',0,'aal1')).status,403);
  assert.equal((await send('/operator/agents',0)).status,201);
});
test('source budgets return retry metadata and keep readiness available',async t=>{
  const f=await fixture();t.after(f.close);
  f.store.db.prepare('INSERT OR REPLACE INTO worker_state VALUES(1,?)').run(Date.now());
  let result;
  for(let n=0;n<30;n++)result=await f.request('owner','/auth/link',{});
  assert.equal(result?.status,429);
  assert.ok(result?.headers.get('retry-after'));
  assert.ok(result?.headers.get('x-request-id'));
  const ready=await f.request('owner','/ready');
  assert.equal(ready.status,200);
  const body=await ready.json();
  assert.equal(body.status,'ready');
  assert.equal(body.capabilities.database,'ready');
  assert.equal(body.capabilities.auth,'configured');
  assert.equal(body.capabilities.rpc,'missing');
  assert.equal(body.capabilities.facilitator,'configured');
  assert.equal(body.capabilities.provider,'missing');
  assert.equal(body.capabilities.worker.status,'healthy');
  assert.equal(body.capabilities.auditTopic,'missing');
});

test('a receipt cannot finalize until its canonical block is finalized',async()=>{
  const store=new ScanStore(':memory:');
  try{
    const row=store.reserve('one',transactionDigest(payload),payload,'one')!;
    const scan=store.change(row.id,s=>({...s,execution:'pending',executionHash:'0x12'}))!;
    let height=9n,hash='0x0022';
    const client={getBlock:async()=>({number:height,hash})} as unknown as Parameters<typeof confirmReceipt>[0];
    const receipt={transactionHash:'0x12',blockNumber:10n,blockHash:'0x0011',status:'reverted',to:payload.account,gasUsed:10n,effectiveGasPrice:2n} as unknown as Parameters<typeof confirmReceipt>[3];
    assert.equal(await confirmReceipt(client,store,scan,receipt),null);
    height=10n;
    assert.equal(await confirmReceipt(client,store,scan,receipt),null);
    assert.equal(store.get(scan.id)?.execution,'pending');
    hash='0x0011';
    const final=await confirmReceipt(client,store,scan,receipt);
    assert.equal(final?.execution,'reverted');
    assert.equal(final?.executionGasWei,'20');
  }finally{store.close();}
});

test('fee reservations consume key budgets before a second purchase',async t=>{
  const f=await fixture();t.after(f.close);
  const {id}=await (await f.admin('agents',{name:'Billing'})).json();
  const key=await (await f.admin('agents/'+id+'/keys',{name:'Fees',scopes:['buy'],feeBudget:f.config.fee})).json();
  f.store.reserve('first',transactionDigest(payload),payload,'payment',id,key.id,0,f.config.fee);
  const result=await fetch((await f.admin('reviews')).url.replace('/operator/reviews','/scan'),{
    method:'POST',headers:{authorization:'Bearer '+key.secret,'content-type':'application/json','idempotency-key':'second'.repeat(6)},body:JSON.stringify(payload)
  });
  assert.equal(result.status,409);
  assert.match((await result.json()).error,/budget/);
});

test('a limit increase needs a distinct administrator and the exact proposal',async t=>{
  const f=await fixture();t.after(f.close);
  process.env.VETO_DUAL_APPROVAL='true';
  t.after(()=>{delete process.env.VETO_DUAL_APPROVAL;});
  const agent=await (await f.admin('agents',{name:'Policy'})).json();
  const invite=await (await f.admin('team/invite',{role:'admin'})).json();
  await f.request('second','/auth/link',{code:invite.code});
  const path='/operator/agents/'+agent.id+'/policy';
  const draft={daily:'20000',maximum:'10000',reviewAbove:'10',revision:0,automation:false};
  const proposal=await f.request('owner',path,draft,'PUT');
  assert.equal(proposal.status,202);
  const approve=(actor:string,daily=draft.daily)=>fetch(proposal.url,{method:'PUT',headers:{authorization:'Bearer '+actor,'content-type':'application/json','x-approve-policy':'true'},body:JSON.stringify({...draft,daily})});
  assert.equal((await approve('owner')).status,409);
  assert.equal((await approve('second','30000')).status,409);
  assert.equal((await approve('second')).status,200);
  assert.equal(policyFor(f.store,f.config,agent.id).daily,'20000');
});

test('SDK polling cancels locally and leaves the original scan available',async t=>{
  const f=await fixture();t.after(f.close);
  const agent=await (await f.admin('agents',{name:'Polling'})).json();
  const response=await f.admin('agents/'+agent.id+'/keys',{name:'Read'});
  const {secret}=await response.json();
  const sdk=new Veto402({apiKey:secret,baseUrl:new URL(response.url).origin});
  const row=f.store.reserve('request',transactionDigest(payload),payload,'payment',agent.id)!;
  const controller=new AbortController();
  const waiting=sdk.waitForVerdict(row.id,60000,controller.signal);
  controller.abort();
  await assert.rejects(waiting,{name:'AbortError'});
  assert.equal((await sdk.getScan(row.id)).id,row.id);
});

test('a missing transaction retains its reservation and distinguishes consumed nonces from RPC errors',async()=>{
  const store=new ScanStore(':memory:');
  try{
    const row=store.reserve('request',transactionDigest(payload),payload,'candidate','agent')!;
    const scan=store.change(row.id,s=>({...s,execution:'pending',signerAddress:payload.account,signerNonce:4,
      executionHash:'0x12',preparedAt:new Date(Date.now()-1000000).toISOString()}))!;
    let nonce=4,offline=false;
    const client={getTransactionCount:async()=>nonce,getTransaction:async()=>{
      if(offline)throw Error('Offline');
      throw new TransactionNotFoundError({hash:'0x12'});
    }} as unknown as Parameters<typeof missingStatus>[0];
    assert.equal(await missingStatus(client,scan),'possibly dropped');
    nonce=5;
    assert.equal(await missingStatus(client,scan),'possible replacement');
    offline=true;
    await assert.rejects(missingStatus(client,scan),/Offline/);
    assert.equal(store.pendingExecution().length,1);
  }finally{store.close();}
});

test('administrative writes roll back on audit failure and never log credentials',async t=>{
  const f=await fixture(); t.after(f.close);
  const db=f.store.db;
  const agent=await (await f.admin('agents',{name:'Operations'})).json();
  const path='agents/'+agent.id+'/keys';
  db.exec("CREATE TRIGGER audit_outage BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'offline'); END");
  assert.equal((await f.admin(path,{name:'Test'})).status,503);
  assert.equal(db.prepare('SELECT count(*) AS n FROM developer_keys').get()?.n,0);
  assert.equal((await f.admin('team/invite',{role:'admin'})).status,503);
  assert.equal(db.prepare('SELECT count(*) AS n FROM invitations').get()?.n,0);
  db.exec('DROP TRIGGER audit_outage');
  const key=await (await f.admin(path,{name:'Test'})).json();
  const response=await f.request('owner','/operator/keys/'+key.id,undefined,'DELETE');
  assert.equal(response.status,200);
  const events=(await (await f.admin('team')).json()).events;
  assert.equal(events[0].request,response.headers.get('x-request-id'));
  const detail=JSON.parse(events[0].detail);
  assert.ok(detail.workspace);
  assert.equal(detail.before.agentId,agent.id);
  assert.ok(detail.after.revokedAt);
  assert.ok(!JSON.stringify(events).includes(key.secret));
  assert.throws(()=>db.exec("DELETE FROM events"),/Append only/);
});

test('emergency stops are owner-only, audited, idempotent and cannot lift environment stops',async t=>{
  const f=await fixture(); t.after(f.close);
  const invite=await (await f.admin('team/invite',{role:'admin'})).json();
  await f.request('second','/auth/link',{code:invite.code});
  const change=(user:string,paused:boolean,reason='Incident rehearsal')=>f.request(user,
    '/operator/team/pauses',{action:'broadcast',paused,reason},'PUT');
  assert.equal((await change('second',true)).status,403);
  assert.equal((await change('owner',true,'')).status,400);
  assert.equal((await (await change('owner',true)).json()).effective,true);
  await change('owner',true);
  assert.equal((await (await f.admin('status')).json()).paused.broadcast,true);
  const prior=process.env.VETO_PAUSE_BROADCAST;
  try{
    process.env.VETO_PAUSE_BROADCAST='true';
    assert.deepEqual(await (await change('owner',false)).json(),{action:'broadcast',requested:false,effective:true});
  }finally{
    if(prior===undefined)delete process.env.VETO_PAUSE_BROADCAST;else process.env.VETO_PAUSE_BROADCAST=prior;
  }
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM events WHERE action='emergency stop'").get()?.n,2);
});
