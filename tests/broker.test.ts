import {Veto402,VetoError} from '../sdk/src/index.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { PrivateKey } from '@hiero-ledger/sdk';
import { createBroker, view } from '../api/broker.js';
import { acceptsClearance, signClearance } from '../api/clearance.js';
import { settings } from '../api/config.js';
import { payloadSchema, relaySelector, transactionDigest, type Result } from '../api/model.js';
import { ScanStore } from '../api/store.js';
import { buildApp } from '../api/app.js';
import { makePayer, paymentCandidate } from '../api/hedera.js';

const payload = payloadSchema.parse({
  chainId:84532,account:'0x1111111111111111111111111111111111111111',
  target:'0x2222222222222222222222222222222222222222',calldata:relaySelector,value:'1',
});
const secret = 'test only, 32 bytes of clearance secret';
const incoming = {id:'0.0.88@123456.123456789',amount:'10000',fees:'10',payer:'0.0.21',payTo:'0.0.22'};
const outgoing = {id:'0.0.88@123457.123456789',amount:'500',fees:'0',payer:'0.0.22',payTo:'0.0.23'};
const key = '00000000000000000000000000000000';
const config = {...settings(),broker:'0.0.22',topic:'0.0.24',clearanceKey:secret};
const result:Result = {
  id:'test',digest:transactionDigest(payload),verdict:'cleared',simulation:'passed',reasons:[],
  scannedAt:new Date(0).toISOString(),expiresAt:new Date(60000).toISOString(),action:'Test payout',
};

test('validates calldata, uint256 values and the Base Sepolia chain', () => {
  for (const change of [{calldata:'0xfff'}, {chainId:1}, {value:'01'}, {value:'-1'}, {value:(2n**256n).toString()}]) {
    assert.equal(payloadSchema.safeParse({...payload,...change}).success,false);
  }
});

test('clearance binds every transaction field and expires', () => {
  const full = {...result,clearance:signClearance(secret,result)};
  assert.ok(acceptsClearance(secret,full,result.digest,2000));
  for (const change of [{account:payload.target},{target:payload.account},{calldata:'0x' as const},{value:'2'}]) {
    assert.equal(acceptsClearance(secret,full,transactionDigest({...payload,...change}),2000),false);
  }
  assert.equal(acceptsClearance(secret,full,result.digest,60000),false);
  assert.equal(acceptsClearance(secret,{...full,expiresAt:new Date(80000).toISOString()},result.digest,65000),false);
});

