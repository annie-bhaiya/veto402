import { ENGINE_BLOX_EVENTS_ABI, readInnerOutcomes, TxStatus, txIdFromReceipt } from '@bloxchain/sdk';
import { parseEventLogs, type TransactionReceipt } from 'viem';
import type { Settings } from './config.js';
import type { Payload } from './model.js';
import type { Scan, ScanStore } from './store.js';
import { accountAbi, assertChain, chainClient, relayAbi } from './treasury.js';

export function payoutEvent(receipt: TransactionReceipt, payload: Payload) {
  return parseEventLogs({abi:relayAbi, logs:receipt.logs.filter(log => log.address.toLowerCase() === payload.target),eventName:'Paid'})
    .find(log => log.args.amount === BigInt(payload.value));
}
export function recordExecutionReceipt(store: ScanStore, scan: Scan, receipt: TransactionReceipt) {
  if (receipt.transactionHash !== scan.executionHash || receipt.to?.toLowerCase() !== scan.payload.account) return null;
  const account = scan.payload.account;
  let execution: Scan['execution'] = 'reverted';
  let reviewId: string | null = null;
  if (receipt.status === 'success' && scan.executionMode === 'execute' && payoutEvent(receipt,scan.payload) &&
    readInnerOutcomes(receipt,{address:account}).some(item => item.status === TxStatus.COMPLETED)) execution = 'executed';
  if (receipt.status === 'success' && scan.executionMode === 'request') {
    const id = txIdFromReceipt(receipt,{address:account});
    if (id === undefined) return null;
    execution = 'awaiting review';
    reviewId = id.toString();
  }
  return store.change(scan.id,row => row.execution === 'pending' ? {
    ...row,execution,reviewId,executionRaw:null,reviewSearchBlock:receipt.blockNumber.toString(),
  } : row);
}
export async function reconcileExecution(config: Settings, store: ScanStore, scan: Scan) {
  if (!config.rpc || !scan.executionHash || scan.payload.account !== config.treasury) return;
  const client = chainClient(config.rpc);
  await assertChain(client);
  if (scan.execution === 'pending') {
    const receipt = await client.getTransactionReceipt({hash:scan.executionHash}).catch(()=>null);
    if (receipt) recordExecutionReceipt(store,scan,receipt);
    return;
  }
  if (!scan.reviewId || scan.execution !== 'awaiting review') return;
  if (!scan.reviewReleaseAt && config.agent) {
    const item = await client.readContract({address:scan.payload.account,abi:accountAbi,account:config.agent,
      functionName:'getTransaction',args:[BigInt(scan.reviewId)]}) as {releaseTime:bigint};
    if (item.releaseTime > 0n) store.change(scan.id,row=>({...row,reviewReleaseAt:item.releaseTime.toString()}));
  }
  const latest = await client.getBlockNumber();
  const fromBlock = scan.reviewSearchBlock ? BigInt(scan.reviewSearchBlock) : latest;
  if (fromBlock > latest) return;
  const toBlock = latest - fromBlock > 1999n ? fromBlock + 1999n : latest;
  const logs = await client.getLogs({address:scan.payload.account,event:ENGINE_BLOX_EVENTS_ABI[0],
    args:{txId:BigInt(scan.reviewId)},fromBlock,toBlock,strict:true});
  const terminal = logs.find(log => [TxStatus.COMPLETED,TxStatus.CANCELLED,TxStatus.FAILED].some(status=>status===log.args.status));
  if (terminal && terminal.transactionHash && terminal.args.target.toLowerCase() === scan.payload.target) {
    const receipt = await client.getTransactionReceipt({hash:terminal.transactionHash});
    if (receipt.status !== 'success') return;
    let execution: Scan['execution'] = terminal.args.status === TxStatus.CANCELLED ? 'cancelled' : 'reverted';
    if (terminal.args.status === TxStatus.COMPLETED && payoutEvent(receipt,scan.payload)) execution = 'executed';
    store.change(scan.id,row=>row.execution === 'awaiting review' ? {...row,execution,reviewHash:receipt.transactionHash} : null);
  } else if (toBlock > fromBlock) {
    // Keep the tip in the next range in case another request races the RPC's index.
    store.change(scan.id,row=>({...row,reviewSearchBlock:toBlock.toString()}));
  }
}
