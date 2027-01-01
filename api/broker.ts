import {paused} from './operations.js';
import {selected} from './networks.js';
import {policyCheck} from './policy.js';
import { createHash } from 'node:crypto';
import { signClearance } from './clearance.js';
import type { Settings } from './config.js';
import { makePayer, mirrorJson, mirrorTransaction, providerObservation, providerRequest, publishHcs, reconcileTransfer } from './hedera.js';
import { asset, basescan, hashscan, transactionLink, type Result } from './model.js';
import type { Scan, ScanStore } from './store.js';
import { evaluate } from './treasury.js';

export const paymentConfigured = (config: Settings, store?:ScanStore) =>
  !paused('fees',store) && !!(config.broker && config.brokerKey && config.topic && config.providerUrl && config.providerPayTo
    && config.providerMax && config.clearanceKey && config.operator
    && config.agent && config.treasury && config.target && config.cap && config.rpc);

export async function purchase(config: Settings, store: ScanStore, scan: Scan) {
  if (!config.broker || !config.brokerKey || !config.providerPayTo || !config.providerMax || !config.providerUrl) return;
  const payer = makePayer(config.broker, config.brokerKey, config.providerPayTo, config.providerMax, {
    network:selected.network,expectedUrl:config.providerUrl, onePayment:true,
    record:candidate => {
      const saved = store.change(scan.id, row => paused('fees',store)||row.outgoingCandidate ? null : {...row, outgoingCandidate:candidate});
      if (!saved) throw new Error('A purchase has already been prepared');
    },
  });
  const response = await payer.fetch(config.providerUrl, {
    ...providerRequest, signal:AbortSignal.timeout(20000),
  });
  const settlement = payer.settlement(response);
  if (!settlement) throw new Error('Provider did not confirm an x402 settlement');
  store.change(scan.id, row => ({...row, outgoing:settlement}));
  const providerEvidence = await providerObservation(response);
  store.change(scan.id, row => ({...row, providerEvidence}));
}
const auditId = (scan: Scan) => createHash('sha256').update('veto402-audit-v1:' + scan.id).digest('hex');
const baseAudit = (scan: Scan) => ({
  v:1,chainId:scan.payload.chainId,network:selected.network, scanId:auditId(scan), digest:scan.digest, verdict:scan.result?.verdict, asset,
  incoming:scan.incoming && [scan.incoming.id, scan.incoming.amount, scan.incoming.fees],
  outgoing:scan.outgoing?.fees !== undefined ? [scan.outgoing.id, scan.outgoing.amount, scan.outgoing.fees] : null,
  outgoingOutcome:scan.outgoing?.fees !== undefined ? 'confirmed' : scan.outgoingCandidate ? 'unreconciled' : 'unavailable',
  observation:scan.result?.providerEvidence?.sha256,
});
async function recoverHcs(config: Settings, id: string) {
  const tx = await mirrorTransaction(config, id);
  if (!tx || tx.name !== 'CONSENSUSSUBMITMESSAGE') return null;
  const topic = await mirrorJson(config, 'topics/' + config.topic + '/messages/' + tx.consensus_timestamp);
  return topic?.topic_id === config.topic ? {
    id, sequence:String(topic.sequence_number), fees:String(tx.charged_tx_fee),
  } : null;
}

