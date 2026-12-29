import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preflight, verifyPayout, type DemoConfig, type Particle, type PayoutProof } from './demo-api';
import { JudgeView } from './judge';
import './demo.css';

const scenarios = {
  routine:{title:'Regular bill',detail:'Pay a known supplier.',amount:'0.01 ETH'},
  review:{title:'Large bill',detail:'The account owner must approve.',amount:'0.05 ETH'},
  substituted:{title:'Changed payment address',detail:'The bill points to an unfamiliar address.',amount:'0.01 ETH'},
} as const;
type Scenario = keyof typeof scenarios;
const steps = ['Get the bill','Pay for a check','See the fees','Decide to pay','See the result'];
const sample = {fee:'0.25', provider:'0.10', network:'0.0004', profit:'0.1496'};

export function demoScenario(value:string|null):Scenario|null {
  return value === 'routine' || value === 'review' || value === 'substituted' ? value : null;
}

export function liveScenarioValue(scenario:Scenario, config:Pick<DemoConfig,'cap'|'reviewAbove'|'sampleValue'>) {
  if (!config.cap) return null;
  const cap=BigInt(config.cap);
  const threshold=config.reviewAbove===null ? null : BigInt(config.reviewAbove);
  if (scenario==='review') {
    if (threshold===null || threshold>=cap) return null;
    return String(5000n>threshold && 5000n<=cap ? 5000n : threshold+1n);
  }
  const sampleValue=BigInt(config.sampleValue);
  const max=scenario==='substituted'?cap:threshold??cap;
  return max>0n ? String(sampleValue>max?max:sampleValue) : null;
}

function Arrow() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>;
}

