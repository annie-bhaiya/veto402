import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { decodePaymentRequiredHeader } from '@x402/core/http';
import { idSchema, settings } from '../api/config.js';
import { mirrorJson, mirrorTransaction, providerRequest } from '../api/hedera.js';
import { asset, chainId, network, payloadSchema, relaySelector, transactionLink } from '../api/model.js';

const [task,origin='http://localhost:8088',id] = process.argv.slice(2);
if (task === 'smoke') {
  const config = await (await fetch(origin+'/api/config')).json();
  for (const path of ['/api/health','/api/ready','/api/auth/config','/','/docs','/dashboard','/dashboard/agents','/activity','/treasury','/scan/' + 'x'.repeat(32)]) {
    const result = await fetch(origin+path,{signal:AbortSignal.timeout(10000)});
    assert.equal(result.status,200,path);
    if (!path.startsWith('/api')) assert.match(await result.text(),/<title>veto402/);
  }
  assert.equal((await fetch(origin+'/api/operator/activity')).status,401);
  const payload = payloadSchema.parse({chainId,
    account:config.account ?? '0x1111111111111111111111111111111111111111',
    target:config.target ?? '0x2222222222222222222222222222222222222222',calldata:relaySelector,value:'1'});
  const quote = await fetch(origin+'/api/scan',{method:'POST',headers:{'content-type':'application/json',
    'idempotency-key':randomBytes(24).toString('base64url'),accept:'application/json'},body:JSON.stringify(payload),
    signal:AbortSignal.timeout(15000)});
  if (config.broker) {
    const expected = idSchema.parse(config.broker);
    assert.equal(quote.status,402,await quote.clone().text());
    const required = decodePaymentRequiredHeader(quote.headers.get('payment-required')!);
    const option = required.accepts.find(item => item.asset === asset && item.network === network && item.payTo === expected);
    assert.ok(option);
    assert.equal(option.amount,config.fee);
    assert.equal(option.extra.assetTransferMethod,'cryptoTransfer');
    assert.equal(option.extra.paymentFlow,'upfront');
    console.log(JSON.stringify({health:'ok',routes:'ok',operatorAuth:'ok',status:quote.status,option},null,2));
  } else {
    assert.equal(quote.status,503);
    console.log('Health, dashboard routes and operator authentication passed. Configure a broker to verify the x402 quote.');
  }
} else if (task === 'provider-quote') {
  const config = settings();
  const url = config.providerUrl ?? 'https://www.onchainrouter.io/api/tools/liquidation-pressure';
  const response = await fetch(url,{...providerRequest,redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,402);
  const quote = decodePaymentRequiredHeader(response.headers.get('payment-required')!);
  const option = quote.accepts.find(entry=>entry.asset===asset && entry.network===network && entry.scheme==='exact');
  assert.ok(option);
  if (config.providerPayTo) assert.equal(option.payTo,config.providerPayTo);
  if (config.providerMax) assert.ok(BigInt(option.amount) <= BigInt(config.providerMax));
  console.log(JSON.stringify({url,quote:option,receiptHeader:'PAYMENT-RESPONSE'},null,2));
} else if (task === 'scan' && id) {
  const config = settings();
  const record = await (await fetch(origin+'/api/scans/'+encodeURIComponent(id),{signal:AbortSignal.timeout(10000)})).json();
  assert.equal(record.id,id);
  assert.ok(record.incoming && record.outgoing && record.links.auditTransaction);
  assert.ok(config.broker);
  const [incoming,outgoing] = await Promise.all([mirrorTransaction(config,record.incoming.id),mirrorTransaction(config,record.outgoing.id)]);
  assert.ok(incoming && outgoing);
  assert.equal(record.incoming.payTo,config.broker);
  assert.equal(record.outgoing.payer,config.broker);
  assert.notEqual(record.incoming.payer,config.broker);
  if (process.env.PAYER_HEDERA_ACCOUNT) assert.equal(record.incoming.payer,process.env.PAYER_HEDERA_ACCOUNT);
  const [auditId] = record.links.auditTransaction.split('/').slice(-1);
  const audit = await mirrorJson(config,'transactions/' + auditId);
  const auditTx = audit?.transactions?.find((tx:{result:string})=>tx.result==='SUCCESS');
  assert.ok(auditTx);
  const topic = await mirrorJson(config,'topics/'+config.topic+'/messages/'+auditTx.consensus_timestamp);
  const message = JSON.parse(Buffer.from(topic.message,'base64').toString('utf8'));
  assert.equal(message.scanId,record.auditId);
  assert.equal(message.digest,record.digest);
  assert.equal(message.verdict,record.verdict);
  assert.equal(message.incoming[0],record.incoming.id);
  assert.equal(message.outgoing[0],record.outgoing.id);
  assert.ok(record.result.providerEvidence?.sha256);
  assert.notEqual(record.margin,null);
  assert.equal(record.margin,(BigInt(record.incoming.amount)-BigInt(record.outgoing.amount)-BigInt(record.knownFees)).toString());
  console.log(JSON.stringify({message,marginTinybars:record.margin,links:{...record.links,
    incoming:transactionLink(record.incoming.id),outgoing:transactionLink(record.outgoing.id)}},null,2));
} else {
  throw new Error('Usage: npm run verify -- smoke [WEB_ORIGIN] | provider-quote | scan WEB_ORIGIN SCAN_ID');
}
