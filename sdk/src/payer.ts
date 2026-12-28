import { PrivateKey } from '@hiero-ledger/sdk';
import { createClientHederaSigner, getNetForAccount, inspectHederaTransaction, isCryptoTransferPayload } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { wrapFetchWithPayment } from '@x402/fetch';
const asset='0.0.0';
const idPattern = /^\d+\.\d+\.\d+@\d+\.\d+$/;
export type Candidate = { tx: string; payer: string; payTo: string; amount: string };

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
  network?:'hedera:mainnet'|'hedera:testnet';
  record?: (candidate: string) => void;
  expectedUrl?: string;
  onePayment?: boolean;
} = {}) {
  const network=options.network??'hedera:testnet';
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
      return {id:r.transaction, amount:quoted, payer:account, payTo};
    },
  };
}
