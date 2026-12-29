import {Landing,Docs,PublicHeader} from './public';
import {Dashboard,type Page} from './dashboard';
import '@fontsource/space-grotesk/latin-700.css';
import {Agents} from './agents';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-600.css';
import '@fontsource/instrument-sans/latin-700.css';
import './style.css';
import { DemoPage, demoScenario, liveScenarioValue } from './demo';
import { preflight,type Particle,quotePayout, type DemoConfig as Config } from './demo-api';

type Payload = {chainId:number; account:string; target:string; calldata:string; value:string};
type Receipt = {id:string; amount:string};
type RecordData = {
  executionGasWei?:string;reviewGasWei?:string;settlementStage?:string;assignee?:string;due?:number;reviewReleaseAt?:string;
  id:string; agentId?:string; queuedAt?:string; queueError?:string; payload:Payload; digest:string; verdict:string|null; execution:string; createdAt:string;
  paymentStatus:string; providerStatus:string; auditStatus:string; reviewId:string|null;
  incoming:Receipt|null; outgoing:Receipt|null; knownFees:string; margin:string|null;
  clearanceExpiresAt:string|null;
  result:null|{reasons:string[]; simulation:string; action:string; providerEvidence?:{observation:string}};
  links:Record<string,string|null>;
};
type Review = {id:string; target:string; value:string; selector:string; releaseAt:string; pending:boolean};
type Policy = {address:string; owner:string; agent:string; role:string; agentAuthorized:boolean; cap:string;
  target:string; recipient:string; allowedTargets:string[]; timeLockSeconds:string; pending:Review[]; canApprove:boolean; canReject:boolean};
import {encodeFunctionData,parseAbi} from 'viem';
import {submit} from './transaction';
import {useWallet, WalletPage, type Wallet} from './wallet';

