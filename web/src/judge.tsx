import { useState } from 'react';
import { quotePayout, verifyPayout, type DemoConfig, type PayoutProof } from './demo-api';

const outcomes = [
  {kind:'allowed',title:'Approved supplier',expected:'The supplier receives 123 wei.'},
  {kind:'rejected',title:'Changed destination',expected:'The treasury blocks the payment.'},
] as const;
type Verification = {proof:PayoutProof} | {error:string};
const scanSource = 'https://hashscan.io/testnet';
const baseSource = 'https://sepolia.basescan.org';

function Explorer({href,children}: {href:string;children:string}) {
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}

function CommerceCheck({config}: {config:DemoConfig|null}) {
  const [quote,setQuote]=useState<Awaited<ReturnType<typeof quotePayout>>|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const account=config?.account;
  const target=config?.target;

  async function requestQuote() {
    if (!config || !account || !target) return;
    setBusy(true);setError('');setQuote(null);
    try {setQuote(await quotePayout({chainId:84532,account,target,calldata:config.selector,value:config.sampleValue}));}
    catch (problem) {setError(problem instanceof Error?problem.message:'Could not get a quote.');}
    finally {setBusy(false);}
  }

  return <section className="workflow-stage judge-section" aria-labelledby="judge-fee-title">
    <h2 id="judge-fee-title">The agent buys a payment check</h2>
    <p>A customer’s agent can buy a check over x402. veto402 buys market data from another service, checks the payout rules, and records the outcome on Hedera.</p>
    <button className="quiet" disabled={busy||!account||!target||!config?.broker} onClick={()=>void requestQuote()}>
      {busy?'Requesting quote…':'Request a live x402 quote'}
    </button>
    {quote&&<p className="notice" role="status"><strong>{(Number(quote.amount)/1e8).toLocaleString('en-US',{maximumFractionDigits:8})} HBAR quoted</strong> by <Explorer href={`${scanSource}/account/${quote.recipient}`}>{quote.recipient}</Explorer>. This request stops at the quote. A signed payment is required to run the check.</p>}
    {error&&<p className="notice error" role="alert">{error}</p>}
    <div className="links judge-links">{config?.topic&&<Explorer href={`${scanSource}/topic/${config.topic}`}>Open Hedera audit topic</Explorer>}
      <a href="/demo">Follow an example check and fee breakdown</a><a href="/scan">Open the payment check tool</a></div>
  </section>;
}

