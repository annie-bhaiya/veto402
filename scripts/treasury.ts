import {migrate,paused} from '../api/operations.js';
import {selected,requiredRpc} from '../api/networks.js';
import {nextExecution,submissionError} from '../api/policy.js';
import {reconcileExecution} from '../api/execution.js';
import { readInnerOutcomes, TxStatus, txIdFromReceipt, GUARD_CONTROLLER_FUNCTION_SELECTORS as GS } from '@bloxchain/sdk';
import { encodeFunctionData, keccak256, type Address, type Hex } from 'viem';
import { required, settings } from '../api/config.js';
import { address, payloadSchema, relaySelector, transactionDigest, type Payload } from '../api/model.js';
import { ScanStore } from '../api/store.js';
import { confirmReceipt } from '../api/execution.js';
import { accountAbi, assertChain, delayArgs, innerGas, operation, parts, payoutEvent, relayAbi, type ChainClient } from '../api/treasury.js';
import { explorer, getClient, metaData, wallet, type Signer } from './chain.js';

const config = settings();
const [command, arg, supplied] = process.argv.slice(2);
if(command!=='worker'&&(paused('signing')||paused('broadcast')))throw Error('Treasury actions paused');
function assertManualActionsEnabled(){
  const store=new ScanStore(config.state);
  try{
    migrate(store);
    if(paused('signing',store)||paused('broadcast',store))throw Error('Treasury actions paused');
  }finally{store.close();}
}
const client = getClient();
const rpc = requiredRpc();
const treasury = address.parse(required('TREASURY_ACCOUNT'));
const agentAddress = address.parse(required('TREASURY_AGENT'));
const target = address.parse(required('TREASURY_TARGET'));
const gas = 850000n;
await assertChain(client);

function actor(secret: string, expected: Address) {
  const signer = wallet(secret, rpc);
  if (signer.account.address.toLowerCase() !== expected) throw new Error('Signer does not match ' + secret);
  return signer;
}
function actors() {
  return {agent:actor('EVM_AGENT_KEY',agentAddress),
    submitter:actor('EVM_SUBMITTER_KEY',address.parse(required('TREASURY_SUBMITTER')))};
}
function readRecord(id: string) {
  return client.readContract({address:treasury, abi:accountAbi, functionName:'getTransaction',
    args:[BigInt(id)], account:agentAddress}) as Promise<{
      status:number; releaseTime:bigint; params:{target:Address; value:bigint; executionSelector:Hex};
    }>;
}
async function preparePayout(payload: Payload, signer: Signer, duration = 150n) {
  const {selector,params} = parts(payload);
  return metaData({client,signer,treasury,target:payload.target,value:BigInt(payload.value),gas:innerGas,
    selector,params,operation,handler:GS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    functionName:'requestAndApproveExecution',duration});
}
function receiptFor(client: ChainClient, hash: Hex) {
  return client.waitForTransactionReceipt({hash, timeout:65000, checkReplacement:false});
}
async function submitStore(mode: 'execute'|'request',reference=arg,automatic=false) {
  const store = new ScanStore(config.state);
  try {
    migrate(store);
    let scan = store.get(reference ?? '');
    if (!scan || scan.payload.account !== treasury || scan.payload.target !== target) throw new Error('Scan does not match the configured treasury');
    const payload = !automatic && supplied ? payloadSchema.parse(JSON.parse(supplied)) : payloadSchema.parse(scan.payload);
    const digest = transactionDigest(payload);
    if (digest !== scan.digest) throw new Error('Payload digest changed');
    let raw = scan.executionRaw;
    let hash = scan.executionHash;
    if (scan.execution !== 'unsubmitted' && scan.execution !== 'pending') {
      console.log(scan.execution, hash ? explorer(hash) : '');
      return;
    }
    if (!raw || !hash) {
      if (scan.execution !== 'unsubmitted') throw new Error('Scan already advanced beyond submission');
      const result=scan.result;
      const error=submissionError(store,config,scan,automatic);
      if(error||!result)throw Error(error??'Missing verdict');
      if((mode==='execute'?'cleared':'review')!==result.verdict)throw Error('Incorrect submission mode');
      const agent = actor('EVM_AGENT_KEY',agentAddress);
      const signer = mode === 'execute' ? actor('EVM_SUBMITTER_KEY',address.parse(required('TREASURY_SUBMITTER'))) : agent;
      const duration = BigInt(Math.floor((Date.parse(result.expiresAt) - Date.now()) / 1000));
      if (duration < 20n) throw new Error('Clearance expires too soon to submit');
      const data = mode === 'execute' ? await preparePayout(payload, agent, duration)
        : encodeFunctionData({abi:accountAbi, functionName:'executeWithTimeLock', args:delayArgs(payload)});
      await client.simulateContract({address:payload.target,abi:relayAbi,functionName:'pay',
        account:treasury,value:BigInt(payload.value)});
      await client.call({account:signer.account.address,to:treasury,data,gas});
      const transaction = await signer.prepareTransactionRequest({to:treasury, data, gas});
      if(paused('signing',store))throw Error('Signing paused');
      raw = await signer.signTransaction(transaction);
      hash = keccak256(raw);
      // Recheck after RPC calls under the SQLite write lock before reserving any budget.
      const saved = store.change(scan.id,row => row.execution !== 'unsubmitted' ||
        submissionError(store,config,row,automatic) || row.digest!==digest || (automatic&&(!row.queuedAt||row.queueError)) ? null : {
        ...row, signerAddress:signer.account.address,signerNonce:transaction.nonce,preparedAt:new Date().toISOString(),execution:'pending', executionHash:hash, executionRaw:raw, executionMode:mode,
      });
      if (!saved) throw new Error('Execution already prepared by another worker');
      scan = saved;
    }
    if (scan.executionMode !== mode) throw new Error('Retry the original execution mode');
    if (scan.execution !== 'pending') { console.log(scan.execution, explorer(hash)); return; }
    console.log('Transaction:',explorer(hash));
    const mined = await client.getTransactionReceipt({hash}).catch(() => null);
    if (!mined) {
      if (Date.now() >= Date.parse(scan.result?.expiresAt ?? '')) throw new Error('Original clearance expired. The stored hash remains available for receipt reconciliation.');
      if(paused('broadcast',store))throw Error('Broadcast paused');
      try {
        await client.sendRawTransaction({serializedTransaction:raw as Parameters<typeof client.sendRawTransaction>[0]['serializedTransaction']});
        store.change(scan.id,row=>({...row,broadcastAt:new Date().toISOString()}));
      }
      catch (error) { console.log('Broadcast could not be confirmed. Checking the original hash.', error instanceof Error ? error.name : ''); }
    }
    const receipt = mined ?? await receiptFor(client, hash);
    const final = await confirmReceipt(client,store,scan,receipt);
    if (!final) {console.log('Included. Awaiting finalized receipt reconciliation.');return;}
    console.log(JSON.stringify({outcome:final.execution,reviewId:final.reviewId,receipt:explorer(hash)},null,2));
    if (final.execution === 'reverted') process.exitCode = 1;
  } finally { store.close(); }
}

