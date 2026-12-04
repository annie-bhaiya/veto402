import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-600.css';
import '@fontsource/instrument-sans/latin-700.css';
import './style.css';

type Config = {fee:string; broker:string|null; acceptsPayments:boolean; account:string|null;
  target:string|null; deniedTarget:string|null; agent:string|null; selector:string; sampleValue:string};
type Payload = {chainId:84532; account:string; target:string; calldata:string; value:string};
type Receipt = {id:string; amount:string};
type RecordData = {
  id:string; payload:Payload; digest:string; verdict:string|null; execution:string; createdAt:string;
  paymentStatus:string; providerStatus:string; auditStatus:string; reviewId:string|null;
  incoming:Receipt|null; outgoing:Receipt|null; knownFees:string; margin:string|null;
  clearanceExpiresAt:string|null;
  result:null|{reasons:string[]; simulation:string; action:string; providerEvidence?:{observation:string}};
  links:Record<string,string|null>;
};
type Review = {id:string; target:string; value:string; selector:string; releaseAt:string; pending:boolean};
type Policy = {address:string; owner:string; agent:string; role:string; agentAuthorized:boolean; cap:string;
  recipient:string; allowedTargets:string[]; timeLockSeconds:string; pending:Review[]; canApprove:boolean; canReject:boolean};
type Provider = {request(input:{method:string;params?:unknown[]}):Promise<unknown>;
  on?(event:string, handler:()=>void):void; removeListener?(event:string,handler:()=>void):void};
const ethereum = (window as Window & {ethereum?:Provider}).ethereum;

