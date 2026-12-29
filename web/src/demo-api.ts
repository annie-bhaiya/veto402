export type DemoConfig = {
  sandbox?:boolean;workspace?:string;
  chainId:number;chainName:string;network:'hedera:testnet'|'hedera:mainnet';
  account:string|null; target:string|null; deniedTarget:string|null; selector:string;
  sampleValue:string; cap:string|null; reviewAbove:string|null; acceptsPayments:boolean;
  agent:string|null; submitter:string|null; reviewer:string|null; recipient:string|null;
  broker:string|null; provider:string|null; topic:string|null; fee:string;
  recording?:{account:string;factory:string;target:string;recipient:string;deniedTarget:string;agent:string;submitter:string;
    allowed:string;rejected:string;mint:string;guard:string;roles:string;value:string};
};
export type Payout = {chainId:number; account:string; target:string; calldata:string; value:string};
export type Particle = {
  route:'automatic'|'review'|'blocked';
  simulation:string;
  checks:{label:string;status:'passed'|'blocked'|'unavailable';detail:string}[];
};

async function json<T>(response:Response):Promise<T> {
  const value = await response.json();
  if (!response.ok) throw Error(value.error ?? 'The broker returned HTTP '+response.status+'.');
  return value;
}
function post(path:string, body:unknown, headers:Record<string,string> = {}) {
  return fetch('/api'+path,{method:'POST',headers:{'content-type':'application/json',accept:'application/json',...headers},
    body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
}
export async function quotePayout(payout:Payout, origin = location.origin, network='hedera:testnet') {
  const id = crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().replaceAll('-','');
  const response = await post('/scan',payout,{'idempotency-key':id});
  if (response.status !== 402) {
    await json(response);
    throw Error('The broker did not return an x402 quote.');
  }
  const header = response.headers.get('payment-required');
  if (!header) throw Error('The x402 payment header is missing.');
  const option = JSON.parse(atob(header)).accepts?.find((entry:{network:string;asset:string})=>
    entry.network === network && entry.asset === '0.0.0');
  if (!option || !/^\d+$/.test(option.amount) || !/^\d+\.\d+\.\d+$/.test(option.payTo)) {
    throw Error('The broker returned an unsupported quote.');
  }
  const encoded = btoa(JSON.stringify(payout)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  return {amount:option.amount as string, recipient:option.payTo as string,
    command:['npm run payer --',origin+'/api',encoded,id,option.payTo,option.amount].join(' ')};
}
export const preflight = (payout:Payout) => post('/demo/preflight',payout).then(json<Particle>);
export type PayoutProof = {kind:'allowed'|'rejected';hash:string;link:string;block:string;account:string;agent:string;
  submitter:string;target:string;requestedWei:string;receivedWei:string;recipient:string;reason:'Paid'|'TargetNotWhitelisted'};
export const verifyPayout = (kind:PayoutProof['kind'],hash:string) => post('/demo/proof',{kind,hash}).then(json<PayoutProof>);
