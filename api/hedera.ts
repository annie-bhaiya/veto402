import {selected} from './networks.js';
import { createHash } from 'node:crypto';
import { Client, PrivateKey, TopicMessageSubmitTransaction, Transaction, TransactionId } from '@hiero-ledger/sdk';
import type {Candidate} from '../sdk/src/payer.js';
export {makePayer,paymentCandidate} from '../sdk/src/payer.js';
import { z } from 'zod';
import { type Receipt } from './model.js';
import type { Settings } from './config.js';

const idPattern = /^\d+\.\d+\.\d+@\d+\.\d+$/;
const tinybar = z.number().int().safe();
const mirrorTxn = z.object({
  transaction_id: z.string(), result: z.string(), charged_tx_fee: tinybar,
  transfers: z.array(z.object({ account:z.string(), amount:tinybar })).optional(),
  consensus_timestamp:z.string(), name:z.string(),
});
export async function mirrorJson(config: Settings, path: string) {
  const response = await fetch(new URL('/api/v1/' + path, config.mirror), {
    signal:AbortSignal.timeout(6500), redirect:'error',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Mirror Node unavailable');
  return response.json();
}
function mirrorId(id: string) {
  return id.replace('@', '-').replace(/\.(\d+)$/, '-$1');
}
export async function mirrorTransaction(config: Settings, id: string) {
  if (!idPattern.test(id)) throw new Error('Invalid Hedera transaction ID');
  const raw = await mirrorJson(config, 'transactions/' + mirrorId(id));
  const list = z.array(mirrorTxn).parse(raw?.transactions ?? []);
  return list.find(tx => tx.result === 'SUCCESS' && tx.transaction_id === mirrorId(id)) ?? null;
}
function inspect(tx: z.infer<typeof mirrorTxn>, candidate: Candidate, payer: string, broker: string) {
  const feePayer = tx.transaction_id.split('-')[0];
  const fee = feePayer === broker ? BigInt(tx.charged_tx_fee) : 0n;
  const payerFee = feePayer === payer ? BigInt(tx.charged_tx_fee) : 0n;
  const amount = BigInt(candidate.amount);
  const net = (account: string) => (tx.transfers ?? []).filter(item => item.account === account)
    .reduce((sum, item) => sum + BigInt(item.amount), 0n);
  const recipientFee = feePayer === candidate.payTo ? BigInt(tx.charged_tx_fee) : 0n;
  if (payer === candidate.payTo || net(candidate.payTo) + recipientFee !== amount || -net(payer) - payerFee !== amount) return null;
  const [account, seconds, nanos] = tx.transaction_id.split('-');
  return {id:account + '@' + seconds + '.' + nanos, amount:candidate.amount,
    fees:fee.toString(), payer, payTo:candidate.payTo} satisfies Receipt;
}
export async function reconcileTransfer(config: Settings, encoded: string, knownId: string | undefined, payer: string | undefined) {
  if (!config.broker) return null;
  const candidate = JSON.parse(encoded) as Candidate;
  if (knownId && mirrorId(knownId) !== mirrorId(candidate.tx) || payer && payer !== candidate.payer) return null;
  const tx = await mirrorTransaction(config, candidate.tx);
  return tx && tx.name === 'CRYPTOTRANSFER' ? inspect(tx, candidate, candidate.payer, config.broker) : null;
}
export async function publishHcs(config: Settings, body: object, reserve: (candidate: string, signed?: string) => boolean, prepared?: string, stopped=()=>false) {
  if (!config.broker || !config.brokerKey || !config.topic) throw new Error('HCS is not configured');
  const message = JSON.stringify(body);
  if (Buffer.byteLength(message) > 1024) throw new Error('HCS record exceeds one message');
  const key = PrivateKey.fromStringECDSA(config.brokerKey);
  const client = (selected.fee==='mainnet'?Client.forMainnet():Client.forTestnet()).setOperator(config.broker, key).setRequestTimeout(7500);
  try {
    let transaction: Transaction;
    if (prepared) {
      transaction = Transaction.fromBytes(Buffer.from(prepared,'base64'));
      const timestamp = Number(transaction.transactionId?.validStart?.seconds);
      if (!timestamp || Date.now()/1000 > timestamp + 175) return null;
    } else {
      transaction = new TopicMessageSubmitTransaction({topicId:config.topic,message,maxChunks:1})
        .setTransactionId(TransactionId.generate(config.broker)).setTransactionValidDuration(180)
        .setRegenerateTransactionId(false).setMaxAttempts(1).freezeWith(client);
      await transaction.sign(key);
      if (!reserve(transaction.transactionId!.toString(),Buffer.from(transaction.toBytes()).toString('base64'))) return null;
    }
    transaction.setMaxAttempts(1);
    const txId = transaction.transactionId!.toString();
    if(stopped())throw Error('Audit submission paused');
    const response = await transaction.execute(client);
    const receipt = await response.getReceipt(client);
    return {id:txId, sequence:receipt.topicSequenceNumber?.toString()};
  } finally {
    client.close();
  }
}
const market=({1:'ethereum',11155111:'ethereum',84532:'base',8453:'base',10:'optimism',11155420:'optimism',42161:'arbitrum',421614:'arbitrum'} as const)[selected.info.id];
export async function providerObservation(response: Response) {
  if (!response.ok || !response.headers.get('content-type')?.includes('json') || !response.body) throw new Error('Provider data unavailable');
  const reader = response.body.getReader();
  const bytes: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 262144) throw new Error('Provider response too large');
      bytes.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const body = Buffer.concat(bytes);
  const data = z.object({assessment:z.string().trim().min(1).max(6000).optional(),
    answer:z.string().trim().min(1).max(6000).nullish()}).parse(JSON.parse(body.toString('utf8')));
  const text = data.assessment ?? data.answer;
  if (!text) throw new Error('Provider returned no liquidation assessment');
  return {sha256:createHash('sha256').update(body).digest('hex'),
    observation:'WETH liquidation context on '+market+' mainnet · ' + text};
}
export const providerRequest = {
  method:'POST', headers:{accept:'application/json','content-type':'application/json'},
  body:JSON.stringify({asset:'WETH',chain:market}),
};