export function JudgeView({config}: {config:DemoConfig|null}) {
  const [results,setResults]=useState<Partial<Record<PayoutProof['kind'],Verification>>>({});
  const [busy,setBusy]=useState(false);
  const recording=config?.recording;
  const complete=Object.values(results).filter(result=>'proof' in result).length;

  async function checkBoth() {
    if (!recording) return;
    const remaining=outcomes.filter(({kind})=>{const result=results[kind];return !result||'error' in result;});
    const checks=remaining.length?remaining:outcomes;
    setBusy(true);
    setResults(current=>Object.fromEntries(Object.entries(current).filter(([kind])=>!checks.some(check=>check.kind===kind))));
    await Promise.all(checks.map(async ({kind})=>{
      let result:Verification;
      try {result={proof:await verifyPayout(kind,recording[kind])};}
      catch(problem) {result={error:problem instanceof Error ? problem.message : 'The receipt could not be checked.'};}
      setResults(current=>({...current,[kind]:result}));
    }));
    setBusy(false);
  }

  return <div className="vendor-demo judge-view">
    <header className="workflow-heading"><div><h1>An agent can pay. The treasury can say no.</h1>
      <p>For teams that give agents permission to pay suppliers. veto402 sells the payment check, then the team’s treasury enforces where the agent may send money.</p></div></header>
    <section className="workflow-stage judge-section" aria-labelledby="judge-compare-title">
      <div className="panel-head"><div><h2 id="judge-compare-title">Change one address. Compare the results.</h2>
        <p>Both requests use the same Base Sepolia treasury, agent, submitter and 123 wei amount. Only the payout destination changes.</p></div>
        <span className="chain-chip"><i/> Base Sepolia</span></div>
      <div className="recording-actions">
        <button className="primary" disabled={busy||!recording} onClick={()=>void checkBoth()}>{busy?'Verifying receipts…':complete===1?'Retry missing receipt':complete===2?'Verify receipts again':'Verify both on-chain receipts'}</button>
        <a className="quiet" href="/demo?view=on-chain">Open the recording walkthrough</a>
      </div>
      <p className="judge-status" role="status">{busy?`${complete} of 2 receipts verified.`:complete===2?'Both outcomes verified on Base Sepolia.':
        complete===1?'One receipt verified. You can retry the other check.':'Receipts are read from the network. Verifying them does not send a transaction.'}</p>
      <div className="judge-results">
        {outcomes.map(({kind,title,expected})=>{
          const result=results[kind];
          const proof=result&&'proof' in result?result.proof:null;
          const error=result&&'error' in result?result.error:null;
          return <section key={kind} aria-label={title} data-proof={proof?.kind}>
            <h3>{title}</h3>
            {proof?<><p><strong>{proof.receivedWei} wei {kind==='allowed'?'received':'transferred'}</strong></p>
              <p>{kind==='allowed'?'The account completed the request and the payout contract emitted Paid.':'The transaction reverted. Historical replay confirms TargetNotWhitelisted.'}</p>
              <small>Verified at block {BigInt(proof.block).toLocaleString('en-US')}</small></>:<p>{expected}</p>}
            {error&&<p className="notice error" role="alert">{error}</p>}
            {recording&&<p><Explorer href={proof?.link??`${baseSource}/tx/${recording[kind]}`}>{kind==='allowed'?'Open approved receipt in BaseScan':'Open rejected receipt in BaseScan'}</Explorer></p>}
          </section>;
        })}
      </div>
      {recording&&<details className="workflow-details"><summary>Verify how the treasury was configured</summary>
        <dl className="workflow-accounts">
          <div><dt>Governed treasury</dt><dd><code>{recording.account}</code></dd></div>
          <div><dt>Agent signer</dt><dd><code>{recording.agent}</code></dd></div>
          <div><dt>Separate submitter</dt><dd><code>{recording.submitter}</code></dd></div>
          <div><dt>Approved payout contract</dt><dd><code>{recording.target}</code></dd></div>
          <div><dt>Changed destination</dt><dd><code>{recording.deniedTarget}</code></dd></div>
        </dl>
        <div className="links"><Explorer href={`${baseSource}/tx/${recording.mint}`}>Treasury creation</Explorer>
          <Explorer href={`${baseSource}/tx/${recording.roles}`}>Signing and submission roles</Explorer>
          <Explorer href={`${baseSource}/tx/${recording.guard}`}>Destination rule</Explorer></div>
      </details>}
    </section>
    <div className="workflow-layout judge-lower">
      <CommerceCheck config={config}/>
      <aside className="workflow-ledger judge-decisions" aria-labelledby="judge-rules-title">
        <h2 id="judge-rules-title">Who decides?</h2>
        <dl className="judge-roles">
          <div><dt>veto402</dt><dd><strong>Checks the request</strong><span>Issues a clearance after the data purchase is confirmed and the payment simulation passes.</span></dd></div>
          <div><dt>Payment agent</dt><dd><strong>Signs or queues</strong><span>Signs routine payments and queues larger requests for the owner.</span></dd></div>
          <div><dt>Submitter</dt><dd><strong>Sends the signed payment</strong><span>Broadcasts the agent’s signed routine payment to the treasury.</span></dd></div>
          <div><dt>Treasury owner</dt><dd><strong>Reviews larger payments</strong><span>Can approve after the waiting period.</span></dd></div>
        </dl>
        <p className="judge-rule-note">The treasury enforces signer permissions and approved destinations on-chain.</p>
      </aside>
    </div>
  </div>;
}
