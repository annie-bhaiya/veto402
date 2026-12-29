import {useEffect,useState,type FormEvent} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

type Data={workspace:string;role:string;id:string;members:{id:string;role:string;joined:string}[];
  invites:{digest:string;role:string;expires:number}[];events:{seq:number;action:string;at:string;actor:string;subject:string;detail:string}[]};
const roles=['admin','developer','operator','approver','auditor'];
export function Team({token}:{token:string}){
  const [data,set]=useState<Data>();
  const [error,fail]=useState('');
  const [invite,show]=useState('');
  const [busy,wait]=useState(false);
  async function run(path='',body?:object){
    fail('');wait(true);show('');
    try{
      const headers={authorization:'Bearer '+token,'content-type':'application/json'};
      const base='/api/operator/team';
      if(path){
        const response=await fetch(base+path,{headers,method:body?'POST':'DELETE',body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
        const value=await response.json();
        if(!response.ok)throw Error(value.error);
        show(value.code??'');
      }
      const r=await fetch(base,{headers,signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw Error('Unable to load members. Reload to verify your access.');
      set(await r.json());
    }catch(e){fail((e as Error).message);}
    finally{wait(false);}
  }
  useEffect(()=>{void run()},[token]);
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const values=Object.fromEntries(new FormData(e.currentTarget));
    if(values.id&&!confirm('Apply this membership change? Ownership transfer removes your owner privileges.'))return;
    void run(values.id?'/member':'/invite',values);
  }
  return <div className="team">
    <header className="page-title"><div><h1>Team</h1><p>{data?data.workspace+' · Your role is '+data.role:'Workspace access'}</p></div>
      <button className="quiet" disabled={busy} onClick={()=>run()}>Refresh</button></header>
    {error&&<p className="notice error" role="alert">{error}</p>}
    {data?.role==='owner'&&<section className="panel"><h2>Invite a member</h2>
      <p>Send this single-use code privately. Any verified user with the code can accept it within 24 hours. <a href="/docs#access">Compare roles</a></p>
      <form onSubmit={submit}><label>Workspace role<select name="role" defaultValue="auditor">{roles.map(role=><option key={role}>{role}</option>)}</select></label>
      <button className="primary" disabled={busy}>Create invitation</button></form>
      {invite&&<div className="notice" role="status">Copy this code now. It will only appear once. <code>{invite}</code></div>}
      {data.invites.map(i=><div className="check-row" key={i.digest}>{i.role} · expires {new Date(i.expires).toLocaleString()}
        <button className="quiet" disabled={busy} onClick={()=>run('/invite/'+i.digest)}>Cancel invitation</button></div>)}
    </section>}
    {data&&<section className="panel"><h2>Members</h2>
      {data.members.map(member=><div key={member.id} className="member"><strong>{member.id===data.id?'You · ':''}{member.role}</strong> <code>{member.id}</code>
        {data.role==='owner'&&data.id!==member.id&&<form onSubmit={submit}>
          <input type="hidden" name="id" value={member.id}/>
          <label>Change role<select name="role" defaultValue={member.role}>{[...roles,'owner','remove'].map(r=><option key={r}>{r}</option>)}</select></label>
          <label>Reason<input required minLength={3} maxLength={150} name="reason"/></label><button className="quiet" disabled={busy}>Apply</button>
        </form>}</div>)}
    </section>}
    {!!data?.events.length&&<section className="panel"><h2>Latest administrative changes</h2>
      {data.events.map(item=><details key={item.seq}><summary>{item.action} · {new Date(item.at).toLocaleString()}</summary>
        <p>By {item.actor} · {item.subject}</p><code>{item.detail}</code></details>)}</section>}
  </div>
}

export function Authenticator({client,done,logout}:{client:SupabaseClient;done:()=>void;logout:()=>void}){
  const [factor,set]=useState('');
  const [qr,display]=useState('');
  const [error,fail]=useState('');
  const [busy,wait]=useState(false);
  async function start(){
    wait(true);fail('');
    try{
      const result=await client.auth.mfa.listFactors();
      if(result.error)throw result.error;
      if(result.data.totp.length)set(result.data.totp[0].id);
      else{
        const enrolled=await client.auth.mfa.enroll({factorType:'totp',issuer:'veto402'});
        if(enrolled.error)throw enrolled.error;
        set(enrolled.data.id);display(enrolled.data.totp.qr_code);
      }
    }catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  async function verify(e:FormEvent<HTMLFormElement>){
    e.preventDefault();wait(true);fail('');
    try{
      const result=await client.auth.mfa.challengeAndVerify({factorId:factor,code:String(new FormData(e.currentTarget).get('otp'))});
      if(result.error)throw result.error;
      done();
    }catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  return <main><section className="panel"><h1>Verify your sign-in</h1>
    <p>{qr?'Scan the QR code with your authenticator, then enter its six-digit code.':'Use your authenticator app to confirm access.'}</p>
    {qr&&<img src={qr} width="208" alt="Authenticator setup QR code"/>}
    {error&&<p role="alert">{error}</p>}
    {factor?<form onSubmit={verify}><label>Authenticator code<input name="otp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required/></label>
      <button disabled={busy} className="primary">Verify</button></form>:<button className="primary" disabled={busy} onClick={start}>Continue</button>}
    <button className="quiet" onClick={logout}>Sign out</button></section></main>;
}
