import {demoDeployment} from './demo-deployment.js';
import {selected} from './networks.js';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { address, uint } from './model.js';

export function secret(name: string) {
  const value = process.env[name];
  const file = process.env[name + '_FILE'];
  if (file && value) throw new Error('Set ' + name + ' or its _FILE setting');
  return file ? readFileSync(file, 'utf8').trim() : value || undefined;
}
export function required(name: string) {
  const value = secret(name);
  if (!value) throw new Error(name + ' is required');
  return value;
}
export const idSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
const positive = uint.refine(value => BigInt(value) > 0n && BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER));
const optional = (name: string) => process.env[name] || undefined;
export function settings() {
  const raw = z.object({
    broker: idSchema.optional(), topic: idSchema.optional(), providerUrl: z.string().url().optional(),
    providerPayTo: idSchema.optional(), providerMax: positive.optional(), fee: positive,
    treasury: address.optional(), agent: address.optional(), submitter: address.optional(),
    target: address.optional(), recipient: address.optional(),
    cap: uint.optional(), reviewAbove: uint.optional(), owner: address.optional(),
    deniedTarget: address.optional(), rpc: z.string().url().optional(),
  }).parse({
    broker: optional('BROKER_HEDERA_ACCOUNT'), topic: optional('HCS_TOPIC_ID'),
    providerUrl: optional('PROVIDER_URL'), providerPayTo: optional('PROVIDER_PAY_TO'),
    providerMax: optional('PROVIDER_MAX_TINYBARS'), fee: optional('SCAN_FEE_TINYBARS') ?? '25000000',
    treasury: optional('TREASURY_ACCOUNT'), agent: optional('TREASURY_AGENT'),
    submitter: optional('TREASURY_SUBMITTER'), recipient: optional('TREASURY_RECIPIENT'),
    target: optional('TREASURY_TARGET'), cap: optional('TREASURY_CAP_WEI'),
    reviewAbove: optional('TREASURY_REVIEW_ABOVE_WEI'),
    owner: optional('TREASURY_REVIEWER'), deniedTarget: optional('TREASURY_DENIED_TARGET'),
    rpc: selected.rpc,
  });
  if(process.env.VETO_FIXTURES==='true'){
    if(process.env.VETO_SANDBOX!=='true'||selected.profile!=='84532/testnet'||raw.broker||raw.rpc)throw Error('Fixtures require an isolated sandbox');
    Object.assign(raw,{treasury:demoDeployment.account,target:demoDeployment.target,recipient:demoDeployment.recipient,cap:'10000',reviewAbove:'5000'});
  }
  if (raw.providerUrl && new URL(raw.providerUrl).protocol !== 'https:') throw new Error('PROVIDER_URL must use HTTPS');
  if (raw.providerPayTo && raw.providerPayTo === raw.broker) throw new Error('Provider and broker must be distinct');
  if (raw.cap && raw.reviewAbove && BigInt(raw.reviewAbove) > BigInt(raw.cap)) throw new Error('Review threshold exceeds cap');
  if(selected.fee==='mainnet'&&raw.broker&&!optional('BLOCKY402_URL'))throw Error('Provide a mainnet Hedera x402 facilitator in BLOCKY402_URL');
  if(selected.fee==='mainnet'){
    for(const name of ['BLOCKY402_URL','HEDERA_MIRROR_URL']){
      const value=optional(name);
      if(value&&(!value.startsWith('https://')||new URL(value).hostname.includes('testnet')))throw Error(name+' must use a mainnet HTTPS endpoint');
    }
  }
  if(selected.live&&raw.rpc&&!raw.rpc.startsWith('https://'))throw Error('Live deployments require an HTTPS RPC');
  const operator = secret('OPERATOR_TOKEN');
  const clearanceKey = secret('CLEARANCE_KEY');
  for (const key of [operator, clearanceKey]) {
    if (key && Buffer.byteLength(key) < 32) throw new Error('Operator and clearance secrets require at least 32 bytes');
  }
  if (operator && operator === clearanceKey) throw new Error('Use distinct operator and clearance secrets');
  return {
    ...raw, operator, clearanceKey,
    facilitator: optional('BLOCKY402_URL') ?? 'https://api.testnet.blocky402.com',
    mirror: optional('HEDERA_MIRROR_URL') ?? 'https://'+selected.fee+'.mirrornode.hedera.com',
    brokerKey: secret('BROKER_HEDERA_KEY'), state: optional('STATE_PATH') ?? (selected.profile==='84532/testnet'?'data/veto.sqlite':'data/veto-'+selected.info.id+'-'+selected.fee+'.sqlite'),
    port: Number(optional('PORT') ?? 8080),
  };
}
export type Settings = ReturnType<typeof settings>;
