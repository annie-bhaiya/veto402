import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Result } from './model.js';

export function matches(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function signClearance(key: string, result: Result) {
  return createHmac('sha256', key).update(JSON.stringify([
    'veto402-clearance-v1', result.id, result.digest, result.verdict, result.expiresAt,
  ])).digest('base64url');
}
export function acceptsClearance(key: string, result: Result | null, digest: string, now = Date.now()) {
  return !!result && result.digest === digest && result.verdict === 'cleared'
    && result.simulation === 'passed' && now < Date.parse(result.expiresAt)
    && !!result.clearance && matches(result.clearance, signClearance(key, result));
}