test('persists single payment claim and resumes after provider and HCS failures', async () => {
  const dir = mkdtempSync(join(tmpdir(),'veto402-test-'));
  const path = join(dir,'state.sqlite');
  let store = new ScanStore(path);
  try {
    const digest = transactionDigest(payload);
    const scan = store.reserve(key,digest,payload,'incoming-candidate')!;
    assert.equal(store.reserve(key,digest,payload,'different-transfer'),null);
    assert.equal(store.reserve(key + 'x',digest,payload,'incoming-candidate'),null);
    let charges = 0;
    let publishAttempts = 0;
    let indexOutgoing = false;
    const deps = {
      purchase:async (_config:unknown, db:ScanStore) => {
        charges++;
        db.change(scan.id,row=>({...row,outgoingCandidate:'outgoing-candidate'}));
        throw new Error('upstream timed out after taking payment');
      },
      reconcileTransfer:async (_config:unknown, candidate:string) =>
        candidate === 'incoming-candidate' ? incoming : indexOutgoing ? outgoing : null,
      publishHcs:async (_config:unknown, body:object, reserve:(id:string)=>boolean) => {
        publishAttempts++;
        const id = publishAttempts === 1 ? '0.0.22@123458.123456789' : '0.0.22@123459.123456789';
        assert.ok(reserve(id));
        if (publishAttempts === 1) throw new Error('HCS response timed out after submit');
        assert.equal((body as {event:string}).event,'economics');
        return {id,sequence:'2'};
      },
      recoverHcs:async (_config:unknown,id:string) => ({id, sequence:id.includes('123458')?'1':'2',fees:'25'}),
      evaluate:async (_config:unknown,_payload:unknown,active:boolean) => {
        assert.equal(active,false);
        return {verdict:'blocked' as const,simulation:'passed' as const,reasons:['Provider observation unavailable'],action:'Capped payout'};
      },
    };
    const first = createBroker(config,store,deps);
    await Promise.all([first.run(scan.id),first.run(scan.id)]);
    assert.equal(charges,1);
    assert.equal(publishAttempts,1);
    assert.equal(store.get(scan.id)?.result?.verdict,'blocked');
    assert.equal(store.get(scan.id)?.audit,null);
    store.close();
    store = new ScanStore(path);
    indexOutgoing = true;
    const broker = createBroker(config,store,deps);
    await broker.run(scan.id);
    await broker.run(scan.id);
    assert.equal(charges,1);
    assert.equal(publishAttempts,2);
    const state = store.get(scan.id)!;
    assert.equal(state.outgoing?.id,outgoing.id);
    assert.equal(state.audit?.sequence,'1');
    assert.equal(state.economicsAudit?.sequence,'2');
    assert.equal(view(config,state).margin,'9440');
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('API validates before charging and rejects changed payloads on retries', async () => {
  const store = new ScanStore(':memory:');
  const scan = store.reserve(key,transactionDigest(payload),payload,'incoming-candidate')!;
  const {app,broker} = buildApp({...config,broker:undefined,operator:secret},store,async token=>token==='test.session.token'?'alice':null);
  const server = app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve => server.once('listening',resolve));
  const bound = server.address();
  assert.ok(bound && typeof bound !== 'string');
  const origin = 'http://127.0.0.1:' + bound.port;
  const post = (body:unknown) => fetch(origin + '/scan',{
    method:'POST',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify(body),
  });
  try {
    assert.equal((await post({...payload,value:'-1'})).status,400);
    assert.equal((await post({...payload,value:'2'})).status,409);
    assert.equal((await fetch(origin+'/operator/activity')).status,401);
    assert.equal((await fetch(origin+'/operator/activity',{headers:{Authorization:'Bearer '+secret}})).status,401);
    const headers={Authorization:'Bearer test.session.token','content-type':'application/json'};
    assert.equal((await fetch(origin+'/operator/activity',{headers})).status,403);
    assert.equal((await fetch(origin+'/auth/link',{method:'POST',headers,body:JSON.stringify({code:'wrong'})})).status,403);
    await fetch(origin+'/auth/link',{method:'POST',headers,body:JSON.stringify({code:secret})});
    assert.equal((await fetch(origin+'/operator/activity',{headers})).status,200);
    const item = await (await fetch(origin+'/scans/'+scan.id)).json();
    assert.equal(item.id,scan.id);
    assert.equal(item.requestKey,undefined);
    assert.equal(item.incomingCandidate,undefined);
  } finally {
    await broker.drain();
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    store.close();
  }
});

test('x402 middleware completes an upfront payment with the pinned Hedera client', async () => {
  const simulator = express();
  simulator.use(express.json());
  let settlements = 0;
  simulator.get('/supported', (_req,res) => res.json({kinds:[{
    x402Version:2,scheme:'exact',network:'hedera:testnet',extra:{feePayer:'0.0.88'},
  }],extensions:[],signers:{'hedera:*':['0.0.88']}}));
  simulator.post('/verify', (_req,res) => res.json({isValid:true,payer:'0.0.21'}));
  simulator.post('/settle', (req,res) => {
    settlements++;
    const {tx} = JSON.parse(paymentCandidate(req.body.paymentPayload.payload,'0.0.22','1000000'));
    res.json({success:true,payer:'0.0.21',network:'hedera:testnet',transaction:tx,amount:'1000000'});
  });
  simulator.get('/api/v1/transactions/:id', (_req,res) => res.status(404).json({}));
  const facilitator = simulator.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>facilitator.once('listening',resolve));
  const endpoint = facilitator.address();
  assert.ok(endpoint && typeof endpoint !== 'string');
  const host = 'http://127.0.0.1:' + endpoint.port;
  const store = new ScanStore(':memory:');
  const {app,broker} = buildApp({...config,fee:'1000000',brokerKey:'unused',operator:secret,
    providerUrl:'https://example.test',providerPayTo:'0.0.23',providerMax:'500',
    agent:payload.target,treasury:payload.account,target:payload.target,cap:'1',rpc:host,
    facilitator:host,mirror:host},store,async token=>token==='test.session.token'?'alice':null);
  const api = app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>api.once('listening',resolve));
  const bound = api.address();
  assert.ok(bound && typeof bound !== 'string');
  const payer = makePayer('0.0.21',PrivateKey.generateECDSA().toString(),'0.0.22','1000000',{onePayment:true});
  const url = 'http://127.0.0.1:' + bound.port + '/scan';
  const request = { method:'POST',headers:{accept:'application/json','content-type':'application/json','idempotency-key':key},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(12000) };
  try {
    const paid = await payer.fetch(url,request);
    assert.equal(paid.status,202,await paid.clone().text());
    assert.ok(payer.settlement(paid));
    const item = await paid.json();
    assert.equal(store.get(item.id)?.incoming?.payer,'0.0.21');
    const retry = await fetch(url,request);
    assert.equal((await retry.json()).id,item.id);
    assert.equal(settlements,1);
    const baseUrl=new URL(url).origin;
    await fetch(baseUrl+'/auth/link',{method:'POST',headers:{authorization:'Bearer test.session.token','content-type':'application/json'},body:JSON.stringify({code:secret})});
    async function admin(path:string,method='GET',body?:object,token='test.session.token'){
      return fetch(baseUrl+'/operator/'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:body?JSON.stringify(body):undefined});
    }
    const a=await (await admin('agents','POST',{name:'Sales'})).json();
    assert.equal((await admin('agents','POST',{name:'sales'})).status,409);
    const b=await (await admin('agents','POST',{name:'Shipping'})).json();
    const issue=async(id:string)=>(await admin('agents/'+id+'/keys','POST',{name:'Local',scopes:['read','simulate','buy']})).json();
    const first=await issue(a.id);
    const other=await issue(b.id);
    assert.equal((await admin('agents','GET',undefined,first.secret)).status,401);
    assert.equal((await admin('agents')).status,200);
    assert.equal((await (await admin('agents')).text()).includes(first.secret),false);
    const credentials={account:'0.0.21',privateKey:PrivateKey.generateECDSA().toString(),broker:'0.0.22',maxTinybars:'1000000'};
    const client=new Veto402({baseUrl,apiKey:first.secret,payer:credentials});
    assert.equal((await client.me()).id,a.id);
    assert.equal((await client.preflight({...payload,value:'0'})).route,'blocked');
    const scan=await client.scan(payload,key);
    assert.equal(scan.agentId,a.id);
    assert.notEqual(scan.id,item.id);
    assert.equal((await client.scan(payload,key)).id,scan.id);
    assert.equal(settlements,2);
    assert.equal((await client.getScan(scan.id)).keyId,first.id);
    assert.equal((await fetch(baseUrl+'/scans/'+scan.id)).status,404);
    const second=new Veto402({baseUrl,apiKey:other.secret});
    await assert.rejects(second.getScan(scan.id),e=>e instanceof VetoError&&e.status===404);
    await admin('agents/'+a.id,'PATCH',{active:false});
    await assert.rejects(client.me(),e=>e instanceof VetoError&&e.status===401);
    assert.equal((await admin('agents/'+a.id+'/keys','POST',{name:'blocked'})).status,409);
    await admin('agents/'+a.id,'PATCH',{active:true});
    const replacement=await issue(a.id);
    await admin('keys/'+first.id,'DELETE');
    await assert.rejects(client.scan(payload,key),e=>e instanceof VetoError&&e.status===401);
    assert.equal((await new Veto402({baseUrl,apiKey:replacement.secret}).getScan(scan.id)).id,scan.id);
    assert.equal(settlements,2);
  } finally {
    await broker.drain();
    await Promise.all([api,facilitator].map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))));
    store.close();
  }
});
test('background lanes isolate slow reviews, bound parallelism and drain on shutdown', async t => {
  const {reconciliationWorker} = await import('../api/reconciliation.js');
  const store = new ScanStore(':memory:');
  t.after(() => store.close());
  const scans = Array.from({length: 9}, (_, i) =>
    store.reserve(String(i), result.digest, payload, String(i))!);
  store.change(scans[0].id, row => ({...row, execution:'awaiting review'}));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0, reviews = 0, paused = true;
  const worker = reconciliationWorker(store, async () => { reviews++; await gate; },
    async () => { calls++; await gate; }, () => paused);
  void worker.tick();
  assert.equal(calls, 0);
  paused = false;
  void worker.tick();
  void worker.tick();
  assert.equal(reviews, 1);
  assert.equal(calls, 3);
  const stopped = worker.stop();
  release();
  await stopped;
  await worker.tick();
  assert.equal(calls, 3);
  assert.equal(store.batch('review').length, 0);
  assert.equal(store.batch('economics').length, 6);
});

