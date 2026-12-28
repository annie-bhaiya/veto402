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
  return <form className="scan-form" onSubmit={e=>{
    e.preventDefault();
    if(draft.automation&&!confirm){setConfirm(true);return;}
    setConfirm(false);save(draft);
  }}>
    <p className="notice">Used or reserved <strong>{policy.used} wei</strong> · {remaining>0n?remaining.toString():'0'} wei remaining</p>
    {([['maximum','Maximum per payment','Treasury cap '+(policy.treasuryCap??'unavailable')],
      ['daily','Rolling 24-hour budget','Includes pending payments and owner reviews'],
      ['reviewAbove','Require owner review above','Treasury threshold '+policy.treasuryReview+' wei. Set 0 to review every payment.']] as const)
      .map(([field,label,hint])=><label key={field}>{label} (wei)
        <input required inputMode="numeric" pattern="[0-9]+" maxLength={78} value={draft[field]} disabled={busy}
          onChange={e=>{setConfirm(false);setDraft({...draft,[field]:e.target.value});}}/>
        <small>{/^\d+$/.test(draft[field])?formatEther(BigInt(draft[field]))+' ETH · ':''}{hint}</small>
      </label>)}
    <label className="automation-toggle"><input type="checkbox" disabled={busy} checked={draft.automation}
      onChange={e=>{setConfirm(false);setDraft({...draft,automation:e.target.checked});}}/>Allow automated submission</label>
    <small>When enabled, any active key for this agent can queue its own audited payouts. The separate worker sends cleared payments and submits larger ones for owner review.</small>
    {confirm&&<p role="alert" className="notice">Confirm that this agent may request transfers of test ETH to the supplier below. Saving invalidates unsubmitted checks from earlier policy versions.</p>}
    <div className="actions"><button className="primary" disabled={busy||!policy.treasuryCap}>{confirm?'Confirm automation':'Save policy'}</button>
      {confirm&&<button type="button" className="quiet" onClick={()=>setConfirm(false)}>Cancel</button>}</div>
    {!policy.treasuryCap&&<p className="notice">Configure the treasury cap before saving.</p>}
    <details className="technical" open><summary>Base Sepolia payment route</summary>
      <dl className="facts policy">{[['Team account',policy.account],['Approved payout contract',policy.target],['Supplier',policy.recipient]].map(([label,value])=>
        <div key={label}><dt>{label}</dt><dd><code>{value??'Not configured'}</code></dd></div>)}</dl></details>
  </form>;
}