if(command==='worker'){
  required('CLEARANCE_KEY');
  actors();
  const store=new ScanStore(config.state);
  migrate(store);
  let stopping=false;
  process.once('SIGINT',()=>{stopping=true;});
  process.once('SIGTERM',()=>{stopping=true;});
  try{
    console.log('Watching explicitly queued '+selected.info.name+' payments.');
    while(!stopping){
      store.db.prepare('INSERT OR REPLACE INTO worker_state VALUES(1,?)').run(Date.now());
      for(const pending of store.pendingExecution())await reconcileExecution(config,store,pending).catch(()=>console.warn('Receipt pending',pending.id));
      const job=nextExecution(store,config);
      if(job){
        try{await submitStore(job.result?.verdict==='review'?'request':'execute',job.id,true);}
        catch{
          store.change(job.id,row=>row.execution==='unsubmitted'?{...row,queueError:'Submission stopped before broadcast. Review the policy, signer and RPC configuration, then run a new check.'}:null);
          console.warn('Check the execution status for',job.id);
        }
      }
      if(!stopping)await new Promise(resolve=>setTimeout(resolve,3000));
    }
  }finally{store.close();}
}else if (command === 'execute' || command === 'request') {
  await submitStore(command);
} else if (command === 'approve' || command === 'reject') {
  if (!arg || !/^\d+$/.test(arg)) throw new Error('A numeric on-chain review ID is required');
  const reviewer = actor('EVM_OWNER_KEY',address.parse(required('TREASURY_REVIEWER')));
  const record = await readRecord(arg);
  if (record.status !== TxStatus.PENDING) throw new Error('Review is no longer pending');
  if (command === 'approve' && (await client.getBlock()).timestamp < record.releaseTime) {
    throw new Error('Timelock releases at ' + new Date(Number(record.releaseTime)*1000).toISOString());
  }
  const functionName = command === 'approve' ? 'approveTimeLockExecution' : 'cancelTimeLockExecution';
  const {request} = await client.simulateContract({address:treasury,abi:accountAbi,functionName,args:[BigInt(arg)],account:reviewer.account});
  assertManualActionsEnabled();
  const hash = await reviewer.writeContract(request);
  console.log('Review transaction:',explorer(hash));
  const receipt = await receiptFor(client, hash);
  const after = await readRecord(arg);
  if (receipt.status !== 'success' || !([TxStatus.COMPLETED,TxStatus.CANCELLED,TxStatus.FAILED] as number[]).includes(after.status)) {
    throw new Error('Review action did not reach a terminal account state');
  }
  const status = after.status === TxStatus.COMPLETED ? 'executed' : after.status === TxStatus.CANCELLED ? 'cancelled' : 'reverted';
  const store = new ScanStore(config.state);
  try {
    for (const scan of store.awaitingReview()) {
      if (scan.payload.account === treasury && scan.reviewId === arg) {
        store.change(scan.id,row => ({...row,execution:status,reviewHash:hash}));
      }
    }
  } finally { store.close(); }
  console.log(JSON.stringify({status,reviewId:arg,receipt:explorer(hash)},null,2));
} else if (command === 'allowed-demo' || command === 'rejected-demo' || command === 'over-cap-demo' || command === 'review-demo') {
  if(selected.live)throw Error('Demo transactions are disabled on mainnet.');
  const {agent,submitter} = actors();
  const reject = command === 'rejected-demo';
  const over = command === 'over-cap-demo';
  const review = command === 'review-demo';
  const cap = BigInt(required('TREASURY_CAP_WEI'));
  const value = BigInt(arg ?? '1');
  if (value <= 0n || (over ? value <= cap : value > cap)) throw new Error('Amount does not match this demo’s expected cap outcome');
  const destination = reject ? address.parse(required('TREASURY_DENIED_TARGET')) : target;
  if (reject && destination === target) throw new Error('Choose a different, unapproved demonstration target');
  const payload = payloadSchema.parse({chainId:selected.info.id,account:treasury,target:destination,calldata:relaySelector,value:value.toString()});
  const recipient = await client.readContract({address:target,abi:relayAbi,functionName:'recipient'});
  const relevant = reject ? destination : recipient;
  const before = await client.getBalance({address:relevant});
  const data = review ? encodeFunctionData({abi:accountAbi,functionName:'executeWithTimeLock',args:delayArgs(payload)})
    : await preparePayout(payload,agent);
  const sender = review ? agent : submitter;
  if (!reject && !over) await client.call({account:sender.account.address,to:treasury,data,gas});
  assertManualActionsEnabled();
  const hash = await sender.sendTransaction({to:treasury,data,gas});
  console.log('Demo transaction:',explorer(hash));
  const receipt = await receiptFor(client,hash);
  const after = await client.getBalance({address:relevant,blockNumber:receipt.blockNumber});
  const event = payoutEvent(receipt,payload);
  const inner = readInnerOutcomes(receipt,{address:treasury,abi:relayAbi});
  let reviewId: string | undefined;
  if (reject && (receipt.status !== 'reverted' || after !== before || event)) throw new Error('Guard rejection evidence differs from expectations');
  if (over && (!inner.some(item => item.status === TxStatus.FAILED) || after !== before || event)) throw new Error('Cap was not enforced');
  if (!reject && !over && !review && (receipt.status !== 'success' || !event || !inner.some(item => item.status === TxStatus.COMPLETED))) {
    throw new Error('Allowed payout did not execute');
  }
  if (review) {
    reviewId = txIdFromReceipt(receipt,{address:treasury})?.toString();
    if (!reviewId || after !== before || event || (await readRecord(reviewId)).status !== TxStatus.PENDING) {
      throw new Error('Review request did not remain unsettled');
    }
    const reviewer = address.parse(required('TREASURY_REVIEWER'));
    const early = await client.simulateContract({address:treasury,abi:accountAbi,functionName:'approveTimeLockExecution',
      args:[BigInt(reviewId)],account:reviewer}).then(() => false, () => true);
    if (!early) throw new Error('Pre-release review approval unexpectedly simulated successfully');
  }
  console.log(JSON.stringify({receipt:explorer(hash),status:receipt.status,reviewId,
    deltaWei:(after-before).toString(),payoutEvent:!!event,inner:inner.map(item => item.status)},null,2));
} else {
  throw new Error('Usage: npm run treasury -- execute|request|approve|reject|allowed-demo|rejected-demo|over-cap-demo|review-demo ARG');
}