function Icon({kind, size=18}: {kind:string; size?:number}) {
  const paths:Record<string,ReactNode> = {
    agents:<><rect x="4" y="6" width="16" height="14" rx="3"/><path d="M12 3v3M9 11v2m6-2v2M9 16h6"/></>,
    policies:<><path d="M3 7h8m4 0h6M3 17h3m4 0h11"/><circle cx="13" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></>,
    developers:<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>,
    wallet:<><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M4 6l13-3v3m4 5h-6v4h6"/></>,
    brand:<><path d="M3 5h5l4 11 4-11h5"/><path d="M7 19h10M12 3v4"/></>,
    scan:<><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m13-5v4a1 1 0 0 1-1 1h-4M6 12h12"/><circle cx="12" cy="12" r="3"/></>,
    activity:<path d="M2 12h5l3-7 4 14 3-7h5"/>,
    treasury:<><path d="m3 9 9-6 9 6H3Zm1 11h16M7 10v7m5-7v7m5-7v7"/></>,
    demo:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 8 6 4-6 4Z"/></>,
    arrow:<path d="M5 12h14m-6-6 6 6-6 6"/>,
    chevron:<path d="m6 9 6 6 6-6"/>,
    link:<path d="M7 17 17 7M8 7h9v9"/>,
    copy:<><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></>,
    shield:<><path d="M12 22c4-2 8-5 8-10V5l-8-3-8 3v7c0 5 4 8 8 10Z"/><path d="m9 12 2 2 4-4"/></>,
    terminal:<><path d="m5 8 4 4-4 4m7 0h6"/><rect x="2" y="3" width="20" height="18" rx="3"/></>,
    lock:<><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/></>,
    clock:<><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg>;
}
const number = (value:string, digits=8) => {
  const integer = BigInt(value);
  const zero = 10n ** BigInt(digits);
  const positive = integer < 0n ? -integer : integer;
  const decimal = (positive % zero).toString().padStart(digits, '0').replace(/0+$/, '');
  return (integer < 0n ? '−' : '') + (positive / zero).toString() + (decimal ? '.' + decimal : '');
};
const showDate = (value:string) => new Date(value).toLocaleString();
const showWei = (value:string) => new Intl.NumberFormat().format(BigInt(value))+' wei';
const showWait = (value:string) => {
  const seconds=BigInt(value);
  if (seconds && seconds%3600n===0n) return `${seconds/3600n} ${seconds===3600n?'hour':'hours'}`;
  if (seconds && seconds%60n===0n) return `${seconds/60n} ${seconds===60n?'minute':'minutes'}`;
  return `${seconds} ${seconds===1n?'second':'seconds'}`;
};
const describe = (data:string, selector?:string) =>
  selector && data.toLowerCase() === selector ? 'Send ETH within the payment limit' :
    data.toLowerCase().startsWith('0x095ea7b3') ? 'Give another account permission to spend tokens' : data === '0x' ? 'Send ETH directly' : 'Unrecognized payment instruction';
class RequestError extends Error {
  constructor(message:string,readonly status:number) {super(message);}
}
const responseJson = async <T,>(response:Response):Promise<T> => {
  const body = await response.json().catch(()=>null);
  if (!response.ok || !body) throw new RequestError(body?.error ?? 'The service did not respond as expected. Try again.',response.status);
  return body;
};
const get = <T,>(path:string, token?:string, signal?:AbortSignal) => fetch('/api' + path, {
  headers:token ? {Authorization:'Bearer ' + token} : undefined,
  signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
}).then(responseJson<T>);
const scanReference = /^[a-zA-Z0-9_-]{32}$/;
type PaymentField = keyof Omit<Payload,'chainId'>;
const validAmount = (value:string) => /^(0|[1-9][0-9]{0,77})$/.test(value) && BigInt(value)<2n**256n;
function referenceFromInput(input:string) {
  const value=input.trim();
  if (scanReference.test(value)) return value;
  try {
    const url=new URL(value,location.origin);
    if (!['https:','http:'].includes(url.protocol)) return null;
    return url.pathname.match(/^\/(?:dashboard\/)?scan\/([a-zA-Z0-9_-]{32})\/?$/)?.[1]??null;
  } catch {return null;}
}
const labels:Record<string,string> = {
  broker:'veto402 receiving account', incoming:'Check fee receipt', outgoing:'Data purchase receipt', audit:'Public audit entry',
  auditTransaction:'Audit submission receipt', economics:'Fee and cost record', execution:'Payout transaction receipt', review:'Owner decision receipt',
};
const states:Record<string,string> = {
  cleared:'Passed the checks', review:'Owner approval needed', blocked:'Blocked by the checks',
  pending:'In progress', unsubmitted:'Payment not sent', executed:'Supplier paid',
  reverted:'Payment failed', cancelled:'Request cancelled', 'awaiting review':'Waiting for the owner',
  'configured fee':'Estimated check fee', 'payment required':'Ready for payment',
};
function Link({href, children}: {href:string;children:ReactNode}) {
  return <a className="external" href={href} target="_blank" rel="noreferrer">{children}<Icon kind="link" size={15}/></a>;
}
function Pill({children}: {children:string}) {
  return <span className={'status ' + children.replaceAll(' ','-')}><i/>{states[children]??children}</span>;
}
function Notice({children, error=false}: {children:ReactNode;error?:boolean}) {
  return <p className={error ? 'notice error' : 'notice'} role={error ? 'alert' : 'status'}>{children}</p>;
}
function FieldError({id,message}: {id:string;message?:string}) {
  return message?<small id={id} className="form-error" role="alert">{message}</small>:null;
}
function PageTitle({title,description,children}: {title:string;description:string;children?:ReactNode}) {
  return <header className="page-title"><div><h1>{title}</h1><p>{description}</p></div>{children}</header>;
}
function NextSteps({items}:{items:[string,string][]}){
  return <ol className="next-steps">{items.map(([title,detail],index)=><li key={title}><span>{index+1}</span>
    <div><strong>{title}</strong><p>{detail}</p></div></li>)}</ol>;
}
function RecordDetails({scan}: {scan:RecordData}) {
  const expired = (scan.verdict === 'cleared'||scan.verdict==='review') && !!scan.clearanceExpiresAt
    && Date.parse(scan.clearanceExpiresAt) <= Date.now() && scan.execution === 'unsubmitted';
  return <div className="details">
    <div className="result-badges"><div><small>Payment check</small><Pill>{scan.verdict ?? 'pending'}</Pill></div>
      <div><small>Supplier payment</small><Pill>{scan.settlementStage??scan.execution}</Pill></div></div>
    {!expired&&scan.execution==='unsubmitted'&&!scan.queuedAt&&scan.verdict&&scan.verdict!=='blocked'&&<Notice>
      {scan.auditStatus!=='published'?'Wait for the audit record before requesting submission.':
        scan.verdict==='review'?'Request an owner review to put this payment in the Treasury queue.':'The payment passed. Request execution to send it.'}
      {' '}<a href="/docs#submit">How to submit</a></Notice>}
    {scan.execution==='pending'&&<Notice>{scan.settlementStage==='included'?'Included in a block. Waiting for finality.':['unresolved','possible replacement','possibly dropped'].includes(scan.settlementStage??'')?'Settlement needs operator review. Do not send another payment.':'Waiting for a network receipt. Check the original transaction before retrying.'}</Notice>}
    {!expired&&scan.queuedAt&&scan.execution==='unsubmitted'&&<Notice error={!!scan.queueError}>{scan.queueError??'Queued for the treasury worker.'}</Notice>}
    {expired && <Notice error>The check expired before the payment was sent. Run a new check to continue.</Notice>}
    {scan.verdict==='blocked' && <Notice>{scan.result?.reasons[0]??'The payment did not pass the checks.'}</Notice>}
    {scan.execution === 'awaiting review' && <p>The owner can review this payment in <a href="/dashboard/treasury">Treasury</a>.</p>}
    <NextSteps items={[
      ['Check fee',scan.incoming ? `${number(scan.incoming.amount)} HBAR received on Hedera.` : 'Waiting for Hedera to confirm the check fee.'],
      ['Data purchase',scan.outgoing ? `veto402 paid ${number(scan.outgoing.amount)} HBAR for market data.` : scan.providerStatus==='unavailable' ? 'The data purchase could not be confirmed.' : 'Waiting for the data purchase to be confirmed.'],
      ['Public record',scan.auditStatus==='published' ? 'The check was recorded on Hedera.' : 'The audit record has not been published yet.'],
    ]}/>
    <details className="technical"><summary>Costs, check details and receipts</summary>
      <dl className="facts">
        <div><dt>Test run of the payment</dt><dd>{scan.result?.simulation ?? 'Waiting for the check fee'}</dd></div>
        <div><dt>Network fees confirmed so far</dt><dd>{number(scan.knownFees)} HBAR</dd></div>
        <div><dt>veto402 keeps after costs</dt><dd>{scan.margin === null ? 'Waiting for final fees' : number(scan.margin) + ' HBAR'}</dd></div>
        {scan.executionGasWei&&<div><dt>Execution gas</dt><dd>{number(scan.executionGasWei,18)} ETH</dd></div>}
        {scan.reviewGasWei&&<div><dt>Review gas</dt><dd>{number(scan.reviewGasWei,18)} ETH</dd></div>}
        {scan.clearanceExpiresAt && <div><dt>Check valid until</dt><dd>{showDate(scan.clearanceExpiresAt)}</dd></div>}
        {scan.reviewId && <div><dt>Owner review request</dt><dd>{scan.reviewId}</dd></div>}
      </dl>
      {scan.result && <ul className="reasons">{scan.result.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {scan.result?.providerEvidence && <p>{scan.result.providerEvidence.observation}</p>}
      <p className="digest"><small>Transaction fingerprint</small><code>{scan.digest}</code></p>
      <div className="links">{Object.entries(scan.links).map(([label,url]) => url && <Link key={label} href={url}>{labels[label]??label}</Link>)}</div>
    </details>
  </div>;
}
function ScanPage({config, reference,token}: {token?:string;config:Config|null;reference?:string}) {
  const [payload,setPayload] = useState<Payload>({chainId:84532,account:'',target:'',calldata:'0x',value:'1'});
  const [responseQuote,setQuote] = useState<{amount:string;command:string;payload:string}|null>(null);
  const [agentId,setAgentId]=useState(new URLSearchParams(location.search).get('agent')??'');
  const [agents,setAgents]=useState<{id:string;name:string;active:boolean}[]>([]);
  const [agentError,setAgentError]=useState('');
  const [preview,setPreview]=useState<{result:Particle;input:string}|null>(null);
  const [simulating,setSimulating]=useState(false);
  const resultPanel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(reference||!token)return;
    const controller=new AbortController();
    get<{agents:typeof agents}>('/operator/agents',token,controller.signal).then(data=>setAgents(data.agents))
      .catch(()=>{if(!controller.signal.aborted)setAgentError('Could not load agents. Refresh to select one.');});
    return ()=>controller.abort();
  },[token,reference]);
  const encodedPayload = JSON.stringify(payload);
  const agent=agents.find(a=>a.id===agentId);
  const simulation=preview?.input===agentId+encodedPayload?preview.result:null;
  useEffect(()=>{if(simulation)resultPanel.current?.focus();},[simulation]);
  const quote = responseQuote?.payload === encodedPayload ? responseQuote : null;
  const feeLabel=config?.network==='hedera:mainnet'?'Hedera Mainnet':'Hedera Testnet';
  const fee = quote?.amount ?? config?.fee;
  const supplier = payload.target.toLowerCase()===config?.target && payload.calldata.toLowerCase()===config.selector
    ? config.recipient : null;
  const [scan,setScan] = useState<RecordData|null>(null);
  const [error,setError] = useState('');
  const [fieldErrors,setFieldErrors] = useState<Partial<Record<PaymentField,string>>>({});
  const [busy,setBusy] = useState(false);
  const [copied,setCopied] = useState(false);
  const [copyError,setCopyError] = useState('');
  const quotePanel = useRef<HTMLElement>(null);
  const [lookup,setLookup] = useState('');
  const [lookupError,setLookupError] = useState('');
  const [trackingRetry,setTrackingRetry] = useState(0);
  const scenario = demoScenario(new URLSearchParams(location.search).get('scenario'));
  useEffect(() => {
    if (config) setPayload({chainId:config.chainId,account:config.account ?? '',
      target:(scenario === 'substituted' ? config.deniedTarget : config.target) ?? '',
      calldata:config.selector,value:scenario ? liveScenarioValue(scenario,config) ?? config.sampleValue : config.sampleValue});
  },[config,scenario]);
  useEffect(() => {
    if (!reference) return;
    if (!scanReference.test(reference)) {setLookupError('This check link has an invalid reference.');return;}
    const controller=new AbortController();
    let timer:number|undefined;
    const refresh=async()=>{
      try {
        const data=await get<RecordData>('/scans/'+reference,token,controller.signal);
        if (controller.signal.aborted) return;
        setScan(data);setLookupError('');
      } catch (problem) {
        if (controller.signal.aborted) return;
        if (problem instanceof RequestError && problem.status===404) {
          setLookupError('No check matched this reference. Check the link or copy the reference again.');return;
        }
        setLookupError('Could not refresh the check. You can retry now.');
      }
      timer=window.setTimeout(refresh,6500);
    };
    void refresh();
    return () => {controller.abort();clearTimeout(timer);};
  },[reference,trackingRetry,token]);
  useEffect(()=>{
    if (quote) quotePanel.current?.focus();
  },[quote]);
  function update(field:PaymentField,value:string) {
    setPayload(original => ({...original,[field]:value})); setPreview(null); setQuote(null); setCopied(false); setError('');
    setFieldErrors(current=>({...current,[field]:undefined}));
  }
  function sample(denied:boolean) {
    if (!config) return;
    setPayload({chainId:config.chainId,account:config.account ?? '',target:(denied ? config.deniedTarget : config.target) ?? '',
      calldata:config.selector,value:config.sampleValue});
    setPreview(null);setQuote(null);setCopied(false);setError('');setFieldErrors({});
  }
  async function requestQuote(event:FormEvent) {
    event.preventDefault();
    const fields:Partial<Record<PaymentField,string>>={};
    for (const field of ['account','target'] as const) {
      if (!/^0x[0-9a-f]{40}$/i.test(payload[field])) fields[field]='Enter 0x followed by 40 hexadecimal characters.';
    }
    if (!validAmount(payload.value)||payload.value==='0') fields.value='Enter a positive whole number of wei, such as 1.';
    if (!/^0x(?:[0-9a-f]{2}){0,4096}$/i.test(payload.calldata)) fields.calldata='Enter an even number of hexadecimal digits after 0x.';
    setFieldErrors(fields);
    const first=Object.keys(fields)[0];
    if (first) {
      const field=document.getElementById('payment-'+first);
      const section=field?.closest('details');
      if(section) section.open=true;
      field?.focus();return;
    }
    const isQuote=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='quote';
    if(!isQuote&&payload.account.toLowerCase()!==config?.account){
      setFieldErrors({account:'Choose the configured team account. Use the approved address example to restore it.'});return;
    }
    setSimulating(!isQuote);setBusy(true);setError('');setQuote(null);setCopied(false);setCopyError('');
    try {
      if(isQuote){
        if(!agentId&&config?.broker)setQuote({...await quotePayout(payload,location.origin,config.network),payload:encodedPayload});
      }else{
        setPreview(null);
        const result=agentId?await fetch('/api/operator/agents/'+agentId+'/preflight',{
          method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
          body:encodedPayload,signal:AbortSignal.timeout(20000)
        }).then(responseJson<Particle>):await preflight(payload);
        setPreview({result,input:agentId+encodedPayload});
      }
    } catch (problem) {setError((problem as Error).message);}
    finally {setBusy(false);}
  }
  function validation(field:PaymentField,description?:string) {
    const errorId=fieldErrors[field]?'payment-'+field+'-error':undefined;
    return {id:'payment-'+field,'aria-invalid':!!errorId,'aria-describedby':[description,errorId].filter(Boolean).join(' ')||undefined};
  }
  function openCheck(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id=referenceFromInput(lookup);
    if (!id) {setLookupError('Paste a 32-character check reference or a link to a check.');document.getElementById('scan-reference')?.focus();return;}
    location.assign('/dashboard/scan/'+id);
  }
  const command = quote?.command;
  if (reference) return <>
    <PageTitle title="Payment check result" description="See what the check found and whether the supplier’s payment was sent."><a className="quiet" href="/dashboard/scan">Check another payment</a></PageTitle>
    <section className="panel record"><h2>Payment progress</h2>
      {scan&&<RecordDetails scan={scan}/>}
      {lookupError ? <><Notice error>{lookupError}</Notice>{scanReference.test(reference)&&<button className="quiet retry-check" onClick={()=>{setLookupError('');setTrackingRetry(value=>value+1);}}>Try again</button>}</> :
        !scan&&<Notice>Looking up the payment check…</Notice>}
      <p className="digest"><small>Check reference</small><code>{reference}</code></p></section>
  </>;
  return <>
    <PageTitle title="Check a payment" description="Simulate a payment for free. No wallet, API key or test funds are needed.">
      <a className="quiet" href={scenario?'/demo?scenario='+scenario:'/demo'}><Icon kind="demo"/> Try the walkthrough</a>
    </PageTitle>
    <div className="scan-grid">
      <section className="panel payment-panel"><div className="panel-head"><div><h2>Proposed payment</h2><p>Start with the configured supplier. Change the amount or try an unfamiliar address to see what the rules allow.</p></div><span className="chain-chip"><i/> {config?.chainName}</span></div>
        {fee&&config?.acceptsPayments&&<p className="inline-fee">{quote?'Quoted fee for a paid check':'Free simulation · optional paid check'} <strong>{number(fee)} HBAR</strong></p>}
        <form className="scan-form" noValidate onSubmit={requestQuote}>
          <label className="agent-select">Rules to check
            <select value={agentId} disabled={busy} onChange={e=>{setAgentId(e.target.value);setPreview(null);setQuote(null);setError('');}}>
              <option value="">Treasury rules only</option>
              {agentId&&!agent&&<option value={agentId}>Agent unavailable</option>}
              {agents.map(a=><option value={a.id} key={a.id}>{a.name}{a.active?'':' (paused)'}</option>)}
            </select>
            <small>{agentError||(agentId?'Checks the agent’s saved limits and treasury rules.':'Select an agent to include its spending limits.')}</small>
          </label>
          {agentId&&!agent?.active&&<Notice>Choose an active agent or <a href="/dashboard/agents">manage agents</a>.</Notice>}
          <div className="samples" aria-label="Payment examples"><button type="button" className="quiet" onClick={()=>sample(false)} disabled={!config?.target}>Approved address example</button>
            {config?.deniedTarget&&<button type="button" className="quiet" onClick={()=>sample(true)}>Unfamiliar address example</button>}</div>
          <div className="payment-route">
            <div className="form-field"><label htmlFor="payment-account"><span>From <small>Treasury address from your team settings</small></span></label>
              <textarea {...validation('account')} autoComplete="off" spellCheck={false} required rows={1} placeholder="0x…" value={payload.account} onChange={event=>update('account',event.target.value.trim())}/>
              <FieldError id="payment-account-error" message={fieldErrors.account}/></div>
            <span className="route-arrow"><Icon kind="arrow" size={17}/></span>
            <div className="form-field"><label htmlFor="payment-target"><span>To <small>{supplier?'Payment contract that forwards the money':'Requested destination address'}</small></span></label>
              <textarea {...validation('target')} autoComplete="off" spellCheck={false} required rows={1} placeholder="0x…" value={payload.target} onChange={event=>update('target',event.target.value.trim())}/>
              <FieldError id="payment-target-error" message={fieldErrors.target}/></div>
            {supplier&&<div className="route-recipient"><small>Supplier receiving account</small><code>{supplier}</code></div>}
          </div>
          <div className="form-field"><label htmlFor="payment-value">Payment amount in wei</label>
            <small id="payment-value-help">Wei is the smallest unit of ETH. Try 1 for a minimal payment.</small>
            <input {...validation('value','payment-value-help')} inputMode="numeric" autoComplete="off" required value={payload.value} onChange={event=>update('value',event.target.value)}/>
            {validAmount(payload.value)&&<small>Equivalent to {number(payload.value,18)} ETH</small>}
            <FieldError id="payment-value-error" message={fieldErrors.value}/></div>
          <details className="technical"><summary>Technical payment settings</summary>
            <div className="form-field"><label htmlFor="payment-calldata">Payment instruction (calldata)</label><input {...validation('calldata')} autoComplete="off" required maxLength={8194} value={payload.calldata} onChange={event=>update('calldata',event.target.value)}/>
              <FieldError id="payment-calldata-error" message={fieldErrors.calldata}/></div>
            <dl className="facts"><div><dt>Instruction means</dt><dd>{describe(payload.calldata,config?.selector)}</dd></div>
              <div><dt>Authorized payment agent</dt><dd><code>{config?.agent ?? 'Payment agent unavailable'}</code></dd></div></dl>
          </details>
          {config&&!config.account&&<Notice>Ask your administrator to configure TREASURY_ACCOUNT. For now, <a href="/demo">try the example treasury</a>.</Notice>}
          <div className="actions">
            <button className="primary" type="submit" disabled={busy||!config?.account||!!agentId&&!agent?.active}>{busy&&simulating?'Simulating…':'Simulate for free'}<Icon kind="arrow"/></button>
            {!agentId&&config?.broker&&<button className="quiet" type="submit" value="quote" disabled={busy}>{busy&&!simulating?'Getting the fee…':'Get a fee quote'}</button>}
          </div>
          {simulation&&<div className="simulation" role="status" tabIndex={-1} ref={resultPanel}>
            <h3>{simulation.simulation==='unavailable'?'Simulation unavailable':simulation.route==='blocked'?'Payment would be blocked':simulation.route==='review'?'Owner review required':'Simulation passed'}</h3>
            <p>{simulation.simulation==='unavailable'?'Check the treasury settings and network connection with your administrator, then retry.':
              simulation.route==='blocked'?'Correct the issue below and simulate again.':
              'No funds moved. A paid check is required before '+(simulation.route==='review'?'requesting owner review.':'requesting execution.')}</p>
            {simulation.checks.filter(c=>c.status!=='passed').map(c=><p key={c.label}>{c.detail}</p>)}
            <details><summary>View all checks</summary>{simulation.checks.map(c=><p key={c.label}><strong>{c.label}</strong> · {c.detail}</p>)}</details>
            {agent&&<a href={'/dashboard/policies?agent='+agent.id}>Review agent limits</a>}
          </div>}
          {error && <Notice error>{error}</Notice>}
        </form>
      </section>
      <aside className="side-flow">
        <section className="panel quote" ref={quotePanel} tabIndex={-1} aria-labelledby="scan-payment-title"><div className="panel-head"><div><h2 id="scan-payment-title">Optional paid check</h2><p>Simulations are free. A recorded check costs</p></div><Icon kind="shield" size={25}/></div>
          <p className="amount">{fee ? number(fee) : '—'} <span>HBAR</span></p>
          <Pill>{quote && config?.acceptsPayments ? 'payment required' : quote?'Quote only':'configured fee'}</Pill>
          <div className="sr-only" role="status">{copied ? 'Payment command copied.' : quote ? 'Fee quote ready.' : ''}</div>
          {config && !config.acceptsPayments && <Notice>Paid checks are disabled here. The fee shown is an estimate. <a href="/docs#paid">Paid check setup</a></Notice>}
          {quote && command && config?.acceptsPayments && <div className="quote-command">
            <p>Set VETO_CHAIN_ID={config?.chainId} and VETO_HEDERA_NETWORK={config?.network.split(":")[1]} in your shell. For mainnet, explicitly set VETO_ALLOW_MAINNET=true. Run this command with your {feeLabel} account. It pays the fee and returns a reference for tracking the check.</p><code>{command}</code>
            <button className="quiet" type="button" onClick={async()=>{setCopyError('');try{await navigator.clipboard.writeText(command);setCopied(true);}catch{setCopyError('Select and copy the command directly from this panel.');}}}><Icon kind="copy"/>{copied ? 'Copied' : 'Copy payment command'}</button>
            {copyError && <Notice error>{copyError}</Notice>}
          </div>}
          {!quote&&<p className="quote-explainer">The fee goes to veto402 on {feeLabel}. It does not pay the supplier. {agentId&&<>To buy a check for this agent, use its key with the <a href="/docs#paid">SDK or MCP</a>.</>}</p>}
        </section>
        <section className="panel track"><h2>Track a check</h2><p>Paste the 32-character ID returned by the SDK or payer command, or copy the link from Activity. Free simulations have no ID.</p>
          <form noValidate onSubmit={openCheck}>
            <label htmlFor="scan-reference">Check reference or link</label>
            <input id="scan-reference" autoComplete="off" spellCheck={false} required aria-invalid={!!lookupError}
              aria-describedby={lookupError?'scan-reference-error':undefined} value={lookup} onChange={event=>{setLookup(event.target.value);setLookupError('');}}/>
            <button className="quiet">Find check <Icon kind="arrow" size={16}/></button>
            {lookupError&&<p id="scan-reference-error" className="form-error" role="alert">{lookupError}</p>}
          </form>
        </section>
      </aside>
    </div>
  </>;
}
function OperatorPage({view,selector,wallet,token,logout,feeNetwork}: {feeNetwork:string;token:string;logout:()=>void;wallet:Wallet;view:'activity'|'treasury'|'agents'|'developers'|'policies';selector?:string}) {
  const registry=view==='policies'||view==='agents'||view==='developers';
  const [filters,filter]=useState('');
  const [cursor,setCursor]=useState<number[]>([]);
  const [after,more]=useState<number|null>(null);
  const [activity,setActivity] = useState<RecordData[]>([]);
  const [policy,setPolicy] = useState<Policy|null>(null);
  const [loaded,setLoaded] = useState(false);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const {address:walletAddress,provider:ethereum}=wallet;
  const [tx,setTx] = useState('');
  const [walletError,setWalletError] = useState('');
  const [signing,setSigning] = useState(false);
  const [now,setNow] = useState(Date.now);
  const requestRef = useRef<AbortController|null>(null);
  const {name:chainName,explorer,hex}=wallet.network;
  const ownerConnected=!!policy && walletAddress===policy.owner.toLowerCase() && wallet.ready;
  const refresh = useCallback(async () => {
    if (!token||registry) return;
    requestRef.current?.abort();
    const request=new AbortController();
    requestRef.current=request;
    setLoading(true);setError('');
    try {
      if (view === 'activity') {
        const page=await get<{items:RecordData[];next:number|null}>('/operator/history?'+filters+'&before='+(cursor.at(-1)??''),token,request.signal);
        if (!request.signal.aborted){setActivity(page.items);more(page.next);}
      } else {
        const data=await get<{policy:Policy|null}>('/operator/treasury',token,request.signal);
        if (!request.signal.aborted) setPolicy(data.policy);
      }
      if (!request.signal.aborted) setLoaded(true);
    } catch (problem) {
      if (request.signal.aborted) return;
      if (problem instanceof RequestError && problem.status===401) {
        void logout();
      } else setError(problem instanceof RequestError ? problem.message : 'Could not connect. Use Refresh to try again.');
    } finally {if (!request.signal.aborted) setLoading(false);}
  },[token,view,filters,cursor]);
  useEffect(()=>{void refresh();return()=>requestRef.current?.abort();},[refresh]);
  useEffect(()=>{
    if (!policy?.pending.length) return;
    setNow(Date.now());
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[policy]);
  async function review(id:string,approve:boolean) {
    if (!ethereum || !policy || !ownerConnected || wallet.sandbox) return;
    if(!wallet.network.testnet&&!window.confirm((approve?'Approve payment '+id+' and release real ETH':'Reject payment '+id)+' on '+chainName+' mainnet? You will pay gas.'))return;
    setWalletError('');setSigning(true);
    try {
      await responseJson(await fetch('/api/operator/review-intent',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({reviewId:id,approve}),signal:AbortSignal.timeout(10000)}));
      const abi = parseAbi(['function approveTimeLockExecution(uint256) returns (uint256)','function cancelTimeLockExecution(uint256) returns (uint256)']);
      const data = encodeFunctionData({abi,functionName:approve?'approveTimeLockExecution':'cancelTimeLockExecution',args:[BigInt(id)]});
      const hash=await submit(ethereum,walletAddress,policy.address,{data},hex);
      setTx(hash);
    } catch(problem) {setWalletError((problem as Error).message);}
    finally{setSigning(false);}
  }
  if(registry)return <Agents chainId={wallet.network.id} feeNetwork={feeNetwork} live={!wallet.network.testnet||feeNetwork==="hedera:mainnet"} policies={view==='policies'} developers={view==='developers'} token={token} lock={logout}/>;
  return <>
    <PageTitle title={view==='activity'?'Payment activity':'Treasury'} description={view==='activity'?
      'Follow paid checks from the customer’s fee to the supplier’s payment.' : 'See the rules on the team’s payment account and review payments waiting for the owner.'}>
      {token && <div className="actions"><button className="quiet" onClick={refresh} disabled={loading}>Refresh</button>
      </div>}</PageTitle>
    {token && error && <Notice error>{error}</Notice>}
    {token && loading && <Notice>{view==='activity'?'Looking up payment checks…':'Reading the payment rules on '+chainName+'…'}</Notice>}
    {token && loaded && view === 'activity' && <section className="panel timeline" aria-busy={loading}>
      <div className="panel-head"><div><h2>Recent checks</h2><p>Open a check to see the decision, next action and receipts. The last status tracks the supplier payment.</p><p>{activity.length} {activity.length === 1 ? 'check' : 'checks'}</p></div><Icon kind="activity" size={24}/></div>
      <form className="history-filters" onSubmit={e=>{
        e.preventDefault();
        filter(new URLSearchParams(Array.from(new FormData(e.currentTarget),([k,v])=>[k,String(v)])).toString());
        setCursor([]);
      }}>
        <label>Reference or recipient<input name="q" type="search"/></label><label>Agent ID<input name="agent"/></label>
        <label>Status<select name="status"><option value="">All payments</option>{['unsubmitted','pending','awaiting review','executed','cancelled','reverted'].map(s=><option key={s}>{s}</option>)}</select></label>
        <label>From (UTC)<input type="date" name="from"/></label><label>Through (UTC)<input type="date" name="to"/></label>
        <button className="primary" disabled={loading}>Apply filters</button>
      </form>
      <div className="actions">
        <button className="quiet" disabled={loading||!cursor.length} onClick={()=>setCursor(cursor.slice(0,-1))}>Newer</button>
        <button className="quiet" disabled={loading||!after} onClick={()=>after&&setCursor([...cursor,after])}>Older</button>
        <button className="quiet" disabled={!activity.length||loading} onClick={()=>{
          const a=document.createElement('a');
          a.href=URL.createObjectURL(new Blob([JSON.stringify(activity,null,2)],{type:'application/json'}));
          a.download='payment-history.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
        }}>Export this page</button>
      </div>
      {activity.length === 0 && filters?<p>No checks match these filters.</p>:activity.length === 0 ? <div className="empty"><h3>No paid checks yet</h3><p>When a customer pays for a check, it appears here while Hedera confirms the fee.</p><a href="/dashboard/scan">Check a payment <Icon kind="arrow" size={16}/></a></div> :
        activity.map(scan=><details key={scan.id}>
          <summary><span><strong>{describe(scan.payload.calldata,selector)}</strong><small>{showDate(scan.createdAt)}</small>{scan.agentId&&<small>Agent {scan.agentId}</small>}</span>
            <span>{scan.incoming ? number(scan.incoming.amount)+' HBAR fee' : 'Waiting for check fee'}</span><Pill>{scan.verdict ?? 'pending'}</Pill><Pill>{scan.settlementStage??scan.execution}</Pill><Icon kind="chevron" size={16}/></summary>
          {scan.execution==='awaiting review'&&<form className="history-filters" onSubmit={async e=>{
            e.preventDefault();
            const assignee=new FormData(e.currentTarget).get('assignee');
            try{
              await responseJson(await fetch('/api/operator/reviews/'+scan.id+'/assign',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({assignee})}));
              void refresh();
            }catch(e){setError((e as Error).message);}
          }}>
            <label>Member ID from Team<input name="assignee" required defaultValue={scan.assignee??''}/></label><button className="quiet">Assign follow-up</button>
            {scan.due&&<strong>{scan.due<Date.now()?'Overdue since ':'Due '}{showDate(new Date(scan.due).toISOString())}</strong>}
          </form>}
          <RecordDetails scan={scan}/><a href={'/dashboard/scan/'+scan.id}>Open the full result</a></details>)}
    </section>}
    {token && loaded && view === 'treasury' && (policy ?
      <div className="scan-grid treasury-grid"><section className="panel">
        <div className="panel-head"><div><h2>Payments to review</h2><p>{wallet.sandbox?'Signing is disabled in the sandbox.':'Only the owner can sign decisions.'} Connect the wallet for the address below on {chainName}. Approval becomes available after the waiting period.</p></div><Icon kind="clock" size={24}/></div>
        <p>Owner wallet <code>{policy.owner}</code></p><button className="quiet" onClick={wallet.open}>{walletAddress?'Manage wallet':'Connect the owner’s wallet'}</button>
        {walletAddress && <p>{walletAddress!==policy.owner.toLowerCase()?'Connected wallet is not the account owner.':!wallet.ready?'Switch the wallet to '+chainName+'.':'Owner wallet connected on '+chainName+'.'}<br/><code>{walletAddress}</code></p>}
        {walletError && <Notice error>{walletError}</Notice>}
        {tx && <Notice>Your decision was submitted. Refresh after the network confirms it. <Link href={explorer+'/tx/'+tx}>See the network receipt</Link></Notice>}
        {policy.pending.length === 0 && <div className="empty"><h3>No payments waiting for review</h3><p>A payment appears here after the agent requests owner approval.</p></div>}
        {policy.pending.map(item=>{
          const supplierPayment=item.target.toLowerCase()===policy.target?.toLowerCase() && item.selector.toLowerCase()===selector;
          const available=!wallet.sandbox && item.pending && (policy.canApprove || policy.canReject) && policy.allowedTargets.some(target=>target.toLowerCase()===item.target.toLowerCase());
          return <article className="review" key={item.id}>
          <h3>Payment request {item.id}</h3><p><strong>{number(item.value,18)} ETH</strong> <small>({showWei(item.value)})</small></p>
          {supplierPayment ? <><p>Supplier receiving account <code>{policy.recipient}</code></p>
            <details className="technical"><summary>Payment contract address</summary><p><code>{item.target}</code></p></details></>:
            <p>Requested contract <code>{item.target}</code></p>}
          <p>{now/1000<Number(item.releaseAt)?`Can be approved after ${showDate(new Date(Number(item.releaseAt)*1000).toISOString())}.`:'Waiting period complete.'}</p>
          {available && ownerConnected ? <div className="actions">
            <button className="primary" disabled={loading || !!error || signing || !policy.canApprove || now/1000<Number(item.releaseAt)} onClick={()=>review(item.id,true)}>Approve payment</button>
            <button className="quiet" disabled={loading || !!error || signing || !policy.canReject} onClick={()=>review(item.id,false)}>Reject request</button>
          </div> : <p className="notice">{available?'Connect the account owner’s wallet on '+chainName+' to review this request.':
            'The treasury rules do not currently allow a decision on this request.'}</p>}
        </article>;})}</section><aside className="panel context-panel">
          <div className="panel-head"><div><h2>Payment rules</h2><p>Enforced by the account on {chainName}.</p></div><Icon kind="shield" size={24}/></div>
          <dl className="facts policy"><div><dt>Maximum for one payment</dt><dd>{showWei(policy.cap)}</dd></div>
            <div><dt>Wait before owner approval</dt><dd>{showWait(policy.timeLockSeconds)}</dd></div>
            <div><dt>Can the payment agent act?</dt><dd>{policy.agentAuthorized?'Yes, within the account’s rules':'No, its permission is inactive'}</dd></div></dl>
          <details className="technical"><summary>Account addresses and permissions</summary><dl className="facts policy">
            <div><dt>Team’s payment account</dt><dd><Link href={explorer+'/address/'+policy.address}>{policy.address}</Link></dd></div>
            <div><dt>Account owner</dt><dd><code>{policy.owner}</code></dd></div>
            <div><dt>Payment agent</dt><dd><code>{policy.agent}</code></dd></div>
            <div><dt>Agent permission group</dt><dd><code>{policy.role}</code></dd></div>
            <div><dt>Approved payment contracts</dt><dd>{policy.allowedTargets.map(target=><code key={target}>{target}</code>)}</dd></div>
            <div><dt>Supplier receiving account</dt><dd><code>{policy.recipient}</code></dd></div>
          </dl></details>
        </aside></div> : <Notice>Ask your administrator to configure the {chainName} treasury and RPC connection. <a href="/docs#policies">Treasury setup</a></Notice>)}
  </>;
}
import './redesign.css';

