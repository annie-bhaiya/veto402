import {selected} from './networks.js';
import { ENGINE_BLOX_EVENTS_ABI, readInnerOutcomes, TxStatus, txIdFromReceipt } from '@bloxchain/sdk';
import { TransactionNotFoundError, TransactionReceiptNotFoundError, parseEventLogs, type TransactionReceipt } from 'viem';
import type { Settings } from './config.js';
import type { Scan, ScanStore } from './store.js';
import { accountAbi, assertChain, chainClient, payoutEvent } from './treasury.js';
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
    ...row,execution,reviewId,executionGasWei:String(receipt.gasUsed*receipt.effectiveGasPrice),executionRaw:null,reviewSearchBlock:receipt.blockNumber.toString(),
  } : row);
}
export async function confirmReceipt(client:ReturnType<typeof chainClient>,store:ScanStore,scan:Scan,receipt:TransactionReceipt){
  if(receipt.transactionHash!==scan.executionHash)return null;
  if(receipt.blockHash!==scan.includedHash)store.change(scan.id,row=>row.execution==='pending'?{...row,includedHash:receipt.blockHash,includedBlock:receipt.blockNumber.toString()}:null);
  const finalized=await client.getBlock({blockTag:'finalized'});
  if(finalized.number<receipt.blockNumber)return null;
  const block=await client.getBlock({blockNumber:receipt.blockNumber});
  if(block.hash!==receipt.blockHash)return null;
  return recordExecutionReceipt(store,scan,receipt);
}
// Absence from one RPC is never proof of a dropped transfer. Keep its budget
// reserved until a canonical receipt or an independent investigation resolves it.
export async function missingStatus(client:ReturnType<typeof chainClient>,scan:Scan){
  if(!scan.signerAddress||scan.signerNonce===undefined||!scan.executionHash||!scan.preparedAt||
    Date.now()-Date.parse(scan.preparedAt)<900000)return;
  try{await client.getTransaction({hash:scan.executionHash});return;}
  catch(error){if(!(error instanceof TransactionNotFoundError))throw error;}
  const nonce=await client.getTransactionCount({address:scan.signerAddress,blockTag:'finalized'});
  return nonce>scan.signerNonce?'possible replacement' as const:'possibly dropped' as const;
}
export async function reconcileExecution(config: Settings, store: ScanStore, scan: Scan) {
  if (scan.payload.chainId!==selected.info.id || !config.rpc || !scan.executionHash || scan.payload.account !== config.treasury) return;
  const client = chainClient(config.rpc);
  await assertChain(client);
  if (scan.execution === 'pending') {
    const receipt = await client.getTransactionReceipt({hash:scan.executionHash}).catch(error=>{
      if(error instanceof TransactionReceiptNotFoundError)return null;
      throw error;
    });
    if(receipt)await confirmReceipt(client,store,scan,receipt);
    else if(scan.includedHash){
      const block=await client.getBlock({blockNumber:BigInt(scan.includedBlock!)});
      if(block.hash!==scan.includedHash)store.change(scan.id,row=>row.execution==='pending'?{...row,includedHash:undefined,includedBlock:undefined}:null);
    }else{
      const missingState=await missingStatus(client,scan);
      if(missingState!==scan.missingState)store.change(scan.id,row=>row.execution==='pending'?{...row,missingState}:null);
    }
    return;
  }
  if (!scan.reviewId || scan.execution !== 'awaiting review') return;
  if (!scan.reviewReleaseAt && config.agent) {
    const item = await client.readContract({address:scan.payload.account,abi:accountAbi,account:config.agent,
      functionName:'getTransaction',args:[BigInt(scan.reviewId)]}) as {releaseTime:bigint};
    if (item.releaseTime > 0n) store.change(scan.id,row=>({...row,reviewReleaseAt:item.releaseTime.toString()}));
  }
  const latest = (await client.getBlock({blockTag:'finalized'})).number;
  const fromBlock = scan.reviewSearchBlock ? BigInt(scan.reviewSearchBlock) : latest;
  if (fromBlock > latest) return;
  const toBlock = latest - fromBlock > 1999n ? fromBlock + 1999n : latest;
  const logs = await client.getLogs({address:scan.payload.account,event:ENGINE_BLOX_EVENTS_ABI[0],
    args:{txId:BigInt(scan.reviewId)},fromBlock,toBlock,strict:true});
  const terminal = logs.find(log => [TxStatus.COMPLETED,TxStatus.CANCELLED,TxStatus.FAILED].some(status=>status===log.args.status));
  if (terminal && terminal.transactionHash && terminal.args.target.toLowerCase() === scan.payload.target) {
    const receipt = await client.getTransactionReceipt({hash:terminal.transactionHash});
    if (receipt.status !== 'success'||receipt.blockHash!==terminal.blockHash||(await client.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash) return;
    let execution: Scan['execution'] = terminal.args.status === TxStatus.CANCELLED ? 'cancelled' : 'reverted';
    if (terminal.args.status === TxStatus.COMPLETED && payoutEvent(receipt,scan.payload)) execution = 'executed';
    store.change(scan.id,row=>row.execution === 'awaiting review' ? {...row,execution,reviewHash:receipt.transactionHash,reviewGasWei:String(receipt.gasUsed*receipt.effectiveGasPrice)} : null);
  } else if (toBlock > fromBlock) {
    // Keep the tip in the next range in case another request races the RPC's index.
    store.change(scan.id,row=>({...row,reviewSearchBlock:toBlock.toString()}));
  }
}