test('failed receipts retry independently and due retries precede newer scans', async t => {
  const {reconciliationWorker} = await import('../api/reconciliation.js');
  const store = new ScanStore(':memory:');
  t.after(() => store.close());
  const first = store.reserve(key, result.digest, payload, 'first')!;
  const second = store.reserve(key+'2', result.digest, payload, 'second')!;
  const worker = reconciliationWorker(store, async () => {}, async id => {
    if (id === first.id) throw Error('offline');
    store.change(id, row => ({...row, economicsAudit:{id:'done',fees:'0'}}));
  }, () => false);
  await worker.tick();
  assert.equal(store.batch('economics').length, 0);
  assert.equal(store.db.prepare('SELECT count(*) n FROM retries').get()!.n, 1);
  store.db.prepare('UPDATE retries SET due=?').run(Date.now()-2000);
  for (let i=0; i<14; i++) store.reserve(String(i), result.digest, payload, String(i));
  assert.equal(store.batch('economics')[0].id, first.id);
  assert.ok(!store.reconciling().some(row => row.id === second.id));
  await worker.stop();
});

test('reservation rollback releases both claims and late callbacks preserve verified fees', t => {
  const store = new ScanStore(':memory:');
  t.after(() => store.close());
  const reserve = () => store.reserve(key, result.digest, payload, 'transfer')!;
  assert.throws(() => store.immediate(() => {
    reserve();
    throw Error('aborted');
  }), /aborted/);
  assert.equal(store.byKey(key), null);
  assert.equal(store.byIncoming('transfer'), null);
  const scan = store.immediate(reserve);
  store.change(scan.id, row => ({...row, incoming}));
  store.recordIncoming(scan.id, {...incoming, fees:undefined});
  assert.deepEqual(store.get(scan.id)?.incoming, incoming);
});