function Icon({kind, size=18}: {kind:string; size?:number}) {
  const paths:Record<string,ReactNode> = {
    brand:<><path d="M3 5h5l4 11 4-11h5"/><path d="M7 19h10M12 3v4"/></>,
    scan:<><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m13-5v4a1 1 0 0 1-1 1h-4M6 12h12"/><circle cx="12" cy="12" r="3"/></>,
    activity:<path d="M2 12h5l3-7 4 14 3-7h5"/>,
    treasury:<><path d="m3 9 9-6 9 6H3Zm1 11h16M7 10v7m5-7v7m5-7v7"/></>,
    arrow:<path d="M5 12h14m-6-6 6 6-6 6"/>,
    link:<path d="M7 17 17 7M8 7h9v9"/>,
    copy:<><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></>,
    shield:<><path d="M12 22c4-2 8-5 8-10V5l-8-3-8 3v7c0 5 4 8 8 10Z"/><path d="m9 12 2 2 4-4"/></>,
    terminal:<><path d="m5 8 4 4-4 4m7 0h6"/><rect x="2" y="3" width="20" height="18" rx="3"/></>,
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
const describe = (data:string, selector?:string) =>
  selector && data.toLowerCase() === selector ? 'Capped native ETH payout' :
    data.toLowerCase().startsWith('0x095ea7b3') ? 'ERC-20 approval' : data === '0x' ? 'Native ETH transfer' : 'Unsupported selector';
const responseJson = async <T,>(response:Response):Promise<T> => {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'Request failed (' + response.status + ')');
  return body;
};
const get = <T,>(path:string, token?:string) => fetch('/api' + path, {
  headers:token ? {Authorization:'Bearer ' + token} : undefined,
}).then(responseJson<T>);
const labels:Record<string,string> = {
  broker:'Broker account', incoming:'Customer transfer', outgoing:'Provider transfer', audit:'HCS topic entry',
  auditTransaction:'HCS submission', economics:'Economics entry', execution:'Execution receipt', review:'Review receipt',
};
function Link({href, children}: {href:string;children:ReactNode}) {
  return <a className="external" href={href} target="_blank" rel="noreferrer">{children}<Icon kind="link" size={15}/></a>;
}
function Pill({children}: {children:string}) {
  return <span className={'status ' + children.replaceAll(' ','-')}><i/>{children}</span>;
}
function Notice({children, error=false}: {children:ReactNode;error?:boolean}) {
  return <p className={error ? 'notice error' : 'notice'} role={error ? 'alert' : 'status'}>{children}</p>;
}
function RecordDetails({scan}: {scan:RecordData}) {
  const expired = scan.verdict === 'cleared' && !!scan.clearanceExpiresAt
    && Date.parse(scan.clearanceExpiresAt) <= Date.now() && scan.execution === 'unsubmitted';
  return <div className="details">
    <div className="result-badges"><div><small>Broker verdict</small><Pill>{scan.verdict ?? 'pending'}</Pill></div>
      <div><small>Treasury outcome</small><Pill>{scan.execution}</Pill></div></div>
    {expired && <Notice error>Clearance expired. A new scan is required to execute this action.</Notice>}
    <dl className="facts">
      <div><dt>Simulation</dt><dd>{scan.result?.simulation ?? 'Pending payment verification'}</dd></div>
      <div><dt>Customer payment</dt><dd>{scan.incoming ? number(scan.incoming.amount) + ' HBAR' : scan.paymentStatus}</dd></div>
      <div><dt>Provider cost</dt><dd>{scan.outgoing ? number(scan.outgoing.amount) + ' HBAR' : scan.providerStatus}</dd></div>
      <div><dt>Audit</dt><dd>{scan.auditStatus}</dd></div>
      <div><dt>Known fees</dt><dd>{number(scan.knownFees)} HBAR</dd></div>
      <div><dt>Scan margin</dt><dd>{scan.margin === null ? 'Pending reconciliation' : number(scan.margin) + ' HBAR'}</dd></div>
      {scan.clearanceExpiresAt && <div><dt>Verdict expires</dt><dd>{showDate(scan.clearanceExpiresAt)}</dd></div>}
      {scan.reviewId && <div><dt>Review ID</dt><dd>{scan.reviewId}</dd></div>}
    </dl>
    {scan.result && <ul className="reasons">{scan.result.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    {scan.result?.providerEvidence && <p>{scan.result.providerEvidence.observation}</p>}
    <p className="digest"><small>Transaction digest</small><code>{scan.digest}</code></p>
    <div className="links">{Object.entries(scan.links).map(([label,url]) => url && <Link key={label} href={url}>{labels[label]}</Link>)}</div>
  </div>;
}
function ScanPage({config, reference}: {config:Config|null;reference?:string}) {
  const [payload,setPayload] = useState<Payload>({chainId:84532,account:'',target:'',calldata:'0x',value:'1'});
  const [key,setKey] = useState('');
  const [responseQuote,setQuote] = useState<{amount:string;payTo:string;payload:string}|null>(null);
  const encodedPayload = JSON.stringify(payload);
  const quote = responseQuote?.payload === encodedPayload ? responseQuote : null;
  const [scan,setScan] = useState<RecordData|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [copied,setCopied] = useState(false);
  const [copyError,setCopyError] = useState('');
  const quotePanel = useRef<HTMLElement>(null);
  const [lookup,setLookup] = useState('');
  useEffect(() => {
    if (config) setPayload({chainId:84532,account:config.account ?? '',target:config.target ?? '',
      calldata:config.selector,value:config.sampleValue});
  },[config]);
  useEffect(() => {
    if (!reference) return;
    let active = true;
    const refresh = () => get<RecordData>('/scans/' + encodeURIComponent(reference))
      .then(data => {if (active) {setScan(data);setError('');}})
      .catch(problem => {if (active) setError(problem.message);});
    void refresh();
    const timer = window.setInterval(refresh,6500);
    return () => {active=false;clearInterval(timer);};
  },[reference]);
  useEffect(()=>{
    if (quote && window.matchMedia('(max-width: 870px)').matches) quotePanel.current?.focus();
  },[quote]);
  function update(field:keyof Omit<Payload,'chainId'>,value:string) {
    setPayload(original => ({...original,[field]:value})); setQuote(null); setCopied(false); setError('');
  }
  function sample(denied:boolean) {
    if (!config) return;
    setPayload({chainId:84532,account:config.account ?? '',target:(denied ? config.deniedTarget : config.target) ?? '',
      calldata:config.selector,value:config.sampleValue});
    setQuote(null);setCopied(false);setError('');
  }
  async function requestQuote(event:FormEvent) {
    event.preventDefault();
    setBusy(true);setError('');setQuote(null);setCopied(false);setCopyError('');
    try {
      if (![payload.account,payload.target].every(value=>/^0x[0-9a-f]{40}$/i.test(value))) throw new Error('Enter a full EVM address for the treasury and target.');
      const id = crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().replaceAll('-','');
      const response = await fetch('/api/scan',{method:'POST',headers:{'content-type':'application/json',
        accept:'application/json','idempotency-key':id},body:encodedPayload});
      if (response.status !== 402) {await responseJson(response);throw new Error('The broker did not return a quote');}
      const encoded = response.headers.get('payment-required');
      if (!encoded) throw new Error('The x402 payment header is missing');
      const option = JSON.parse(atob(encoded)).accepts?.find((entry:{network:string;asset:string}) =>
        entry.network === 'hedera:testnet' && entry.asset === '0.0.0');
      if (!option || !/^\d+$/.test(option.amount) || !/^\d+\.\d+\.\d+$/.test(option.payTo)) throw new Error('The broker returned an unsupported quote');
      setKey(id);setQuote({amount:option.amount,payTo:option.payTo,payload:encodedPayload});
    } catch (problem) {setError((problem as Error).message);}
    finally {setBusy(false);}
  }
  const encoded = quote ? btoa(quote.payload).replaceAll('+','-').replaceAll('/','_').replaceAll('=','') : '';
  const command = quote && ['npm run payer --',window.location.origin + '/api',encoded,key,quote.payTo,quote.amount].join(' ');
  if (reference) return <>
    <div className="page-title"><div><h1>Scan result</h1><p><code>{reference}</code></p></div><a className="button quiet" href="/scan">New scan</a></div>
    <section className="panel record"><h2>Risk and settlement</h2>
      {error ? <Notice error>{error}</Notice> : scan ? <RecordDetails scan={scan}/> : <Notice>Loading scan record…</Notice>}</section>
  </>;
  return <>
    <div className="page-title"><div><h1>Transaction scan</h1><p>Quote a Base Sepolia transaction. Settle the scan fee on Hedera Testnet.</p></div>
      <span className="chain-chip"><i/> Base Sepolia <code>84532</code></span></div>
    <div className="scan-grid">
      <section className="panel"><div className="panel-head"><div><h2>Transaction details</h2><p>Enter the exact call the governed treasury would make.</p></div><Icon kind="scan" size={24}/></div>
        <form className="scan-form" onSubmit={requestQuote}>
          <div className="samples"><button type="button" className="quiet" onClick={()=>sample(false)} disabled={!config?.target}>Allowed sample</button>
            <button type="button" className="quiet" onClick={()=>sample(true)} disabled={!config?.deniedTarget}>Unapproved target</button></div>
          <label>Governed account<textarea autoComplete="off" spellCheck={false} required rows={1} placeholder="0x…" value={payload.account} onChange={event=>update('account',event.target.value.trim())}/></label>
          <label>Target address<textarea autoComplete="off" spellCheck={false} required rows={1} placeholder="0x…" value={payload.target} onChange={event=>update('target',event.target.value.trim())}/></label>
          <div className="input-pair">
            <label>Calldata<input autoComplete="off" required maxLength={8194} value={payload.calldata} onChange={event=>update('calldata',event.target.value)}/></label>
            <label>Native value <small>wei</small><input inputMode="numeric" autoComplete="off" required pattern="0|[1-9][0-9]*" value={payload.value} onChange={event=>update('value',event.target.value)}/></label>
          </div>
          <dl className="facts compact"><div><dt>Decoded action</dt><dd>{describe(payload.calldata,config?.selector)}</dd></div>
            <div><dt>Restricted caller</dt><dd><code>{config?.agent ?? 'Treasury agent unavailable'}</code></dd></div></dl>
          <button className="primary" type="submit" disabled={busy || !config}>{busy ? 'Getting quote…' : 'Get x402 quote'}<Icon kind="arrow"/></button>
          {error && <Notice error>{error}</Notice>}
        </form>
      </section>
      <aside className="side-flow">
        <section className="panel quote" ref={quotePanel} tabIndex={-1} aria-labelledby="scan-payment-title"><div className="panel-head"><div><h2 id="scan-payment-title">Scan payment</h2><p>Hedera Testnet · HBAR</p></div><Icon kind="terminal" size={24}/></div>
          <p className="amount">{quote || config ? number(quote?.amount ?? config!.fee) : '—'} <span>HBAR</span></p>
          <Pill>{quote ? 'payment required' : 'configured fee'}</Pill>
          <div className="sr-only" role="status">{copied ? 'Payer command copied.' : quote ? 'Quote ready. Copy the payer command to pay with your Hedera account.' : ''}</div>
          {config && !config.acceptsPayments && <Notice>Paid scans are unavailable until the broker, provider and audit topic are configured.</Notice>}
          {quote && command && <div className="quote-command">
            <p>Use the payer CLI with your own Hedera account.</p><code>{command}</code>
            <button className="quiet" type="button" onClick={async()=>{setCopyError('');try{await navigator.clipboard.writeText(command);setCopied(true);}catch{setCopyError('Copy the payer command directly from this panel.');}}}><Icon kind="copy"/>{copied ? 'Copied' : 'Copy payer command'}</button>
            {copyError && <Notice error>{copyError}</Notice>}
          </div>}
        </section>
        <section className="panel track"><h2>Track a scan</h2><p>Paste the opaque scan reference from the payer CLI.</p>
          <form onSubmit={event=>{event.preventDefault();location.href='/scan/'+encodeURIComponent(lookup.trim());}}>
            <label className="sr-only" htmlFor="scan-reference">Scan reference</label>
            <input id="scan-reference" autoComplete="off" required pattern="[a-zA-Z0-9_\\-]{32}" placeholder="Scan reference" value={lookup} onChange={event=>setLookup(event.target.value)}/>
            <button className="quiet" aria-label="Open scan"><Icon kind="arrow"/></button>
          </form>
        </section>
      </aside>
    </div>
  </>;
}
function OperatorPage({view}: {view:'activity'|'treasury'}) {
  const [token,setToken] = useState(()=>sessionStorage.getItem('veto.operator') ?? '');
  const [input,setInput] = useState('');
  const [activity,setActivity] = useState<RecordData[]>([]);
  const [policy,setPolicy] = useState<Policy|null>(null);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const [walletAddress,setWalletAddress] = useState('');
  const [walletChain,setWalletChain] = useState('');
  const [tx,setTx] = useState('');
  const [walletError,setWalletError] = useState('');
  const [signing,setSigning] = useState(false);
  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true);setError('');
    try {
      if (view === 'activity') setActivity(await get<RecordData[]>('/operator/activity',token));
      else setPolicy((await get<{policy:Policy|null}>('/operator/treasury',token)).policy);
    } catch (problem) {setError((problem as Error).message);}
    finally {setLoading(false);}
  },[token,view]);
  useEffect(()=>{void refresh();},[refresh]);
  useEffect(()=>{
    const clear = () => {setWalletAddress('');setWalletChain('');};
    ethereum?.on?.('accountsChanged',clear);ethereum?.on?.('chainChanged',clear);
    return ()=>{ethereum?.removeListener?.('accountsChanged',clear);ethereum?.removeListener?.('chainChanged',clear);};
  },[]);
  async function connect() {
    setWalletError('');
    try {
      if (!ethereum) throw new Error('An injected EVM wallet is required. You can also review with the authorized CLI.');
      const accounts = await ethereum.request({method:'eth_requestAccounts'}) as string[];
      setWalletAddress(accounts[0]?.toLowerCase() ?? '');
      setWalletChain(String(await ethereum.request({method:'eth_chainId'})));
    } catch(problem) {setWalletError((problem as Error).message);}
  }
  async function review(id:string,approve:boolean) {
    if (!ethereum || !policy || walletAddress !== policy.owner.toLowerCase() || walletChain !== '0x14a34') return;
    setWalletError('');setSigning(true);
    try {
      const {encodeFunctionData,parseAbi} = await import('viem');
      const accounts = await ethereum.request({method:'eth_accounts'}) as string[];
      const chain = await ethereum.request({method:'eth_chainId'});
      if (chain !== '0x14a34' || accounts[0]?.toLowerCase() !== policy.owner.toLowerCase()) throw new Error('Connect the verified reviewer on Base Sepolia.');
      const abi = parseAbi(['function approveTimeLockExecution(uint256) returns (uint256)','function cancelTimeLockExecution(uint256) returns (uint256)']);
      const data = encodeFunctionData({abi,functionName:approve?'approveTimeLockExecution':'cancelTimeLockExecution',args:[BigInt(id)]});
      await ethereum.request({method:'eth_call',params:[{from:walletAddress,to:policy.address,data},'latest']});
      const hash = String(await ethereum.request({method:'eth_sendTransaction',params:[{from:walletAddress,to:policy.address,data}]}));
      if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error('Wallet did not return a transaction hash');
      setTx(hash);
    } catch(problem) {setWalletError((problem as Error).message);}
    finally{setSigning(false);}
  }
  return <>
    <div className="page-title"><div><h1>{view === 'activity' ? 'Scan activity' : 'Governed treasury'}</h1>
      <p>{view === 'activity' ? 'Inspect customer payments, provider costs and treasury outcomes.' : 'Inspect the deployed role, payout target and time-locked requests.'}</p></div>
      {token && <div className="actions"><button className="quiet" onClick={refresh} disabled={loading}>Refresh</button>
        <button className="quiet" onClick={()=>{sessionStorage.removeItem('veto.operator');setToken('');setError('');setActivity([]);setPolicy(null);}}>Lock</button></div>}</div>
    {!token && <section className="panel gate"><h2>Operator access</h2><p>Enter the token for this broker.</p>
      <form onSubmit={event=>{event.preventDefault();const value=input.trim();setInput('');sessionStorage.setItem('veto.operator',value);setToken(value);}}>
        <label>Operator token<input type="password" required autoComplete="off" value={input} onChange={event=>setInput(event.target.value)}/></label>
        <button className="primary">Unlock {view}<Icon kind="arrow"/></button>
      </form></section>}
    {token && error && <Notice error>{error}</Notice>}
    {token && loading && <Notice>Loading verified {view}…</Notice>}
    {token && !error && !loading && view === 'activity' && <section className="panel timeline">
      <div className="panel-head"><div><h2>Recent scans</h2><p>{activity.length} {activity.length === 1 ? 'scan' : 'scans'}</p></div><Icon kind="activity" size={24}/></div>
      {activity.length === 0 ? <Notice>No paid scans yet. Confirmed and reconciling payments appear here.</Notice> :
        activity.map(scan=><details key={scan.id}>
          <summary><span><strong>{scan.result?.action ?? 'Scan pending'}</strong><small>{showDate(scan.createdAt)}</small></span>
            <span>{scan.incoming ? number(scan.incoming.amount)+' HBAR' : 'Payment pending'}</span><Pill>{scan.verdict ?? 'pending'}</Pill><Pill>{scan.execution}</Pill></summary>
          <RecordDetails scan={scan}/><a href={'/scan/'+scan.id}>Open scan</a></details>)}
    </section>}
    {token && !error && !loading && view === 'treasury' && (policy ?
      <div className="scan-grid treasury-grid"><section className="panel">
        <div className="panel-head"><div><h2>On-chain policy</h2><p>Base Sepolia · BasicAccount</p></div><Icon kind="shield" size={24}/></div>
        <dl className="facts policy">
          <div><dt>Treasury</dt><dd><Link href={'https://sepolia.basescan.org/address/'+policy.address}>{policy.address}</Link></dd></div>
          <div><dt>Restricted agent</dt><dd><code>{policy.agent}</code></dd></div>
          <div><dt>Agent role</dt><dd>{policy.role} · {policy.agentAuthorized ? 'authorized' : 'inactive'}</dd></div>
          <div><dt>Allowed targets</dt><dd>{policy.allowedTargets.map(target=><code key={target}>{target}</code>)}</dd></div>
          <div><dt>Payout recipient</dt><dd><code>{policy.recipient}</code></dd></div>
          <div><dt>Native cap per payout</dt><dd>{policy.cap} wei</dd></div>
          <div><dt>Direct-review timelock</dt><dd>{policy.timeLockSeconds} seconds</dd></div>
        </dl></section><section className="panel">
        <h2>Review queue</h2><p>Direct approval requires the treasury owner and a released timelock.</p>
        <button className="quiet" onClick={connect}>Connect reviewer wallet</button>
        {walletAddress && <p><code>{walletAddress}</code></p>}
        {walletError && <Notice error>{walletError}</Notice>}
        {tx && <Notice>Submitted. <Link href={'https://sepolia.basescan.org/tx/'+tx}>Check receipt</Link></Notice>}
        {policy.pending.length === 0 && <Notice>No pending review requests.</Notice>}
        {policy.pending.map(item=><article className="review" key={item.id}>
          <h3>Request {item.id}</h3><p><code>{item.target}</code></p>
          <p>{item.value} wei · Release {showDate(new Date(Number(item.releaseAt)*1000).toISOString())}</p>
          {walletAddress === policy.owner.toLowerCase() && walletChain === '0x14a34' && item.pending &&
            (policy.canApprove || policy.canReject) && policy.allowedTargets.some(target=>target.toLowerCase()===item.target.toLowerCase()) ? <div className="actions">
            <button className="primary" disabled={signing || !policy.canApprove || Date.now()/1000<Number(item.releaseAt)} onClick={()=>review(item.id,true)}>Approve</button>
            <button className="quiet" disabled={signing || !policy.canReject} onClick={()=>review(item.id,false)}>Reject</button>
          </div> : <p className="notice">Use the authorized reviewer CLI or connect the treasury owner wallet on Base Sepolia.</p>}
        </article>)}</section></div> : <Notice>Treasury deployment is pending configuration.</Notice>)}
  </>;
}
function App() {
  const route = location.pathname.split('/');
  const current = route[1] === 'activity' || route[1] === 'treasury' ? route[1] : 'scan';
  const [config,setConfig] = useState<Config|null>(null);
  const [error,setError] = useState('');
  useEffect(()=>{get<Config>('/config').then(setConfig).catch(error=>setError(error.message));},[]);
  return <div className="shell">
    <a className="skip" href="#main">Skip to main content</a>
    <aside className="rail">
      <a className="brand" href="/scan"><span><Icon kind="brand" size={24}/></span>veto<b>402</b></a>
      <nav aria-label="Dashboard">
        {(['scan','activity','treasury'] as const).map(page=><a key={page} href={'/'+page} aria-current={page===current?'page':undefined}><Icon kind={page}/>{page}<span className="nav-marker"/></a>)}
      </nav>
      <div className="networks"><span><i/> Hedera Testnet</span><span><i/> Base Sepolia</span></div>
    </aside>
    <main id="main">
      {error && <Notice error>{error}</Notice>}
      {current === 'scan' ? <ScanPage config={config} reference={route[2]}/> : <OperatorPage view={current}/>}
      <footer><span>veto402</span><span>Testnet assets</span></footer>
    </main>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
