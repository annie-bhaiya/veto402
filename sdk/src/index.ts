import {setTimeout as delay} from 'node:timers/promises';

export type Payout={chainId:84532;account:string;target:string;calldata:string;value:string};
export type Policy={maximum:string;daily:string;used:string;reviewAbove:string;revision:number;automation:boolean;
  target:string|null;recipient:string|null;account:string|null;treasuryCap:string|null;treasuryReview:string};
export type Agent={policy:Policy;id:string;name:string;keyId:string;chainId:84532;account:string|null;target:string|null;
  calldata:string;broker:string|null;fee:string;acceptsPayments:boolean};
export type Preflight={route:'automatic'|'review'|'blocked';simulation:'passed'|'reverted'|'unavailable'|'skipped';
  checks:Array<{label:string;status:'passed'|'blocked'|'unavailable';detail:string}>};
export type Scan={digest:string;queuedAt:string|null;queueError:string|null;reviewId:string|null;id:string;agentId:string;keyId:string;payload:Payout;verdict:'cleared'|'review'|'blocked'|null;
  auditStatus:string;paymentStatus:string;execution:string;clearanceExpiresAt:string|null;
  result:{reasons:string[];simulation:string;action:string}|null;links:Record<string,string|null>};
export type Payer={account:string;privateKey:string;broker:string;maxTinybars:string};
export class VetoError extends Error{
  constructor(message:string,readonly status:number,readonly scanId?:string){super(message);this.name='VetoError';}
}

/** Server-side client. The base URL includes /api when using the dashboard proxy. */
export class Veto402 {
  #url:string;
  #key:string;
  #payer?:Payer;
  constructor(options:{baseUrl:string;apiKey:string;payer?:Payer}){
    const url=new URL(options.baseUrl);
    if(url.username||url.password||url.search||url.hash||
      !(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))){
      throw Error('Use an HTTPS API URL or local development server without credentials, query or fragment.');
    }
    if(!/^veto_test_[A-Za-z0-9_-]{43}$/.test(options.apiKey))throw Error('A veto402 test API key is required.');
    this.#url=url.href.replace(/\/+$/,'');
    this.#key=options.apiKey;
    if(options.payer)this.#payer={...options.payer};
  }
  async #request<T>(path:string,body?:Payout|{digest:string},key?:string,transport:typeof fetch=fetch,timeout=35000):Promise<T>{
    const response=await transport(this.#url+path,{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(timeout),
      headers:{authorization:'Bearer '+this.#key,accept:'application/json',
        ...(body?{'content-type':'application/json'}:{}),...(key?{'idempotency-key':key}:{})},
      body:body?JSON.stringify(body):undefined,
    });
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data)throw new VetoError(data?.error??data?.status??'Unexpected veto402 response',response.status,data?.scanId);
    return data as T;
  }
  me(){return this.#request<Agent>('/developer/me');}
  preflight(payload:Payout){return this.#request<Preflight>('/developer/preflight',payload);}
  /** Pays a check fee only. Persist and reuse the same idempotency key for every retry. */
  async scan(payload:Payout,idempotencyKey:string){
    if(!/^[a-zA-Z0-9_-]{32,96}$/.test(idempotencyKey))throw Error('Use a unique 32 to 96 character idempotency key.');
    const payer=this.#payer;
    if(!payer||!payer.privateKey||!/^0\.0\.\d+$/.test(payer.account)||!/^0\.0\.\d+$/.test(payer.broker)||
       payer.account===payer.broker||!/^\d+$/.test(payer.maxTinybars)||BigInt(payer.maxTinybars)<=0n){
      throw Error('Configure a separate Hedera Testnet payer, expected broker and positive fee limit.');
    }
    const {makePayer}=await import('./payer.js');
    const payment=makePayer(payer.account,payer.privateKey,payer.broker,payer.maxTinybars,
      {onePayment:true,expectedUrl:this.#url+'/scan'});
    return this.#request<Scan>('/scan',payload,idempotencyKey,payment.fetch);
  }
  /** Explicitly enqueue an audited payment or owner review. Never signs locally. */
  requestExecution(id:string,digest:string){
    if(!/^[a-zA-Z0-9_-]{32}$/.test(id)||!/^0x[0-9a-f]{64}$/.test(digest))throw Error('Expected a scan ID and transaction digest.');
    return this.#request<Scan>('/developer/executions/'+id,{digest});
  }
  getScan(id:string,timeout=35000){
    if(!/^[\w-]{32}$/.test(id))throw Error('Invalid scan reference.');
    return this.#request<Scan>('/scans/'+id,undefined,undefined,fetch,timeout);
  }
  async waitForVerdict(id:string,timeoutMs=60000){
    const end=Date.now()+timeoutMs;
    while(Date.now()<end){
      const scan=await this.getScan(id,Math.max(1,end-Date.now()));
      if(scan.verdict)return scan;
      await delay(Math.min(1500,Math.max(0,end-Date.now())));
    }
    throw new VetoError('Verdict pending. Resume polling with the scan ID.',408,id);
  }
}