function OnChainDemo({recording}: {recording:DemoConfig['recording']}) {
  const [step,setStep]=useState(0);
  const [proofs,setProofs]=useState<Partial<Record<PayoutProof['kind'],PayoutProof>>>({});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const heading=useRef<HTMLHeadingElement>(null);
  const visited=useRef(false);
  const kind=step===1?'allowed':'rejected';
  const proof=proofs[kind];
  const explorer='https://sepolia.basescan.org';
  const labels=['Show the treasury','Allowed action','Rejected action'];
  useEffect(()=>{if(visited.current)heading.current?.focus();visited.current=true;},[step]);

  function goTo(next:number) {setError('');setStep(next);}

  async function verify() {
    if (!recording) return;
    setBusy(true);setError('');
    try {const checked=await verifyPayout(kind,recording[kind]);setProofs(current=>({...current,[kind]:checked}));}
    catch (problem) {setError(problem instanceof Error ? problem.message : 'The receipt could not be checked.');}
    finally {setBusy(false);}
  }

  return <div className="vendor-demo">
    <header className="workflow-heading"><div><h1>Prove the payment rules on-chain</h1>
      <p>Follow two transactions already mined on Base Sepolia. The same governed treasury pays an approved supplier and rejects a payout to an unapproved address.</p></div>
      <a className="quiet" href="/demo">Open the full walkthrough</a>
    </header>
    <ol className="workflow-chart recording-chart" aria-label="Recording steps">
      {labels.map((label,index)=><li key={label} data-state={index===step?'active':index<step?'completed':'future'} aria-current={step===index?'step':undefined}>
        <span className="workflow-node">{index+1}</span><strong>{label}</strong></li>)}
    </ol>
    <div className="workflow-layout">
      <section className="workflow-stage" aria-labelledby="recording-step">
        <h2 id="recording-step" tabIndex={-1} ref={heading}>{labels[step]}</h2>
        {!recording?<p role="status">Waiting for the published recording details. If this persists, reload the demo.</p>:step===0?<>
          <p>veto402 checks payment requests. On Base Sepolia, Bloxchain’s BasicAccount holds the funds and its GuardController decides which addresses can receive a payout.</p>
          <dl className="workflow-accounts">
            <div><dt>Governed treasury</dt><dd><a href={`${explorer}/address/${recording.account}`} target="_blank" rel="noreferrer"><code>{recording.account}</code></a></dd></div>
            <div><dt>Official Bloxchain factory</dt><dd><a href={`${explorer}/address/${recording.factory}`} target="_blank" rel="noreferrer"><code>{recording.factory}</code></a></dd></div>
          </dl>
          <div className="links"><a href={`${explorer}/tx/${recording.mint}`} target="_blank" rel="noreferrer">Open treasury creation</a>
            <a href={`${explorer}/tx/${recording.guard}`} target="_blank" rel="noreferrer">Open allowlist setup</a></div>
          <button className="primary" onClick={()=>goTo(1)}>Show the allowed action <Arrow/></button>
        </>:<>
          <p>{kind==='allowed'?'The agent signs a payment to the approved payout contract. The separate submitter sends it on-chain. The contract forwards the ETH to the supplier.':
            'The agent and submitter use the same treasury and amount, with the destination changed to an address outside the approved list.'}</p>
          <div className="recording-payment"><span>Requested amount</span><strong>{proof?.requestedWei??recording.value} wei</strong></div>
          <dl className="workflow-accounts">
            <div><dt>Requested destination</dt><dd><code>{kind==='allowed'?recording.target:recording.deniedTarget}</code></dd></div>
            {kind==='allowed'&&<div><dt>Supplier receiving account</dt><dd><code>{recording.recipient}</code></dd></div>}
          </dl>
          <div className="recording-actions"><button className="primary" disabled={busy} onClick={()=>void verify()}>{busy?'Reading Base Sepolia…':proof?'Check receipt again':'Verify mined receipt'} <Arrow/></button>
            <a className="quiet" href={`${explorer}/tx/${recording[kind]}`} target="_blank" rel="noreferrer">Open receipt in BaseScan</a></div>
          {error&&<p className="notice error" role="alert">{error}</p>}
          {proof&&<div className="workflow-result" data-proof={kind} role="status">
            <strong>{kind==='allowed'?'Supplier payment confirmed':'GuardController blocked the payout'}</strong>
            <span>{kind==='allowed'?`The relay’s Paid event confirms ${proof.receivedWei} wei reached the supplier.`:
              'The transaction reverted and 0 wei was transferred. Replaying the recorded call confirms the TargetNotWhitelisted error.'}</span>
            <span>Block {Number(proof.block).toLocaleString('en-US')}</span>
          </div>}
          {kind==='allowed'&&proof&&<button className="quiet" disabled={busy} onClick={()=>goTo(2)}>Show the rejected action <Arrow/></button>}
          <div className="workflow-back"><button className="quiet" disabled={busy} onClick={()=>goTo(step-1)}>
            {kind==='allowed'?'Back to the treasury':'Back to the allowed action'}</button></div>
        </>}
      </section>
      <aside className="workflow-ledger" aria-label="Receipt results">
        <h2>What moved</h2><p className="recording-note">Base Sepolia · public test network</p>
        <ol><MoneyLine sender="Governed treasury" receiver="Approved supplier" amount={proofs.allowed?`${proofs.allowed.receivedWei} wei received`:'Awaiting receipt check'} status={proofs.allowed?'Paid':'Unverified'}/>
          <MoneyLine sender="Governed treasury" receiver="Unapproved address" amount={proofs.rejected?'0 wei transferred':'Awaiting receipt check'} status={proofs.rejected?'Blocked':'Unverified'}/></ol>
        {recording&&<details className="workflow-details workflow-ledger-details"><summary>Who signed and submitted?</summary>
          <p>Agent signer <code>{recording.agent}</code></p><p>Restricted submitter <code>{recording.submitter}</code></p></details>}
      </aside>
    </div>
  </div>;
}

function MoneyLine({sender,receiver,amount,status}: {sender:string;receiver:string;amount:string;status:string}) {
  return <li data-status={status}><div><strong>{sender}</strong><Arrow/><strong>{receiver}</strong></div>
    <p><span key={amount}>{amount}</span><span key={status}>{status}</span></p></li>;
}

