import {useState} from 'react';
import {formatEther} from 'viem';

export type Policy={maximum:string;daily:string;reviewAbove:string;automation:boolean;revision:number;
  treasuryCap:string|null;treasuryReview:string;used:string;recipient:string|null;target:string|null;account:string|null};
type Draft=Pick<Policy,'maximum'|'daily'|'reviewAbove'|'automation'|'revision'>;
export function Policies({policy,busy,save}:{policy:Policy;busy:boolean;save:(draft:Draft)=>void}){
  const {maximum,daily,reviewAbove,automation,revision}=policy;
  const [draft,setDraft]=useState<Draft>({maximum,daily,reviewAbove,automation,revision});
  const [confirm,setConfirm]=useState(false);
  const remaining=BigInt(daily)-BigInt(policy.used);
  const inputs=[draft.maximum,draft.daily,draft.reviewAbove];
  const issue=inputs.some(v=>!/^(0|[1-9][0-9]*)$/.test(v))?'Enter whole numbers in wei without spaces, decimals or leading zeros.':
    BigInt(draft.maximum)===0n?'Set a maximum of at least 1 wei.':
    policy.treasuryCap&&BigInt(draft.maximum)>BigInt(policy.treasuryCap)?'Lower the maximum to the treasury cap of '+policy.treasuryCap+' wei or less.':
    BigInt(draft.daily)<BigInt(draft.maximum)?'Raise the 24-hour budget to at least '+draft.maximum+' wei so it covers one maximum payment.':
    BigInt(draft.reviewAbove)>BigInt(draft.maximum)||BigInt(draft.reviewAbove)>BigInt(policy.treasuryReview)?
      'Lower the review threshold to '+(BigInt(draft.maximum)<BigInt(policy.treasuryReview)?draft.maximum:policy.treasuryReview)+' wei or less.':'';
  return <form className="scan-form" onSubmit={e=>{
    e.preventDefault();
    if(issue||!policy.treasuryCap)return;
    if(draft.automation&&!confirm){setConfirm(true);return;}
    setConfirm(false);save(draft);
  }}>
    <p className="notice">Current 24-hour budget · used or reserved <strong>{policy.used} wei</strong> · {remaining>0n?remaining.toString():'0'} wei remaining</p>
    {([['maximum','Maximum per payment','Larger payments are blocked. Treasury cap in wei · '+(policy.treasuryCap??'unavailable')],
      ['daily','Rolling 24-hour budget','Include pending payments and owner reviews. Set at least the per-payment maximum.'],
      ['reviewAbove','Require owner review above','Treasury threshold '+policy.treasuryReview+' wei. Set 0 to review every payment.']] as const)
      .map(([field,label,hint])=><label key={field}>{label} (wei)
        <input required inputMode="numeric" pattern="[0-9]+" maxLength={78} value={draft[field]} disabled={busy}
          onChange={e=>{setConfirm(false);setDraft({...draft,[field]:e.target.value});}}/>
        <small>{/^\d+$/.test(draft[field])?formatEther(BigInt(draft[field]))+' ETH · ':''}{hint}</small>
      </label>)}
    {issue?<div role="alert" className="notice error">{issue}</div>:policy.treasuryCap&&<div className="policy-summary" role="status">
      <strong>With these settings</strong>
      <p>{draft.reviewAbove==='0'?'Every allowed payment needs owner review.':draft.reviewAbove===draft.maximum?
        'No amount within this limit triggers owner review.':'Payments above '+draft.reviewAbove+' wei need owner review.'} Payments over {draft.maximum} wei or beyond the remaining budget are blocked.</p>
      <small>{draft.automation?'The worker can submit eligible requests.':'A human must submit each check for execution or review.'}</small>
    </div>}
    <label className="automation-toggle"><input type="checkbox" disabled={busy} checked={draft.automation}
      onChange={e=>{setConfirm(false);setDraft({...draft,automation:e.target.checked});}}/>Allow automated submission</label>
    <small>When enabled, only an active key with execution permission can queue its own audited payouts. The separate worker sends cleared payments and submits larger ones for owner review.</small>
    {confirm&&<p role="alert" className="notice">Confirm that this agent may request transfers of ETH to the supplier below. Saving invalidates unsubmitted checks from earlier policy versions.</p>}
    <div className="actions"><button className="primary" disabled={busy||!!issue||!policy.treasuryCap}>{confirm?'Confirm automation':'Save policy'}</button>
      {confirm&&<button type="button" className="quiet" onClick={()=>setConfirm(false)}>Cancel</button>}</div>
    {!policy.treasuryCap&&<p className="notice">Ask the server administrator to set TREASURY_CAP_WEI. <a href="/docs#policies">Setup guide</a></p>}
    <details className="technical" open><summary>Treasury payment route</summary>
      <dl className="facts policy">{[['Team account',policy.account],['Approved payout contract',policy.target],['Supplier',policy.recipient]].map(([label,value])=>
        <div key={label}><dt>{label}</dt><dd><code>{value??'Not configured'}</code></dd></div>)}</dl></details>
  </form>;
}