export function createBroker(config: Settings, store: ScanStore, dependencies = {purchase, reconcileTransfer, publishHcs, recoverHcs, evaluate}) {
  const processing = new Map<string, Promise<void>>();
  async function run(id: string) {
    let scan = store.get(id);
    if (!scan?.incomingCandidate || scan.economicsAudit?.fees !== undefined || paused('fees',store)) return;
    if (scan.incoming?.fees === undefined) {
      const confirmed = await dependencies.reconcileTransfer(config, scan.incomingCandidate, scan.incoming?.id, scan.incoming?.payer);
      if (!confirmed || confirmed.payer === config.broker) return;
      scan = store.change(id, row => ({...row, incoming:confirmed}))!;
    }
    if (paused('fees',store)) return;
    if (scan.providerState === 'idle') {
      const claimed = store.change(id, row => !paused('fees',store)&&row.providerState === 'idle' ? {...row, providerState:'started'} : null);
      if (!claimed) return;
      try { await dependencies.purchase(config, store, claimed); }
      catch (error) { console.warn('Provider purchase unavailable', id, error instanceof Error ? error.name : 'error'); }
      scan = store.change(id, row => ({...row, providerState:'done'}))!;
    }
    if (scan.outgoing?.fees === undefined && scan.outgoingCandidate) {
      const confirmed = await dependencies.reconcileTransfer(config, scan.outgoingCandidate, scan.outgoing?.id, config.broker)
        .catch(() => null);
      if (confirmed) scan = store.change(id, row => ({...row, outgoing:confirmed}))!;
    }
    if (!scan.result) {
      // Give a known provider settlement time to appear in the Mirror Node.
      if (scan.outgoing && scan.outgoing.fees === undefined && Date.now() - Date.parse(scan.createdAt) < 90000) return;
      const check=scan.agentId?policyCheck(store,config,scan.agentId,scan.payload):null;
      const problem=check?.error??(check&&check.policy.revision!==scan.policyRevision?'Policy changed. Run a new check.':null);
      const evaluation = problem?{verdict:'blocked' as const,simulation:'skipped' as const,reasons:[problem],action:'Payment blocked'}:
        await dependencies.evaluate(check?.settings??config, scan.payload, !!scan.providerEvidence && scan.outgoing?.fees !== undefined);
      const result: Result = {...evaluation, id, digest:scan.digest, scannedAt:new Date().toISOString(),
        expiresAt:new Date(Date.now() + 120000).toISOString(), providerEvidence:scan.providerEvidence};
      if (result.verdict !== 'blocked' && config.clearanceKey) result.clearance = signClearance(config.clearanceKey, result);
      scan = store.change(id, row => ({...row, result, providerState:'done'}))!;
    }
    if (paused('fees',store)) return;
    if (!scan.audit) {
      const prior = scan.auditCandidate ? await dependencies.recoverHcs(config, scan.auditCandidate) : null;
      if(paused('fees',store))return;
      const entry = prior ?? await dependencies.publishHcs(config, {...baseAudit(scan), event:'scan'}, (candidate, signed) =>
        !!store.change(id, row => row.auditCandidate ? null : {...row, auditCandidate:candidate,auditSigned:signed}),
      scan.auditSigned,()=>paused('fees',store));
      if (entry) scan = store.change(id, row => ({...row, audit:entry}))!;
    }
    if (scan.audit && scan.audit.fees === undefined) {
      const entry = await dependencies.recoverHcs(config, scan.audit.id);
      if (entry) scan = store.change(id, row => ({...row, audit:entry}))!;
    }
    if (!paused('fees',store) && scan.audit?.fees !== undefined && scan.incoming?.fees !== undefined && !scan.economicsAudit &&
      (scan.outgoing?.fees !== undefined || !scan.outgoingCandidate)) {
      const knownFees = BigInt(scan.audit.fees) + BigInt(scan.incoming.fees) + BigInt(scan.outgoing?.fees ?? '0');
      const margin = BigInt(scan.incoming.amount) - BigInt(scan.outgoing?.amount ?? '0') - knownFees;
      const prior = scan.economicsAuditCandidate ? await dependencies.recoverHcs(config, scan.economicsAuditCandidate) : null;
      if(paused('fees',store))return;
      const entry = prior ?? await dependencies.publishHcs(config, {...baseAudit(scan), event:'economics', previous:scan.audit.id,
        knownFees:knownFees.toString(), marginBeforeThisMessage:margin.toString()}, (candidate, signed) =>
        !!store.change(id, row => row.economicsAuditCandidate ? null : {...row, economicsAuditCandidate:candidate,economicsAuditSigned:signed}),
      scan.economicsAuditSigned,()=>paused('fees',store));
      if (entry) store.change(id, row => ({...row, economicsAudit:entry}));
    }
    const economicsAudit = scan.economicsAudit;
    if (economicsAudit && economicsAudit.fees === undefined) {
      const confirmed = await dependencies.recoverHcs(config, economicsAudit.id);
      if (confirmed) store.change(id, row => ({...row, economicsAudit:confirmed}));
    }
  }
  return {
    run(id: string) {
      const prior = processing.get(id);
      if (prior) return prior;
      const work = run(id).catch(error => {
        console.warn('Scan reconciliation pending', id, error instanceof Error ? error.name : 'error');
      }).finally(() => processing.delete(id));
      processing.set(id, work);
      return work;
    },
    drain: () => Promise.allSettled(processing.values()),
  };
}

