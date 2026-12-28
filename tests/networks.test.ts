import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {deployment} from '../api/networks.js';
import {networks,treasuryChains} from '../web/src/networks.js';
import {submit} from '../web/src/transaction.js';
import {Veto402} from '../sdk/src/index.js';
import {ScanStore} from '../api/store.js';

test('mainnets require explicit opt-in, RPC fallback stays on Base Sepolia',()=>{
  assert.equal(deployment({}).profile,'84532/testnet');
  assert.equal(new Set(networks.map(n=>n.id)).size,20);
  assert.equal(networks.filter(n=>n.testnet).length,10);
  assert.throws(()=>deployment({VETO_CHAIN_ID:'137'}),/Unsupported/);
  assert.throws(()=>deployment({VETO_HEDERA_NETWORK:'previewnet'}),/VETO_HEDERA_NETWORK/);
  assert.throws(()=>deployment({VETO_HEDERA_NETWORK:'mainnet'}),/ALLOW_MAINNET/);
  for(const c of treasuryChains){
    const env={VETO_CHAIN_ID:String(c.id),BASE_SEPOLIA_RPC_URL:'legacy'};
    const live=[1,10,8453,42161].includes(c.id);
    if(live)assert.throws(()=>deployment(env),/ALLOW_MAINNET/);
    const profile=deployment({...env,VETO_ALLOW_MAINNET:'true'});
    assert.equal(profile.live,live);
    assert.equal(profile.rpc,c.id===84532?'legacy':undefined);
  }
});
test('Arbitrum and Hedera mainnet accept matching payloads and refuse the test database',()=>{
  const dir=mkdtempSync(join(tmpdir(),'veto-test-'));
  try{
    const db=join(dir,'test.sqlite');
    new ScanStore(db).close();
    const result=spawnSync(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict';
      import {payloadSchema,network,basescan,hashscan} from './dist/api/model.js';
      import {ScanStore} from './dist/api/store.js';
      const payout={account:'0x'+'1'.repeat(40),target:'0x'+'2'.repeat(40),calldata:'0x',value:'1'};
      assert(payloadSchema.safeParse({...payout,chainId:42161}).success);
      assert(!payloadSchema.safeParse({...payout,chainId:84532}).success);
      assert.equal(network,'hedera:mainnet');
      assert.match(basescan,/arbiscan/);
      assert.match(hashscan,/mainnet/);
      assert.throws(()=>new ScanStore(process.env.TEST_DB),/separate STATE_PATH/);
    `],{encoding:'utf8',env:{...process.env,TEST_DB:db,VETO_CHAIN_ID:'42161',VETO_ALLOW_MAINNET:'true',VETO_HEDERA_NETWORK:'mainnet'}});
    assert.equal(result.status,0,result.stderr);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('wallet rechecks chain after simulation for each supported network',async()=>{
  for(const n of networks){
    let chain=n.hex,sent=false;
    const provider={async request({method}:{method:string}){
      if(method==='eth_accounts')return ['sender'];
      if(method==='eth_chainId')return chain;
      if(method==='eth_call')chain='0x0';
      if(method==='eth_sendTransaction')sent=true;
    }};
    await assert.rejects(submit(provider,'sender','recipient',{value:'0x1'},n.hex),/network changed/);
    assert.equal(sent,false);
  }
});
test('SDK blocks live use by default and rejects mismatched payout chains before fetch',async()=>{
  const options={apiKey:'veto_live_'+'a'.repeat(43),baseUrl:'https://example.com',chainId:1 as const};
  assert.throws(()=>new Veto402(options),/allowMainnet/);
  const sdk=new Veto402({...options,allowMainnet:true});
  await assert.rejects(sdk.preflight({chainId:84532,account:'',target:'',calldata:'0x',value:'1'}),/Unexpected payout chain/);
});
