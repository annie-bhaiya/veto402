import {setTimeout as delay} from 'node:timers/promises';

export type TreasuryId=84532|11155111|421614|11155420|8453|1|42161|10;
export type FeeNetwork='hedera:testnet'|'hedera:mainnet';
export type Payout={chainId:TreasuryId;account:string;target:string;calldata:string;value:string};
export type Policy={maximum:string;daily:string;used:string;reviewAbove:string;revision:number;automation:boolean;
  target:string|null;recipient:string|null;account:string|null;treasuryCap:string|null;treasuryReview:string};
export type Agent={chainName:string;network:FeeNetwork;policy:Policy;id:string;name:string;keyId:string;chainId:TreasuryId;account:string|null;target:string|null;
  calldata:string;broker:string|null;fee:string;acceptsPayments:boolean};
export type Preflight={route:'automatic'|'review'|'blocked';simulation:'passed'|'reverted'|'unavailable'|'skipped';
  checks:Array<{label:string;status:'passed'|'blocked'|'unavailable';detail:string}>};
export type Scan={network:FeeNetwork;digest:string;queuedAt:string|null;queueError:string|null;reviewId:string|null;id:string;agentId:string;keyId:string;payload:Payout;verdict:'cleared'|'review'|'blocked'|null;
  auditStatus:string;paymentStatus:string;execution:string;settlementStage:string;clearanceExpiresAt:string|null;
  result:{reasons:string[];simulation:string;action:string}|null;links:Record<string,string|null>};
export type Payer={account:string;privateKey:string;broker:string;maxTinybars:string};
export class VetoError extends Error{
  constructor(message:string,readonly status:number,readonly scanId?:string,readonly requestId?:string,readonly retryAfter?:string){super(message);this.name='VetoError';}
}

/** Server-side client. The base URL includes /api when using the dashboard proxy. */
export class Veto402 {
  #url:string;
  #key:string;
  #payer?:Payer;
  #chain:TreasuryId;
  #network:FeeNetwork;
  constructor(options:{baseUrl:string;apiKey:string;payer?:Payer;chainId?:TreasuryId;network?:FeeNetwork;allowMainnet?:boolean}){
    const url=new URL(options.baseUrl);
    if(url.username||url.password||url.search||url.hash||
      !(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))){
      throw Error('Use an HTTPS API URL or local development server without credentials, query or fragment.');
    }
    this.#chain=options.chainId??84532;
    this.#network=options.network??'hedera:testnet';
    if(![1,10,8453,42161,84532,11155111,421614,11155420].includes(this.#chain)||!['hedera:testnet','hedera:mainnet'].includes(this.#network))throw Error('Unsupported network');
    const live=![84532,11155111,421614,11155420].includes(this.#chain)||this.#network==='hedera:mainnet';
    if(live&&options.allowMainnet!==true)throw Error('Explicit allowMainnet is required.');
    if(!/^veto_(test|live)_[A-Za-z0-9_-]{43}$/.test(options.apiKey)||!options.apiKey.startsWith(live?'veto_live_':'veto_test_'))
      throw Error('Use an API key for the selected network environment.');
    this.#url=url.href.replace(/\/+$/,'');
    this.#key=options.apiKey;
    if(options.payer)this.#payer={...options.payer};
  }
  async #request<T>(path:string,body?:Payout|{digest:string},key?:string,transport:typeof fetch=fetch,timeout=35000,signal?:AbortSignal):Promise<T>{
    const response=await transport(this.#url+path,{
      method:body?'POST':'GET',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout),
      headers:{authorization:'Bearer '+this.#key,accept:'application/json',
        ...(body?{'content-type':'application/json'}:{}),...(key?{'idempotency-key':key}:{})},
      body:body?JSON.stringify(body):undefined,
    });
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data)throw new VetoError(data?.error??data?.status??'Unexpected veto402 response',response.status,data?.scanId,response.headers.get('x-request-id')??undefined,response.headers.get('retry-after')??undefined);
    return data as T;
  }
  async me(){
    const agent=await this.#request<Agent>('/developer/me');
    if(agent.chainId!==this.#chain||agent.network!==this.#network)throw Error('Configured networks do not match the agent deployment.');
    return agent;
  }
  async preflight(payload:Payout){if(payload.chainId!==this.#chain)throw Error('Unexpected payout chain');return this.#request<Preflight>('/developer/preflight',payload);}
  /** Pays a check fee only. Persist and reuse the same idempotency key for every retry. */
  async scan(payload:Payout,idempotencyKey:string){
    if(!/^[a-zA-Z0-9_-]{32,96}$/.test(idempotencyKey))throw Error('Use a unique 32 to 96 character idempotency key.');
    if(payload.chainId!==this.#chain)throw Error('Unexpected payout chain');
    const payer=this.#payer;
    if(!payer||!payer.privateKey||!/^0\.0\.\d+$/.test(payer.account)||!/^0\.0\.\d+$/.test(payer.broker)||
       payer.account===payer.broker||!/^\d+$/.test(payer.maxTinybars)||BigInt(payer.maxTinybars)<=0n){
      throw Error('Configure a separate Hedera payer, expected broker and positive fee limit.');
    }
    const deployment=await this.me();
    if(deployment.broker!==payer.broker)throw Error('Unexpected fee recipient.');
    const {makePayer}=await import('./payer.js');
    const payment=makePayer(payer.account,payer.privateKey,payer.broker,payer.maxTinybars,
      {network:this.#network,onePayment:true,expectedUrl:this.#url+'/scan'});
    return this.#request<Scan>('/scan',payload,idempotencyKey,payment.fetch);
  }
  /** Explicitly enqueue an audited payment or owner review. Never signs locally. */
  async requestExecution(id:string,digest:string){
    if(!/^[a-zA-Z0-9_-]{32}$/.test(id)||!/^0x[0-9a-f]{64}$/.test(digest))throw Error('Expected a scan ID and transaction digest.');
    await this.me();
    return this.#request<Scan>('/developer/executions/'+id,{digest});
  }
  getScan(id:string,timeout=35000,signal?:AbortSignal){
    if(!/^[\w-]{32}$/.test(id))throw Error('Invalid scan reference.');
    return this.#request<Scan>('/scans/'+id,undefined,undefined,fetch,timeout,signal);
  }
  async waitForVerdict(id:string,timeoutMs=60000,signal?:AbortSignal){
    const end=Date.now()+timeoutMs;
    while(Date.now()<end){
      const scan=await this.getScan(id,Math.max(1,end-Date.now()),signal);
      if(scan.verdict)return scan;
      await delay(Math.min(1500,Math.max(0,end-Date.now())),undefined,{signal});
    }
    throw new VetoError('Verdict pending. Resume polling with the scan ID.',408,id);
  }
}
