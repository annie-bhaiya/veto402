import { createHash } from 'node:crypto';
import { Client, PrivateKey, TopicMessageSubmitTransaction, Transaction, TransactionId } from '@hiero-ledger/sdk';
import { createClientHederaSigner, getNetForAccount, inspectHederaTransaction, isCryptoTransferPayload } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { wrapFetchWithPayment } from '@x402/fetch';
import { z } from 'zod';
import { asset, network, type Receipt } from './model.js';
import type { Settings } from './config.js';

const idPattern = /^\d+\.\d+\.\d+@\d+\.\d+$/;
const tinybar = z.number().int().safe();
const mirrorTxn = z.object({
  transaction_id: z.string(), result: z.string(), charged_tx_fee: tinybar,
  transfers: z.array(z.object({ account:z.string(), amount:tinybar })).optional(),
  consensus_timestamp:z.string(), name:z.string(),
});
type Candidate = { tx: string; payer: string; payTo: string; amount: string };

export function paymentCandidate(payload: unknown, payTo: string, amount: string) {
  if (isCryptoTransferPayload(payload)) {
    const detail = inspectHederaTransaction(payload.transaction);
    const tx = detail.transactionId;
    const payers = [...new Set(detail.hbarTransfers.map(transfer => transfer.accountId))]
      .filter(account => account !== payTo && getNetForAccount(detail.hbarTransfers, account) === -BigInt(amount));
    if (idPattern.test(tx) && payers.length === 1 && getNetForAccount(detail.hbarTransfers,payTo) === BigInt(amount)) {
      return JSON.stringify({tx,payer:payers[0],payTo,amount} satisfies Candidate);
    }
  }
  throw new Error('Unsupported Hedera payment payload');
}
export function makePayer(account: string, key: string, payTo: string, max: string, options: {
  record?: (candidate: string) => void;
  expectedUrl?: string;
  onePayment?: boolean;
} = {}) {
  const signer = createClientHederaSigner(account, PrivateKey.fromStringECDSA(key), { network });
  const client = new x402Client().register(network, new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets:[{ network, asset, maxAmountPerPayment:max }] })
    .registerPolicy((version, requirements) => version === 2 ? requirements.filter(item =>
      item.network === network && item.scheme === 'exact' && item.asset === asset &&
      (item.extra?.assetTransferMethod == null || item.extra.assetTransferMethod === 'cryptoTransfer') &&
      item.payTo === payTo && /^\d+$/.test(item.amount) && BigInt(item.amount) > 0n && BigInt(item.amount) <= BigInt(max)
    ) : []);
  let sent = false;
  let quoted = '';
  client.onAfterPaymentCreation(async ({paymentPayload}) => {
    quoted = paymentPayload.accepted.amount;
    options.record?.(paymentCandidate(paymentPayload.payload, payTo, quoted));
  });
  const paidFetch = wrapFetchWithPayment(async (input, init) => {
    const request = new Request(input, init);
    if (options.expectedUrl && request.url !== new URL(options.expectedUrl).href) throw new Error('Unexpected provider URL');
    if (request.headers.has('payment-signature')) {
      if (sent && options.onePayment) throw new Error('One payment is allowed per purchase');
      sent = true;
    }
    return fetch(request, { redirect:'error' });
  }, client);
  const http = new x402HTTPClient(client);
  return {
    fetch:paidFetch,
    settlement(response: Response) {
      if (!response.headers.has('payment-response')) return null;
      const r = http.getPaymentSettleResponse(name => response.headers.get(name));
      if (!r.success || r.network !== network || !idPattern.test(r.transaction) || !quoted) return null;
      return {id:r.transaction, amount:quoted, payer:account, payTo} satisfies Receipt;
    },
  };
}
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
export async function publishHcs(config: Settings, body: object, reserve: (candidate: string, signed?: string) => boolean, prepared?: string) {
  if (!config.broker || !config.brokerKey || !config.topic) throw new Error('HCS is not configured');
  const message = JSON.stringify(body);
  if (Buffer.byteLength(message) > 1024) throw new Error('HCS record exceeds one message');
  const key = PrivateKey.fromStringECDSA(config.brokerKey);
  const client = Client.forTestnet().setOperator(config.broker, key).setRequestTimeout(7500);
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
    const response = await transaction.execute(client);
    const receipt = await response.getReceipt(client);
    return {id:txId, sequence:receipt.topicSequenceNumber?.toString()};
  } finally {
    client.close();
  }
}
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
    observation:'WETH liquidation context on Base mainnet · ' + text};
}
export const providerRequest = {
  method:'POST', headers:{accept:'application/json','content-type':'application/json'},
  body:JSON.stringify({asset:'WETH',chain:'base'}),
};
