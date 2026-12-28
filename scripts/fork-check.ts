import {selected} from '../api/networks.js';
if(selected.profile!=='84532/testnet')throw Error('Fork test requires Base Sepolia and Hedera Testnet');
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createWalletClient, http, parseEther, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import { signClearance } from '../api/clearance.js';
import { settings } from '../api/config.js';
import { relaySelector, transactionDigest, type Payload, type Result } from '../api/model.js';
import { ScanStore } from '../api/store.js';
import { demoPayoutProof, particlePreflight } from '../api/treasury.js';

const url = new URL(process.argv[2] ?? 'http://127.0.0.1:18545');
if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') throw new Error('Use an isolated local Anvil fork');
async function rpc(method:string, params:unknown[] = []) {
  const response = await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(12000)});
  const result = await response.json();
  if (result.error) throw new Error(result.error.message);
  return result.result;
}
const node = await rpc('anvil_nodeInfo');
assert.equal(node.environment.chainId,84532);
assert.ok(node.forkConfig?.forkBlockNumber,'A Base Sepolia fork is required');
const keys = Array.from({length:7},()=>generatePrivateKey());
const [owner,broadcaster,agent,submitter,recovery,recipient,denied] = keys.map(key=>privateKeyToAccount(key));
for (const account of [owner,broadcaster,agent,submitter]) {
  await rpc('anvil_setBalance',[account.address,'0x56bc75e2d63100000']);
}
const dir = mkdtempSync(join(tmpdir(),'veto402-fork-'));
try {
  const env = {
    ...process.env, EVM_RPC_URL:url.href, BASE_SEPOLIA_RPC_URL:url.href, STATE_PATH:join(dir,'veto.sqlite'),
    EVM_OWNER_KEY:keys[0], EVM_BROADCASTER_KEY:keys[1], TREASURY_AGENT:agent.address,
    TREASURY_SUBMITTER:submitter.address, TREASURY_REVIEWER:owner.address,
    TREASURY_RECOVERY:recovery.address, TREASURY_RECIPIENT:recipient.address, TREASURY_DENIED_TARGET:denied.address,
    TREASURY_CAP_WEI:'10000', TREASURY_REVIEW_ABOVE_WEI:'1000', TREASURY_ACCOUNT:'', TREASURY_TARGET:'',
  };
  function run(file:string,args:string[]=[],extra:Record<string,string>={}) {
    const proc = spawnSync(process.execPath,['dist/scripts/'+file+'.js',...args],{
      env:{...env,...extra},encoding:'utf8',timeout:125000,
    });
    const output = (proc.stdout ?? '').replaceAll('https://sepolia.basescan.org/tx/','local-fork:');
    if (output) console.log(output.trim());
    if (proc.status !== 0) throw new Error((proc.stderr ?? '').replaceAll('https://sepolia.basescan.org/tx/','local-fork:') || proc.error?.message || 'Command failed');
    return output;
  }
  console.log('Isolated local fork at Base Sepolia block',node.forkConfig.forkBlockNumber);
  const deployment = run('deploy');
  const treasury = deployment.match(/TREASURY_ACCOUNT=(0x[0-9a-f]{40})/)?.[1] as Hex;
  const target = deployment.match(/TREASURY_TARGET=(0x[0-9a-f]{40})/)?.[1] as Hex;
  assert.ok(treasury && target);
  env.TREASURY_ACCOUNT = treasury;
  env.TREASURY_TARGET = target;
  const wallet = createWalletClient({chain:baseSepolia,transport:http(url.href),account:owner});
  await wallet.sendTransaction({to:treasury,value:parseEther('0.01')});
  const config = {...settings(),rpc:url.href,treasury,target,cap:'10000',reviewAbove:'1000',
    agent:agent.address.toLowerCase() as Hex,submitter:submitter.address.toLowerCase() as Hex,
    owner:owner.address.toLowerCase() as Hex,recipient:recipient.address.toLowerCase() as Hex,deniedTarget:denied.address.toLowerCase() as Hex};
  const payout: Payload = {chainId:84532,account:treasury,target,calldata:relaySelector,value:'123'};
  const substituted = {...payout,target:denied.address.toLowerCase() as Hex};
  for (const [input,route] of [[payout,'automatic'],[{...payout,value:'1111'},'review'],[substituted,'blocked']] as const) {
    const preflight = await particlePreflight(config,input);
    assert.equal(preflight.route,route,JSON.stringify(preflight.checks));
  }
  const agentKeys = {EVM_AGENT_KEY:keys[2], EVM_SUBMITTER_KEY:keys[3]};
  for (const kind of ['allowed','rejected'] as const) {
    const output = run('treasury',[kind+'-demo','123'],agentKeys);
    const hash = output.match(/Demo transaction: local-fork:(0x[0-9a-f]{64})/)?.[1] as Hex;
    assert.ok(hash);
    const proof = await demoPayoutProof(config,kind,hash);
    assert.equal(proof?.receivedWei,kind==='allowed'?'123':'0');
    assert.equal(await demoPayoutProof(config,kind==='allowed'?'rejected':'allowed',hash),null);
  }
  run('treasury',['over-cap-demo','10001'],agentKeys);
  const review = run('treasury',['review-demo','1111'],agentKeys);
  const reviewId = review.match(/"reviewId": "(\d+)"/)?.[1];
  assert.ok(reviewId);
  await rpc('evm_increaseTime',[86401]);
  await rpc('evm_mine');
  run('treasury',['approve',reviewId]);
  assert.equal(BigInt(await rpc('eth_getBalance',[recipient.address,'latest'])),1234n);

  // A local fixture exercises the normal authenticated worker after testing the
  // chain policy directly. This path generates no Hedera settlement evidence.
  const key = randomBytes(32).toString('hex');
  const payload: Payload = {chainId:84532,account:treasury,target,calldata:relaySelector,value:'7'};
  const db = new ScanStore(env.STATE_PATH);
  try {
    const scan = db.reserve(randomBytes(24).toString('base64url'),transactionDigest(payload),payload,'local-fork-fixture')!;
    const result: Result = {id:scan.id,digest:scan.digest,scannedAt:new Date().toISOString(),
      expiresAt:new Date(Date.now()+120000).toISOString(),verdict:'cleared',simulation:'passed',
      reasons:['Local fixture for the restricted worker'],action:'Capped native ETH payout'};
    result.clearance = signClearance(key,result);
    db.change(scan.id,row=>({...row,result,audit:{id:'local-fork-fixture'}}));
    const worker = {...agentKeys,CLEARANCE_KEY:key};
    run('treasury',['execute',scan.id],worker);
    run('treasury',['execute',scan.id],worker);
    assert.equal(db.get(scan.id)?.execution,'executed');
    assert.equal(BigInt(await rpc('eth_getBalance',[recipient.address,'latest'])),1241n);
  } finally {db.close();}
} finally {rmSync(dir,{recursive:true,force:true});}
