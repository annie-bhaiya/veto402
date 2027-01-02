import {mountNote} from './note';
import {Team,Authenticator} from './team';
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {createClient,type SupabaseClient,type Session} from '@supabase/supabase-js';
import {Users,Activity,ArrowRight,ArrowUpRight,BookOpen,Bot,CheckCircle2,ChevronRight,KeyRound,Landmark,LayoutDashboard,LogOut,Menu,RefreshCw,ScanLine,SlidersHorizontal,WalletCards,X} from 'lucide-react';
import {Brand,Art} from './public';
import type {Wallet} from './wallet';
import {formatEther} from 'viem';

const pages={

  overview:['Overview',LayoutDashboard],agents:['Agents',Bot],policies:['Policies',SlidersHorizontal],
  activity:['Activity',Activity],treasury:['Treasury',Landmark],scan:['Check payment',ScanLine],
  developers:['Developers',KeyRound],wallet:['Wallet',WalletCards],team:['Team',Users]
} as const;
export type Page=keyof typeof pages;
const help:Record<Page,string>={
  team:'/docs#access',overview:'/docs#quickstart',agents:'/docs#quickstart',policies:'/docs#policies',activity:'/docs#submit',
  developers:'/docs#credentials',treasury:'/docs#submit',wallet:'/docs#wallet',scan:'/docs#preflight'
};
type Access={token:string;logout:()=>void};
export function Dashboard({page,wallet,children,workspace,supplier}:{workspace?:string;supplier?:string|null;page:Page;wallet:Wallet;children:(access:Access)=>ReactNode}){
  const noteHost=useRef<HTMLDivElement>(null);
  const [client,setClient]=useState<SupabaseClient>();
  const [session,setSession]=useState<Session|null>();
  const [mfa,setMfa]=useState(false);
  const [reset,setReset]=useState(false);
  const [checkFailed,setCheckFailed]=useState(false);
  const [local,setLocal]=useState(false);
  const [checked,setChecked]=useState('');
  const [linked,setLinked]=useState('');
  const [status,setStatus]=useState('Checking your session…');
  const [error,setError]=useState('');
  const [mode,setMode]=useState<'signin'|'signup'>('signin');
  const [busy,setBusy]=useState(false);
  const [open,toggle]=useState(false);
  const rail=useRef<HTMLElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    rail.current?.querySelector('button')?.focus();
    const desktop=matchMedia('(min-width:901px)');
    const close=()=>toggle(false);
    function outside(event:PointerEvent){
      if(!rail.current?.contains(event.target as Node))close();
    }
    function escape(event:KeyboardEvent){
      if(event.key==='Escape')close();
    }
    desktop.addEventListener('change',close);
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return ()=>{
      desktop.removeEventListener('change',close);
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',escape);
      trigger.current?.focus();
    };
  },[open]);
  const [retry,reload]=useState(0);
  const [message,setMessage]=useState('');
  const token=session?.access_token;
  useEffect(()=>{if(client&&session&&noteHost.current&&!local)mountNote(noteHost.current,client,session.user.id)},[client,session?.user.id,linked,checked,local,page,mfa,reset,status]);
  useEffect(()=>{
    sessionStorage.removeItem('veto.operator');
    let active=true;
    let stop=()=>{};
    fetch('/api/auth/config',{signal:AbortSignal.timeout(10000)}).then(r=>r.json()).then(({url,publishableKey,localPreview})=>{
      if(!active)return;
      setLocal(localPreview===true);
      const auth=createClient(url,publishableKey);
      setClient(auth);
      const {data}=auth.auth.onAuthStateChange((event,current)=>{
        if(!active)return;
        if(event==='PASSWORD_RECOVERY')setReset(true);
        if(!current){setMfa(false);setReset(false);setChecked('');setLinked('');setCheckFailed(false);setStatus('');}else if(event==='SIGNED_IN')setStatus('');
        setSession(current);
      });
      stop=()=>data.subscription.unsubscribe();
    }).catch(()=>{if(active){setStatus('');setError('Unable to load sign-in settings. Check the API and reload.');}});
    return ()=>{active=false;stop();};
  },[]);
  async function link(code?:string){
    const response=await fetch('/api/auth/link',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({code}),signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    if(data.mfa){setMfa(true);return false;}
    if(!response.ok)throw Error(data.error??'Unable to check access.');
    return data.linked;
  }
  useEffect(()=>{
    if(!token)return;
    let active=true;
    setCheckFailed(false);setStatus('Verifying operator access…');setError('');setMessage('');
    link().then(ok=>{if(active){setChecked(token);setLinked(ok?token:'');}})
      .catch(e=>{if(active){setChecked(token);setLinked('');setCheckFailed(true);setError(e.message);}}).finally(()=>{if(active)setStatus('');});
    return ()=>{active=false;};
  },[token,retry]);
  async function logout(){
    setStatus('Signing out…');setLinked('');setError('');setMessage('');setMode('signin');
    const result=await client?.auth.signOut({scope:'local'});
    setStatus('');
    if(result?.error)setError(result.error.message);
    else setSession(null);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!client||busy)return;
    const fields=new FormData(event.currentTarget);
    setBusy(true);setError('');setMessage('');
    try{
      if(token){
        if(await link(String(fields.get('code')).trim()))setLinked(token);
      }else{
        const email=String(fields.get('email')).trim(),password=String(fields.get('password'));
        const result=mode==='signup'?await client.auth.signUp({email,password,options:{emailRedirectTo:location.origin+'/dashboard'}})
          :await client.auth.signInWithPassword({email,password});
        if(result.error){
          if(result.error.code==='email_not_confirmed')throw Error('Open the confirmation email for '+email+' before signing in. Check spam if it is missing.');
          if(result.error.code==='invalid_credentials')throw Error('Check your email and password. If this is your first visit, choose Create account below.');
          throw result.error;
        }
        if(!result.data.session){setMessage('Open the confirmation email sent to '+email+'. Follow the link, then sign in here. Check your spam folder if it hasn’t arrived.');setMode('signin');}
      }
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function emailAction(action:'resend'|'reset'){
    const input=document.querySelector<HTMLInputElement>('input[name=email]');
    if(!input?.reportValidity()||!client)return;
    setBusy(true);setError('');setMessage('');
    try{
      const email=input.value.trim(),redirectTo=location.origin+'/dashboard';
      const result=action==='reset'?await client.auth.resetPasswordForEmail(email,{redirectTo}):await client.auth.resend({type:'signup',email,options:{emailRedirectTo:redirectTo}});
      if(result.error)throw result.error;
      setMessage('Check your inbox for the email link.');
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  if(reset&&client&&token)return <main><form className="panel scan-form" onSubmit={async e=>{
    e.preventDefault();
    const result=await client.auth.updateUser({password:String(new FormData(e.currentTarget).get('password'))});
    if(result.error)setError(result.error.message);else {setReset(false);await logout();}
  }}><h1>Reset password</h1><label>New password<input type="password" name="password" minLength={8} required autoComplete="new-password"/></label>
    <p role="alert">{error}</p><button className="primary">Save and sign in again</button></form></main>;
  if(mfa&&client&&token)return <Authenticator client={client} done={()=>{setMfa(false);reload(n=>n+1)}} logout={logout}/>;
  if(status||(token&&checked!==token))return <div className="session-loader" role="status" aria-live="polite">
    <img src="/veto.svg" width="48" height="44" alt="veto402"/><span>{status||'Opening your dashboard…'}</span>
  </div>;
  if(token&&checkFailed)return <div className="session-loader access-failure">
    <Brand/><h2>Couldn’t verify access</h2><p role="alert">{error}</p>
    <div className="actions"><button className="primary" onClick={()=>reload(n=>n+1)}>Retry access check</button>
    <button className="quiet" onClick={logout}>Sign out</button></div><a href="/docs#access">Access help</a>
  </div>;
  if(!token||linked!==token)return <div className="auth-screen">
    <div className="auth-graphic"><Brand/><Art/><p>Keep watch over every agent payment.</p></div>
    <div className="auth-body"><Brand/><div>
      <h1>{token?'Link your account':mode==='signup'?'Create account':'Sign in'}</h1>
        <p>{token?'Signed in as '+session?.user.email+'. Link this verified email to the treasury once. You can then manage agents, keys and spending limits.':
          mode==='signup'?'Use your work email. After you confirm it, you’ll need a workspace invitation to open the dashboard.':'Access your veto402 dashboard with your email and password.'}</p>
        {token&&<div className="code-help" id="code-help">
          <strong>Where do I get an invitation?</strong>
          {local?<p>In the veto402 project folder, open <code>data/local-operator.txt</code>. Copy the single line inside and paste it below. Keep this code private. Only the local owner should use this file. Other members need an invitation.</p>:
            <p>Ask the workspace owner for a one-time invitation. If you manage the server, use the value of <code>OPERATOR_TOKEN</code> or the contents of the file named by <code>OPERATOR_TOKEN_FILE</code>.</p>}
          <a href="/docs#access" target="_blank" rel="noreferrer">Access help and troubleshooting</a>
        </div>}
        {message&&<p role="status" className="notice">{message}</p>}
        {error&&<p role="alert" className="notice error">{error}</p>}
        {!client?<button className="quiet" onClick={()=>location.reload()}>Reload</button>:<form className="scan-form" onSubmit={submit}>
          {token?<label>Invitation or owner code<input name="code" aria-describedby="code-help" autoComplete="off" placeholder="Paste your code" type="password" required/></label>:<>
          <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@company.com" required/></label>
          <label>Password<input name="password" type="password" minLength={mode==='signup'?8:1} placeholder={mode==='signup'?'At least 8 characters':'Your password'} required autoComplete={mode==='signup'?'new-password':'current-password'}/></label></>}
          <button className="solid" disabled={busy}>{busy?'Please wait…':token?'Link account':mode==='signup'?'Create account':'Sign in'}<ArrowRight size={18}/></button>
        </form>}
        <div className="auth-links">{token?<><button onClick={logout}>Sign out</button></>:
          <button onClick={()=>{setMessage('');setError('');setMode(mode==='signup'?'signin':'signup');}}>{mode==='signup'?'Already registered? Sign in':'New to veto402? Create account'}</button>}
          {!token&&client&&<><button disabled={busy} onClick={()=>emailAction('reset')}>Forgot password?</button>
          <button disabled={busy} onClick={()=>emailAction('resend')}>Resend confirmation</button></>}
          {!token&&<a href="/docs#access">How dashboard access works</a>}<a href="/demo">Try the walkthrough without an account</a></div>
    </div></div>
  </div>;
  return <div className="console">
    <aside ref={rail} className={'rail '+(open?'is-open':'')}><div><Brand/><button className="mobile-menu" aria-label="Close navigation" onClick={()=>toggle(false)}><X/></button></div>
      <nav>{(Object.keys(pages) as Page[]).map(key=>{
        const [label,Icon]=pages[key];
        return <a key={key} href={key==='overview'?'/dashboard':'/dashboard/'+key} aria-current={key===page?'page':undefined}><Icon size={19}/>{label}</a>;
      })}</nav>
      <a href={help[page]}><BookOpen size={18}/>Page guide<ArrowUpRight size={15}/></a>
      <small>{workspace} · {wallet.sandbox?'Sandbox':'Treasury'}<br/>{wallet.treasuryId} · {supplier?<span title={supplier}>{supplier.slice(0,8)}…{supplier.slice(-5)}</span>:'No supplier'}<br/>{session.user.email}</small><button onClick={logout}><LogOut size={18}/>Sign out</button>
    </aside>
    <div className="workspace" inert={open}>
      <header><button ref={trigger} className="mobile-menu" aria-label="Open navigation" onClick={()=>toggle(true)}><Menu/></button>
        <span className="network">{wallet.network.name}{!wallet.network.testnet&&" · Mainnet"}</span>
        <button className="quiet" onClick={wallet.open}><WalletCards size={18}/>{wallet.label}</button>{wallet.modal}</header>
      <main>{page==='overview'&&!local&&<div ref={noteHost}/>}{page==='team'?<Team token={token}/>:children({token,logout})}{page==='overview'&&<Overview token={token}/> }</main>
    </div>
  </div>;
}

type Row={id:string;agentId?:string;createdAt:string;verdict:string|null;execution:string;payload:{value:string}};
type Registry={agents:{id:string;name:string;active:boolean;policy:{revision:number;treasuryCap:string|null}}[];keys:{agentId:string;lastUsedAt:string|null;revokedAt:string|null}[]};
function Overview({token}:{token:string}){
  const [state,setState]=useState<{registry:Registry;rows:Row[];count:number;updated:number;totals:{reason:string;count:number}[];alerts:{id:string;reason:string;deadline?:number}[]}>();
  const [error,setError]=useState('');
  const [tick,refresh]=useState(0);
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);
    Promise.all(['agents','activity','reviews'].map(async name=>{
      const r=await fetch('/api/operator/'+name,{headers:{authorization:'Bearer '+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
      if(!r.ok)throw Error('Could not load this workspace. Refresh or sign in again.');
      return r.json();
    })).then(([registry,rows,reviews])=>{
      if(controller.signal.aborted)return;
      setError('');
      setState({registry,rows,count:reviews.count,alerts:reviews.alerts??[],totals:reviews.totals??[],updated:Date.now()});
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);})
    .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[token,tick]);
  useEffect(()=>{
    const visible=()=>{if(!document.hidden)refresh(n=>n+1);};
    const timer=window.setInterval(visible,30000);
    document.addEventListener('visibilitychange',visible);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  },[]);
  const rows=state?.rows??[], agents=state?.registry.agents??[];
  const active=agents.filter(a=>a.active).length;
  const reviews=state?.count??0;
  return <><header className="page-title"><div><h1>Overview</h1><p>Manage agent access and track {rows.length===100?'the latest 100':'recent'} paid checks. You only need a wallet to move funds or review a request.</p></div>
    <button className="quiet" disabled={busy} onClick={()=>refresh(t=>t+1)}><RefreshCw size={16}/>{busy?'Loading…':'Refresh'}</button></header>
    {error&&<p className="notice error" role="alert">{error} {state&&'Showing the last successful update.'}</p>}
    {state&&<>
      <div className="review-sync"><span>{error?'Last available':'Updated'} {new Date(state.updated).toLocaleTimeString()}</span>
        <a href="/dashboard/activity">All activity <ArrowUpRight size={15}/></a></div>
      {state.alerts.length>0&&<section className="priority-board" aria-label="Payment alerts">
        <h2>Needs attention</h2>
        <ul>{state.totals.map(t=><li key={t.reason}><b>{t.count}</b> {t.reason}</li>)}</ul>
        {state.alerts.map(a=><a key={a.id} href={'/dashboard/scan/'+a.id}>
          <span>{a.reason}</span>
          <small>{a.deadline?new Date(a.deadline).toLocaleString():''}</small>
          <code>{a.id.slice(0,8)}</code><ArrowUpRight size={16}/>
        </a>)}
        {state.totals.reduce((sum,t)=>sum+t.count,0)>state.alerts.length&&<p>Showing the first {state.alerts.length} by priority. Counts include the entire queue.</p>}
      </section>}
      {reviews>0&&<p className="notice review-prompt"><strong>{reviews} {reviews===1?'payment needs':'payments need'} owner review.</strong> <a href="/dashboard/treasury">Open the review queue</a></p>}
      <section className="stats">{[['Active agents',active,'agents'],['Checks cleared',rows.filter(r=>r.verdict==='cleared').length,'activity'],['Awaiting review',reviews,'treasury'],['Blocked',rows.filter(r=>r.verdict==='blocked').length,'activity']].map(([label,value,path])=>
        <a key={label} href={'/dashboard/'+path}>{label}<strong>{value}<ArrowUpRight size={20}/></strong></a>)}</section>
      <div className="scan-grid overview-grid"><section className="panel recent"><div className="panel-head"><h2>Recent checks</h2><a href="/dashboard/activity">View all</a></div>
        {rows.length?rows.slice(0,8).map(r=><a className="check-row" key={r.id} href={'/dashboard/scan/'+r.id}>
          <div><b>{agents.find(a=>a.id===r.agentId)?.name??'Public check'}</b><small>{new Date(r.createdAt).toLocaleString()}</small></div>
          <span>{formatEther(BigInt(r.payload.value))} ETH</span><span className={'status '+r.verdict}>{r.verdict??'Pending'}</span></a>):
          <div className="empty"><ScanLine size={32}/><h3>No paid checks yet</h3><p>Free simulations don’t appear here. Run one to see how a payment would be handled before paying any fees.</p><a className="quiet" href="/dashboard/scan">Try a free simulation</a></div>}
      </section>
      <Setup registry={state.registry}/></div>
    </>}
  </>;
}

function Setup({registry}:{registry:Registry}){
  const [selection,select]=useState('');
  const {agents,keys}=registry;
  const agent=agents.find(a=>a.id===selection)??agents.find(a=>a.active)??agents[0];
  const query=agent?'?agent='+agent.id:'';
  const live=keys.filter(k=>k.agentId===agent?.id&&!k.revokedAt);
  const limits=!!agent?.policy.revision;
  const steps=[
    {title:'Register an agent',href:'/dashboard/agents',done:!!agent,detail:'Choose a name for the program that will request payments. You can set limits before connecting it.'},
    {title:'Set spending limits',href:'/dashboard/policies'+query,done:limits,detail:'Review the default limits and save a policy for this agent. Keep automated submission off while testing.'},
    {title:'Issue an API key',href:'/dashboard/developers'+query,done:live.length>0,detail:'Create a key for this agent. Save it on the server that runs your program.'},
    {title:'Connect your backend',href:'/docs#quickstart',done:live.some(k=>k.lastUsedAt),detail:'Run the SDK example with your key, then refresh this page. A successful API request confirms the connection.'}
  ];
  const next=steps.find(step=>!step.done);
  const paused=agent&&!agent.active;
  const missing=agent&&!agent.policy.treasuryCap;
  return <aside className="panel tasks">
    <h2>{!agent?'Connect your first agent':paused?'Agent paused':next?'Continue setup':'Agent connected'}</h2>
    {!!agent&&<label className="agent-select">Agent<select value={agent.id} onChange={e=>select(e.target.value)}>{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
    <p>{paused?'Resume this agent before using its keys.':missing?'Ask the server administrator to configure the treasury cap before setting limits.':next?.detail??'Your agent has used its key. Simulate a supplier payment to check the current limits.'}</p>
    {paused?<a href="/dashboard/agents">Manage paused agents<ChevronRight size={16}/></a>:
      steps.map((step,index)=><a key={step.title} href={step.href} aria-current={step===next?'step':undefined}>
        {step.done?<CheckCircle2 aria-label="Complete" size={18}/>:<span>{index+1}</span>}{step.title}<ChevronRight size={16}/></a>)}
    {agent&&!paused&&<a href={'/dashboard/scan'+query}>Simulate this agent’s payment<ArrowRight size={16}/></a>}
  </aside>;
}