function Workspace(){

  const route=location.pathname.split('/').filter(Boolean);
  const [section,reference]=route[0]==='dashboard'?route.slice(1):route;
  const [config,setConfig]=useState<Config|null>(null);
  const wallet=useWallet(config?.chainId,section==='wallet',config?.sandbox??true);
  const [error,setError]=useState(false);
  const page:Page=section==='team'||section==='agents'||section==='policies'||section==='developers'||section==='treasury'||section==='scan'||section==='wallet'||section==='activity'?section:'overview';
  useEffect(()=>{
    document.title=(section==='demo'?'Demo':page[0].toUpperCase()+page.slice(1))+' | veto402';
    get<Config>('/config').then(setConfig).catch(()=>setError(true));
  },[page]);
  const warning=error?<Notice error>Settings unavailable. <a href={location.href}>Retry</a></Notice>:null;
  if(section==='demo'){
    const view=new URLSearchParams(location.search).get('view');
    const needsNetwork=view==='judge'||view==='on-chain';
    const testnet=config?.chainId===84532&&config.network==='hedera:testnet';
    return <><PublicHeader/><main>
      {needsNetwork&&!config?
        <div role="status">{error?
          <Notice error>On-chain records are unavailable. <a href={location.href}>Retry</a> or <a href="/demo">try the example walkthrough</a>.</Notice>:
          'Loading network settings…'}</div>:
        needsNetwork&&!testnet?
          <Notice>The recorded walkthrough uses Base Sepolia and Hedera Testnet. <a href="/demo">Try the example walkthrough</a>.</Notice>:
          <DemoPage config={testnet?config:null}/>}
    </main></>;
  }
  if(!config)return <main role="status">{warning??'Loading network settings…'}</main>;
  return <Dashboard workspace={config.workspace} supplier={config.recipient} wallet={wallet} page={page}>{({token,logout})=><>{warning}
    {page!=='wallet'&&!wallet.network.testnet&&<Notice error>{config.chainName} mainnet · Treasury payments spend real ETH.</Notice>}
    {config&&config.network==='hedera:mainnet'&&<Notice error>Hedera Mainnet fees use real HBAR.</Notice>}
    {page==='team'?null:page==='wallet'?<WalletPage key={wallet.network.id+wallet.address} wallet={wallet} treasury={config?.account}/>:page==='scan'?<ScanPage config={config} reference={reference} token={token}/>:
      page!=='overview'&&config?<OperatorPage feeNetwork={config.network} wallet={wallet} view={page} selector={config?.selector} token={token} logout={logout}/>:null}
  </>}</Dashboard>;
}
const path=location.pathname.replace(/\/+$/,'');
if(!path&&location.hash.includes('access_token='))location.replace('/dashboard'+location.hash);
else {
  if(path==='/docs')document.title='Developer docs | veto402';
  createRoot(document.getElementById('root')!).render(!path?<Landing/>:path==='/docs'?<Docs/>:<Workspace/>);
}
