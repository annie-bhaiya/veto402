import {selected} from '../api/networks.js';
import { readFileSync } from 'node:fs';
import { idSchema, required } from '../api/config.js';
import { makePayer } from '../api/hedera.js';
import { payloadSchema, transactionLink, uint } from '../api/model.js';

const [origin, source, keyOption, payToInput, maxInput] = process.argv.slice(2);
if (!origin || !source || !payToInput || !maxInput || !/^[a-zA-Z0-9_-]{32,96}$/.test(keyOption ?? '')) {
  throw new Error('Usage: npm run payer -- HTTPS_API_ORIGIN PAYLOAD_FILE_OR_BASE64URL IDEMPOTENCY_KEY BROKER_ID MAX_TINYBARS');
}
const url = new URL(origin);
if (url.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(url.hostname)) throw new Error('The payer requires HTTPS outside localhost');
url.pathname = url.pathname.replace(/\/$/, '') + '/scan';
url.search = '';
const raw = source.startsWith('@') ? readFileSync(source.slice(1), 'utf8') : Buffer.from(source, 'base64url').toString('utf8');
const payload = payloadSchema.parse(JSON.parse(raw));
const account = idSchema.parse(required('PAYER_HEDERA_ACCOUNT'));
const payTo = idSchema.parse(payToInput);
if (account === payTo) throw new Error('Payer must be independent of the broker account');
const payer = makePayer(account, required('PAYER_HEDERA_KEY'), payTo, uint.parse(maxInput), {
  network:selected.network,onePayment:true, expectedUrl:url.href,
});
console.log('Idempotency key:', keyOption);
const response = await payer.fetch(url.href, {method:'POST', signal:AbortSignal.timeout(35000),
  headers:{'content-type':'application/json', accept:'application/json','idempotency-key':keyOption}, body:JSON.stringify(payload)});
const settlement = payer.settlement(response);
const result = await response.json();
if (settlement) console.log('Facilitator settlement:', transactionLink(settlement.id));
console.log(JSON.stringify(result, null, 2));
const scanId = result.id ?? result.scanId;
if (scanId) console.log('Dashboard path: /scan/' + scanId);
if (!response.ok) process.exitCode = 1;
