import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {buildApp} from '../api/app.js';
import {settings} from '../api/config.js';
import {ScanStore} from '../api/store.js';
import {payloadSchema,relaySelector,transactionDigest,type Result} from '../api/model.js';
import {signClearance} from '../api/clearance.js';
import {nextExecution,policyFor,submissionError} from '../api/policy.js';
import {Veto402,VetoError} from '../sdk/src/index.js';

const payload=payloadSchema.parse({chainId:84532,account:'0x'+'1'.repeat(40),target:'0x'+'2'.repeat(40),calldata:relaySelector,value:'6'});
const operator='local operator for integration tests';
const clearanceKey='local clearance key for integration tests';
const config={...settings(),operator,clearanceKey,treasury:payload.account,target:payload.target,recipient:payload.account,
  cap:'20',reviewAbove:'12',broker:undefined,rpc:undefined};
test('operator policy, MCP preflight, explicit queue, budget and worker authorization',async()=>{
  const store=new ScanStore(':memory:');
  const {app}=buildApp(config,store,async token=>token==='test.session.token'?'alice':null);
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const baseUrl='http://127.0.0.1:'+address.port;
  await fetch(baseUrl+'/auth/link',{method:'POST',headers:{authorization:'Bearer test.session.token','content-type':'application/json'},body:JSON.stringify({code:operator})});
  const admin=(path:string,body:object,method='POST')=>fetch(baseUrl+'/operator/agents'+path,{
    method,headers:{authorization:'Bearer test.session.token','content-type':'application/json'},body:JSON.stringify(body)});
  const mcp=new Client({name:'veto-test',version:'1.0'});
  try{
    const agent=await (await admin('',{name:'Demo'})).json();
    const key=await (await admin('/'+agent.id+'/keys',{name:'Backend',scopes:['read','simulate','buy','execute']})).json();
    const client=new Veto402({baseUrl,apiKey:key.secret});
    const policyPath='/'+agent.id+'/policy';
    const draft={revision:0,maximum:'10',daily:'10',reviewAbove:'7',automation:true};
    assert.equal((await fetch(baseUrl+'/operator/agents'+policyPath,{method:'PUT'})).status,401);
    assert.equal((await admin(policyPath,{...draft,maximum:'21'},'PUT')).status,400);
    assert.equal((await admin(policyPath,draft,'PUT')).status,200);
    assert.equal((await admin(policyPath,draft,'PUT')).status,409);
    assert.equal((await client.me()).policy.revision,1);
    const previewPath='/'+agent.id+'/preflight';
    const preview=await admin(previewPath,{...payload,value:'11'});
    assert.equal(preview.status,200);
    assert.equal((await preview.json()).route,'blocked');
    assert.equal((await fetch(baseUrl+'/operator/agents'+previewPath,{method:'POST'})).status,401);
    assert.equal(store.list().length,0);
    assert.equal((await client.preflight({...payload,value:'11'})).route,'blocked');
    await mcp.connect(new StdioClientTransport({command:process.execPath,args:['dist/scripts/mcp.js'],
      env:{VETO_API_KEY:key.secret,VETO_BASE_URL:baseUrl}}));
    const tools=await mcp.listTools();
    assert.deepEqual(tools.tools.map(t=>t.name).sort(),['check_transaction','get_payment_status','get_spending_limits']);
    const response=await mcp.callTool({name:'check_transaction',arguments:{value:'11'}});
    assert.match(JSON.stringify(response.content),/exceeds the agent payment maximum/);
    function prepare(n:string,verdict:Result['verdict']='cleared',value='6'){
      const body={...payload,value};
      const digest=transactionDigest(body);
      const scan=store.reserve(n,digest,body,n,agent.id,key.id,1)!;
      const result:Result={id:scan.id,digest,verdict,simulation:'passed',scannedAt:new Date().toISOString(),
        expiresAt:new Date(Date.now()+90000).toISOString(),reasons:[],action:'test'};
      result.clearance=signClearance(clearanceKey,result);
      return store.change(scan.id,row=>({...row,result,audit:{id:'audit'},incoming:{id:'fee',amount:'1',fees:'1',payTo:'test'}}))!;
    }
    const denied=(e:unknown)=>e instanceof VetoError&&e.status===409;
    const blocked=prepare('blocked','blocked');
    await assert.rejects(client.requestExecution(blocked.id,blocked.digest),denied);
    const wrong=prepare('wrong','cleared','8');
    await assert.rejects(client.requestExecution(wrong.id,wrong.digest),denied);
    const first=prepare('first');
    assert.equal(nextExecution(store,config),undefined);
    await assert.rejects(client.requestExecution(first.id,wrong.digest),denied);
    const queued=await client.requestExecution(first.id,first.digest);
    assert.ok(queued.queuedAt);
    assert.equal((await client.requestExecution(first.id,first.digest)).queuedAt,queued.queuedAt);
    assert.equal(nextExecution(store,config)?.id,first.id);
    process.env.VETO_PAUSE_BROADCAST='true';
    assert.equal(nextExecution(store,config),undefined);
    delete process.env.VETO_PAUSE_BROADCAST;
    assert.equal(nextExecution(store,config)?.id,first.id);
    const withExecution=new Client({name:'sandbox-execution',version:'1'});
    try{
      await withExecution.connect(new StdioClientTransport({command:process.execPath,args:['dist/scripts/mcp.js'],
        env:{VETO_API_KEY:key.secret,VETO_BASE_URL:baseUrl,VETO_MCP_EXECUTION:'true'}}));
      const call=(confirmed:boolean)=>withExecution.callTool({name:'request_execution',arguments:{scanId:first.id,digest:first.digest,confirmed}});
      assert.equal((await call(false)).isError,true);
      assert.ok(!(await call(true)).isError);
      assert.ok(!(await call(true)).isError);
      assert.equal(store.get(first.id)?.queuedAt,queued.queuedAt);
    }finally{await withExecution.close();}
    const second=prepare('second','review','8');
    await client.requestExecution(second.id,second.digest);
    store.change(first.id,row=>({...row,execution:'pending'}));
    assert.equal(nextExecution(store,config),undefined);
    store.change(first.id,row=>({...row,execution:'awaiting review'}));
    assert.equal(policyFor(store,config,agent.id).used,'6');
    assert.equal(nextExecution(store,config),undefined);
    assert.match(store.get(second.id)?.queueError??'',/budget/);
    store.change(first.id,row=>({...row,execution:'cancelled'}));
    const stale=prepare('old-request');
    await client.requestExecution(stale.id,stale.digest);
    store.change(stale.id,s=>({...s,queuedAt:new Date(Date.now()-121000).toISOString(),
      result:{...s.result!,expiresAt:new Date(Date.now()-1000).toISOString()}}));
    assert.equal(nextExecution(store,config),undefined);
    assert.match(store.get(stale.id)?.queueError??'',/fresh/);
    const review=prepare('third','review','8');
    await client.requestExecution(review.id,review.digest);
    assert.equal(nextExecution(store,config)?.result?.verdict,'review');
    await admin('/'+agent.id,{active:false},'PATCH');
    assert.match(submissionError(store,config,review,true)??'',/paused/);
    assert.equal((await admin(previewPath,payload)).status,409);
    await admin('/'+agent.id,{active:true},'PATCH');
    await admin(policyPath,{...draft,revision:1,automation:false},'PUT');
    assert.equal(nextExecution(store,config),undefined);
    assert.match(store.get(review.id)?.queueError??'',/policy changed/);
  }finally{
    await mcp.close();
    server.close();
    store.close();
  }
});
