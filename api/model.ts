import {selected} from './networks.js';
import { z } from 'zod';
import { encodeAbiParameters, isAddress, keccak256, toFunctionSelector } from 'viem';
import type { Address, Hex } from 'viem';

export const chainId = selected.info.id;
export const network = selected.network;
export const asset = '0.0.0';
export const relaySelector = toFunctionSelector('pay()');
export const address = z.custom<Address>(value => typeof value === 'string' && isAddress(value, { strict: false }))
  .transform(value => value.toLowerCase() as Address);
export const uint = z.string().regex(/^(0|[1-9][0-9]{0,77})$/)
  .refine(value => BigInt(value) < 2n ** 256n);
export const payloadSchema = z.strictObject({
  chainId: z.literal(chainId),
  account: address,
  target: address,
  calldata: z.custom<Hex>(value => typeof value === 'string' && /^0x(?:[0-9a-f]{2}){0,4096}$/i.test(value))
    .transform(value => value.toLowerCase() as Hex),
  value: uint,
});
export type Payload = z.infer<typeof payloadSchema>;
export type Verdict = 'cleared' | 'review' | 'blocked';
export type ExecutionStatus = 'unsubmitted' | 'pending' | 'executed' | 'awaiting review' | 'reverted' | 'cancelled';
export type Simulation = 'passed' | 'reverted' | 'unavailable' | 'skipped';
export type ParticleCheck = { label: string; status: 'passed' | 'blocked' | 'unavailable'; detail: string };
export type Receipt = { id: string; amount: string; fees?: string; payer?: string; payTo?: string };
export type Result = {
  id: string;
  digest: Hex;
  verdict: Verdict;
  reasons: string[];
  simulation: Simulation;
  particle?: { route: 'automatic' | 'review' | 'blocked'; checks: ParticleCheck[] };
  scannedAt: string;
  expiresAt: string;
  action: string;
  providerEvidence?: { sha256: string; observation: string };
  clearance?: string;
};
export function transactionDigest(payload: Payload) {
  return keccak256(encodeAbiParameters(
    [{type:'uint256'}, {type:'address'}, {type:'address'}, {type:'bytes'}, {type:'uint256'}],
    [BigInt(payload.chainId), payload.account, payload.target, payload.calldata, BigInt(payload.value)],
  ));
}
export function describe(data: Hex) {
  if (data === relaySelector) return 'Capped native ETH payout';
  if (data === '0x') return 'Native ETH transfer';
  if (data.startsWith(toFunctionSelector('approve(address,uint256)'))) return 'ERC-20 approval';
  return 'Unsupported calldata';
}
export const hashscan = 'https://hashscan.io/'+selected.fee;
export const basescan = selected.info.explorer;
export const transactionLink = (id: string) => hashscan + '/transaction/' + id.replace('@', '-').replace(/\.(\d+)$/, '-$1');