export function view(config: Settings, scan: Scan, operator = false) {
  const incoming = scan.incoming?.fees !== undefined ? scan.incoming : null;
  const outgoing = scan.outgoing?.fees !== undefined ? scan.outgoing : null;
  const knownFees = [incoming?.fees, outgoing?.fees, scan.audit?.fees, scan.economicsAudit?.fees]
    .reduce<bigint>((sum, fee) => sum + BigInt(fee ?? 0), 0n);
  const margin = incoming && scan.economicsAudit?.fees !== undefined && (outgoing || !scan.outgoingCandidate)
    ? (BigInt(incoming.amount) - BigInt(outgoing?.amount ?? 0) - knownFees).toString() : null;
  const explorerTopic = config.topic ? hashscan + '/topic/' + config.topic : null;
  const result = scan.result && {...scan.result, clearance:undefined};
  return {
    id:scan.id, network:selected.network, agentId:scan.agentId, keyId:scan.keyId, auditId:auditId(scan), payload:scan.payload, digest:scan.digest, verdict:result?.verdict ?? null, result,
    queuedAt:scan.queuedAt??null,queueError:scan.queueError??null,policyRevision:scan.policyRevision,
    executionGasWei:scan.executionGasWei??null,reviewGasWei:scan.reviewGasWei??null,
    settlementStage:scan.execution==='pending'?(scan.includedBlock?'included':scan.missingState?scan.missingState:scan.preparedAt&&Date.now()-Date.parse(scan.preparedAt)>900000?'unresolved':scan.broadcastAt?'submitted':'signed or broadcast unknown'):
      scan.execution==='unsubmitted'?(scan.queueError?'stopped':scan.queuedAt?'queued':'unsubmitted'):scan.execution,
    createdAt:scan.createdAt, execution:scan.execution, reviewId:scan.reviewId, reviewReleaseAt:scan.reviewReleaseAt ?? null,
    paymentStatus:incoming ? 'confirmed' : 'reconciling',
    providerStatus:outgoing ? 'confirmed' : scan.outgoingCandidate ? 'reconciling' : scan.result ? 'unavailable' : 'pending',
    auditStatus:scan.audit ? 'published' : 'pending',
    incoming, outgoing, knownFees:knownFees.toString(), margin, asset,
    clearanceExpiresAt:result?.expiresAt ?? null,
    links:{
      broker:config.broker ? hashscan + '/account/' + config.broker : null,
      incoming:incoming ? transactionLink(incoming.id) : null,
      outgoing:outgoing ? transactionLink(outgoing.id) : null,
      audit:scan.audit?.sequence && explorerTopic ? explorerTopic + '?sequenceNumber=' + scan.audit.sequence : null,
      auditTransaction:scan.audit ? transactionLink(scan.audit.id) : null,
      economics:scan.economicsAudit ? transactionLink(scan.economicsAudit.id) : null,
      execution:scan.executionHash ? basescan + '/tx/' + scan.executionHash : null,
      review:scan.reviewHash ? basescan + '/tx/' + scan.reviewHash : null,
    },
    ...(operator ? {auditSequence:scan.audit?.sequence ?? null} : {}),
  };
}
