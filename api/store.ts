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
      CREATE TABLE IF NOT EXISTS agent_policy(agentId TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS scans (
        id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, digest TEXT NOT NULL,
        incoming_candidate TEXT UNIQUE, body TEXT NOT NULL
      );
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
  reserve(requestKey: string, digest: Hex, payload: Payload, incomingCandidate: string, agentId?:string, keyId?:string, policyRevision?:number) {
    const scan: Scan = {
      id: randomBytes(24).toString('base64url'), requestKey, digest, payload, incomingCandidate, agentId, keyId, policyRevision,
      createdAt: new Date().toISOString(), incoming: null, outgoingCandidate: null, outgoing: null,
      auditCandidate: null, audit: null, economicsAuditCandidate:null, economicsAudit:null, result: null, providerState:'idle',
      execution:'unsubmitted', executionHash:null, executionRaw:null, reviewId:null,
    };
    const { changes } = this.db.prepare('INSERT OR IGNORE INTO scans VALUES (?, ?, ?, ?, ?)')
      .run(scan.id, requestKey, digest, incomingCandidate, JSON.stringify(scan));
    return changes === 1 ? scan : null;
  }
  change(id: string, update: (scan: Scan) => Scan | null) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const original = this.get(id);
      const scan = original && update(original);
      if (scan && scan.execution==='executed' && original?.execution!=='executed') scan.completedAt=new Date().toISOString();
      if (scan) this.db.prepare('UPDATE scans SET body = ? WHERE id = ?').run(JSON.stringify(scan), id);
      this.db.exec('COMMIT');
      return scan;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