function TestnetRules({config,scenario}: {config:DemoConfig|null;scenario:Scenario}) {
  const [result,setResult]=useState<Particle|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const target=scenario==='substituted'?config?.deniedTarget:config?.target;
  const value=config?liveScenarioValue(scenario,config):null;
  const account=config?.account;
  async function check() {
    if (!config || !account || !target || !value) return;
    setBusy(true);setError(false);setResult(null);
    try {setResult(await preflight({chainId:84532,account,target,calldata:config.selector,value}));}
    catch {setError(true);}
    finally {setBusy(false);}
  }
  const verdict=result?.simulation==='unavailable'?'The test network could not verify all rules.':
    result?.route==='automatic'?'The test payout passed the checks.':result?.route==='review'?
      'The test payout requires the account owner’s approval.':'The test payout was blocked by the rules.';
  return <details className="workflow-details">
    <summary>Try a live rules check on Base Sepolia</summary>
    <p>Ask the deployed ParticleCS contracts to check a separate test request. This query sends no money and uses the test account’s own limit.</p>
    {account&&target&&value ? <>
      <dl className="workflow-accounts">
        <div><dt>Test account holding the funds</dt><dd><code>{account}</code></dd></div>
        <div><dt>Requested destination</dt><dd><code>{target}</code></dd></div>
        <div><dt>Approved supplier’s address</dt><dd><code>{config?.recipient??'Unavailable'}</code></dd></div>
        <div><dt>Test amount</dt><dd>{BigInt(value).toLocaleString('en-US')} wei (a small unit of ETH)</dd></div>
      </dl>
      <button className="quiet" disabled={busy} onClick={()=>void check()}>{busy?'Checking test network…':'Check the deployed rules'}</button>
      {error&&<p role="alert">The rules check could not connect. Try again.</p>}
      {result&&<><p role="status"><strong>{verdict}</strong></p><ul className="workflow-checks">
        {result.checks.map(check=><li key={check.label} data-status={check.status}><div><strong>{check.label}</strong><small>{check.status}</small></div><p>{check.detail}</p></li>)}
      </ul></>}
    </>:<p>This test account is unavailable for the selected bill. You can continue the example above.</p>}
  </details>;
}

export function DemoPage({config}: {config:DemoConfig|null}) {
  const view=new URLSearchParams(location.search).get('view');
  if (view==='judge') return <JudgeView config={config}/>;
  if (view==='on-chain') return <OnChainDemo recording={config?.recording}/>;
  return <Walkthrough config={config}/>;
}

