import {selected} from './networks.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import type { ExecutionStatus, Payload, Receipt, Result } from './model.js';
import type { Hex } from 'viem';

export type Scan = {
  id: string;
  requestKey: string;
  agentId?: string;
  keyId?: string;
  policyRevision?:number;
  queuedAt?:string;
  queueError?:string;
  completedAt?:string;
  digest: Hex;
  payload: Payload;
  createdAt: string;
  incomingCandidate: string | null;
  incoming: Receipt | null;
  outgoingCandidate: string | null;
  outgoing: Receipt | null;
  providerState: 'idle' | 'started' | 'done';
  auditCandidate: string | null;
  auditSigned?: string;
  audit: { id: string; sequence?: string; fees?: string } | null;
  economicsAuditCandidate: string | null;
  economicsAuditSigned?: string;
  economicsAudit: { id: string; sequence?: string; fees?: string } | null;
  providerEvidence?: Result['providerEvidence'];
  result: Result | null;
  execution: ExecutionStatus;
  feeReserved?:string;
  executionGasWei?:string;
  reviewGasWei?:string;
  preparedAt?:string;
  signerAddress?:Hex;
  signerNonce?:number;
  missingState?:'possible replacement'|'possibly dropped';
  broadcastAt?:string;
  includedBlock?:string;
  includedHash?:string;
  executionHash: Hex | null;
  executionRaw: Hex | null;
  executionMode?: 'execute' | 'request';
  reviewId: string | null;
  reviewReleaseAt?: string;
  reviewHash?: Hex;
  reviewSearchBlock?: string;
};
const parse = (value: unknown) => JSON.parse(String(value)) as Scan;