function Walkthrough({config}: {config:DemoConfig|null}) {
  const [scenario,setScenario]=useState<Scenario>(()=>demoScenario(new URLSearchParams(location.search).get('scenario'))??'routine');
  const [step,setStep]=useState(0);
  const [review,setReview]=useState<'pending'|'ready'>('pending');
  const titleRef=useRef<HTMLHeadingElement>(null);
  const reviewButton=useRef<HTMLButtonElement>(null);
  const visited=useRef(false);
  const bill=scenarios[scenario];
  const blocked=scenario==='substituted';
  const receivedFee=step>=2;
  const workDone=step>=3;
  const payoutDone=step===4;
  const titles=['A hosting bill arrives','Pay the company that checks the bill','See what veto402 keeps',
    blocked?'Should this address receive the money?':'Can the bill be paid?','What happened to the money?'];

  useEffect(()=>{
    if (visited.current) titleRef.current?.focus();
    visited.current=true;
  },[step]);
  useEffect(()=>{if(review==='ready') reviewButton.current?.focus();},[review]);

  function select(next:Scenario) {
    setReview('pending');
    setScenario(next);
    history.replaceState(null,'','/demo?scenario='+next);
  }

  function restart() {
    setStep(0);setReview('pending');
  }

  return <div className="vendor-demo">
    <header className="workflow-heading">
      <div><h1>From bill to payment</h1><p>See how a team checks a supplier’s bill, what the check costs, and when money leaves the team’s account.</p></div>
      <p className="workflow-sample">Interactive example · No money is sent</p>
    </header>

    <ol className="workflow-chart" aria-label="Payment steps">
      {steps.map((label,index)=><li key={label} data-state={index===step?'active':index<step?'completed':'future'}
        aria-current={index===step?'step':undefined}>
        {index<step?
          <button aria-label={'Return to '+label} onClick={()=>setStep(index)}>
            <span className="workflow-node"><Check size={16} aria-hidden="true"/></span><strong>{label}</strong>
          </button>:
          <><span className="workflow-node">{index+1}</span><strong>{label}</strong></>}
      </li>)}
    </ol>

    <div className="workflow-layout">
      <section key={step} className="workflow-stage" aria-labelledby="workflow-stage-title">
        <h2 id="workflow-stage-title" tabIndex={-1} ref={titleRef}>{titles[step]}</h2>
        {step===0&&<>
          <p>A team rents servers. When its hosting supplier sends a bill, the team uses veto402 to check it before paying. Choose a bill to follow.</p>
          <div className="workflow-scenarios" role="group" aria-label="Choose a bill">
            {(Object.keys(scenarios) as Scenario[]).map(key=><button key={key} type="button" aria-pressed={scenario===key}
              onClick={()=>select(key)}><span><strong>{scenarios[key].title}</strong><small>{scenarios[key].detail}</small></span>
              <b>{scenarios[key].amount}</b></button>)}
          </div>
          <button className="primary" onClick={()=>setStep(1)}>Open this bill <Arrow/></button>
        </>}
        {step===1&&<>
          <p>The team pays veto402 a small fee to check whether the bill can be paid. The fee goes to veto402. The supplier’s bill is still unpaid.</p>
          <dl className="workflow-accounting">
            <div><dt>Hosting bill</dt><dd>{bill.amount}</dd></div>
            <div><dt>Fee for checking the bill</dt><dd>{sample.fee} HBAR</dd></div>
          </dl>
          <p className="workflow-note">The fee uses HBAR on Hedera. The supplier’s bill uses ETH on Base. They are two separate payments.</p>
          <button className="primary" onClick={()=>setStep(2)}>Pay the example check fee <Arrow/></button>
        </>}
        {step===2&&<>
          <p>veto402 is the broker. It uses part of the fee to buy market data from a data provider and to write a timestamped record of the check on Hedera.</p>
          <dl className="workflow-accounting">
            <div><dt>Customer pays veto402</dt><dd>{sample.fee} HBAR</dd></div>
            <div><dt>veto402 pays the data provider</dt><dd>−{sample.provider} HBAR</dd></div>
            <div><dt>veto402 pays network and record fees</dt><dd>−{sample.network} HBAR</dd></div>
            <div><dt>veto402 keeps after costs</dt><dd>{sample.profit} HBAR</dd></div>
          </dl>
          <p className="workflow-note">The fee covers the work of checking the bill, even when the payout is stopped.</p>
          <button className="primary" onClick={()=>setStep(3)}>Record the check and continue <Arrow/></button>
        </>}
        {step===3&&<>
          <p>The team’s payment account, called a treasury, uses ParticleCS to enforce its rules. It checks the destination, the spending limit, and who may authorize the payment.</p>
          <div className="workflow-rule">
            <strong>{blocked?'The address changed':scenario==='review'?'The amount needs approval':'The bill is within the rules'}</strong>
            <p>{blocked?'The address on this bill is outside the approved list. The treasury stops the payout.':scenario==='review'?
              'The supplier is approved. Because the bill is larger than 0.01 ETH, the owner must wait 24 hours before approving it.':
              'The supplier is approved and the bill fits the automatic payment limit. The payment agent signs and a separate authorized account sends it.'}</p>
          </div>
          {scenario==='review'&&review==='pending'?<button className="primary" onClick={()=>setReview('ready')}>Skip the 24-hour wait in this example <Arrow/></button>:
            <button className="primary" ref={reviewButton} onClick={()=>setStep(4)}>{blocked?'Block the payment':scenario==='review'?'Approve as the account owner':'Send the example supplier payment'} <Arrow/></button>}
          {scenario==='review'&&review==='ready'&&<p role="status">The waiting period has ended. The owner can approve now.</p>}
          <TestnetRules config={config} scenario={scenario}/>
        </>}
        {step===4&&<>
          <p data-proof={blocked?"rejected":"allowed"} className="workflow-result" role="status"><strong>{blocked?'Payment blocked':'Supplier paid'}</strong>
            <span>{blocked?'The treasury kept the full bill amount.':'The approved hosting supplier received '+bill.amount+'.'}</span></p>
          <dl className="workflow-accounting">
            <div><dt>Supplier payment from the treasury</dt><dd>{blocked?'0 ETH':bill.amount}</dd></div>
            <div><dt>Fee paid to veto402</dt><dd>{sample.fee} HBAR</dd></div>
            <div><dt>veto402 kept after costs</dt><dd>{sample.profit} HBAR</dd></div>
          </dl>
          <details className="workflow-details"><summary>What would the real records show?</summary>
            <ul><li>Hedera transfer records identify who paid veto402 and what veto402 paid the data provider.</li>
              <li>The timestamped Hedera audit entry records the check and its outcome.</li>
              <li>Base records the supplier’s payout when a payment is sent, and records an owner’s approval if required.</li></ul>
          </details>
          <button className="primary" onClick={restart}>Try another bill <Arrow/></button>
        </>}
        {step>0&&step<4&&<div className="workflow-back">
          <button className="quiet" onClick={()=>setStep(step-1)}>Previous step</button>
          {step>1&&<button className="workflow-restart" onClick={restart}>Start over</button>}
        </div>}
      </section>

      <aside className="workflow-ledger" aria-labelledby="workflow-ledger-title">
        <h2 id="workflow-ledger-title">Who pays whom</h2>
        <h3>Cost of checking the bill <span>HBAR</span></h3>
        <ol>
          <MoneyLine sender="Team’s fee account" receiver="veto402 broker" amount={sample.fee+' HBAR'} status={receivedFee?'Paid':'Upcoming'}/>
          <MoneyLine sender="veto402 broker" receiver="Data provider" amount={sample.provider+' HBAR'} status={workDone?'Paid':'Upcoming'}/>
          <MoneyLine sender="veto402 broker" receiver="Hedera network" amount={sample.network+' HBAR'} status={workDone?'Paid':'Upcoming'}/>
        </ol>
        <div className="workflow-margin"><span>veto402 keeps</span><strong key={String(workDone)}>{workDone?sample.profit+' HBAR':'Pending'}</strong></div>
        <h3>The supplier’s bill <span>ETH</span></h3>
        <ol><MoneyLine sender="Team’s treasury" receiver={blocked?'Unfamiliar address':'Hosting supplier'}
          amount={payoutDone&&blocked?'0 ETH':bill.amount} status={payoutDone?(blocked?'Blocked':'Paid'):
            step===3&&blocked?'Will be blocked':step===3&&scenario==='review'?(review==='ready'?'Ready for approval':'Waiting for owner'):'Upcoming'}/></ol>
        <details className="workflow-details workflow-ledger-details"><summary>Which accounts belong to the team?</summary>
          <p>The team’s fee account holds HBAR for checking bills. Its treasury holds ETH for paying suppliers. veto402 and the hosting supplier each receive money in their own account.</p>
        </details>
      </aside>
    </div>
    <div className="demo-links">
        <a className="quiet" href="/demo?view=judge">Compare both on-chain outcomes <Arrow/></a>
        <a className="quiet" href="/demo?view=on-chain">Show on-chain receipts <Arrow/></a>
    </div>
  </div>;
}