export class ScanStore {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), {recursive:true});
    this.db = new DatabaseSync(path);
    const legacy=this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='scans'").get();
    this.db.exec('CREATE TABLE IF NOT EXISTS deployment_network (id INTEGER PRIMARY KEY CHECK(id=1), profile TEXT NOT NULL)');
    this.db.prepare('INSERT OR IGNORE INTO deployment_network VALUES(1,?)').run(legacy?'84532/testnet':selected.profile);
    if(this.db.prepare('SELECT profile FROM deployment_network WHERE id=1').get()?.profile!==selected.profile){
      this.db.close();
      throw Error('This database belongs to another network pair. Use a separate STATE_PATH.');
    }
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS emergency_stops(
        action TEXT PRIMARY KEY CHECK(action IN ('fees','signing','broadcast')),
        actor TEXT NOT NULL, changedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS retries(scan TEXT,kind TEXT,due INTEGER,attempts INTEGER,PRIMARY KEY(scan,kind));
      CREATE TABLE IF NOT EXISTS agent_policy(agentId TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS scans (
        id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, digest TEXT NOT NULL,
        incoming_candidate TEXT UNIQUE, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scans_created ON scans(json_extract(body,'$.createdAt'));
      CREATE INDEX IF NOT EXISTS unsettled_scans ON scans(id)
        WHERE json_type(body, '$.economicsAudit.fees') IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending_execution ON scans ((1))
        WHERE json_extract(body, '$.execution') = 'pending';`);
  }
  ready() { this.db.prepare('SELECT id FROM scans LIMIT 1').get(); }
  close() { this.db.close(); }
  get(id: string) {
    const row = this.db.prepare('SELECT body FROM scans WHERE id = ?').get(id);
    return row ? parse(row.body) : null;
  }
  byKey(key: string) {
    const row = this.db.prepare('SELECT body FROM scans WHERE request_key = ?').get(key);
    return row ? parse(row.body) : null;
  }
  byIncoming(candidate: string) {
    const row = this.db.prepare('SELECT body FROM scans WHERE incoming_candidate = ?').get(candidate);
    return row ? parse(row.body) : null;
  }
  list(limit = 100) {
    return this.db.prepare('SELECT body FROM scans ORDER BY rowid DESC LIMIT ?').all(limit).map(row => parse(row.body));
  }
  // Avoid starving newer work behind a permanently unavailable upstream receipt.
  batch(kind:'economics'|'review',now=Date.now()){
    const condition=kind==='economics'?"json_type(body,'$.economicsAudit.fees') IS NULL":"json_extract(body,'$.execution')='awaiting review'";
    return this.db.prepare("SELECT body FROM scans LEFT JOIN retries ON retries.scan=scans.id AND retries.kind=? WHERE "+condition+
      " AND (retries.kind IS NULL OR retries.kind='review' OR retries.attempts<12) AND coalesce(retries.due,0)<=? ORDER BY coalesce(retries.due,CAST(unixepoch(json_extract(body,'$.createdAt')) AS INTEGER)*1000),scans.rowid LIMIT 12").all(kind,now).map(row=>parse(row.body));
  }
  reschedule(scan:Scan,kind:'economics'|'review'){
    const current=this.get(scan.id)!;
    if(kind==='review'?current.execution!=='awaiting review':current.economicsAudit?.fees!==undefined){
      this.db.prepare('DELETE FROM retries WHERE scan=? AND kind=?').run(scan.id,kind);
      return;
    }
    const attempts=Number(this.db.prepare('SELECT attempts FROM retries WHERE scan=? AND kind=?').get(scan.id,kind)?.attempts??0)+1;
    const delay=kind==='review'?30000:Math.min(300000,6000*2**Math.min(6,attempts-1));
    this.db.prepare('INSERT OR REPLACE INTO retries VALUES(?,?,?,?)').run(scan.id,kind,Date.now()+delay,attempts);
    if(attempts===12&&kind==='economics')console.warn('Settlement needs operator attention',scan.id);
  }
  reconciling() {
    return this.db.prepare(`SELECT body FROM scans WHERE
      json_type(body, '$.economicsAudit.fees') IS NULL
      ORDER BY rowid ASC`).all().map(row => parse(row.body));
  }
  awaitingReview() {
    return this.db.prepare("SELECT body FROM scans WHERE json_extract(body, '$.execution') = 'awaiting review'")
      .all().map(row => parse(row.body));
  }
  pendingExecution() {
    return this.db.prepare("SELECT body FROM scans WHERE json_extract(body, '$.execution') = 'pending'")
      .all().map(row => parse(row.body));
  }
  reserve(requestKey: string, digest: Hex, payload: Payload, incomingCandidate: string, agentId?:string, keyId?:string, policyRevision?:number, feeReserved?:string) {
    const scan: Scan = {
      id: randomBytes(24).toString('base64url'), requestKey, digest, payload, incomingCandidate, agentId, keyId, policyRevision, feeReserved,
      createdAt: new Date().toISOString(), incoming: null, outgoingCandidate: null, outgoing: null,
      auditCandidate: null, audit: null, economicsAuditCandidate:null, economicsAudit:null, result: null, providerState:'idle',
      execution:'unsubmitted', executionHash:null, executionRaw:null, reviewId:null,
    };
    const { changes } = this.db.prepare('INSERT OR IGNORE INTO scans VALUES (?, ?, ?, ?, ?)')
      .run(scan.id, requestKey, digest, incomingCandidate, JSON.stringify(scan));
    return changes === 1 ? scan : null;
  }
  // Callbacks must be synchronous. The write lock covers both checks and reservation.
  immediate<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  change(id: string, update: (scan: Scan) => Scan | null) {
    return this.immediate(() => {
      const original = this.get(id);
      const scan = original && update(original);
      if (scan && scan.execution==='executed' && original?.execution!=='executed') scan.completedAt=new Date().toISOString();
      if (scan) this.db.prepare('UPDATE scans SET body = ? WHERE id = ?').run(JSON.stringify(scan), id);
      return scan;
    });
  }
  recordIncoming(id: string, receipt: Receipt) {
    // A mirror lookup may finish before the facilitator callback.
    return this.change(id, scan => scan.incoming?.fees !== undefined ? null : {...scan, incoming:receipt});
  }
}
