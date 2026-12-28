import {useEffect,useState,type FormEvent,type ReactNode} from 'react';
import {createClient,type SupabaseClient,type Session} from '@supabase/supabase-js';
import {Activity,ArrowRight,ArrowUpRight,BookOpen,Bot,CheckCircle2,ChevronRight,KeyRound,Landmark,LayoutDashboard,LogOut,Menu,RefreshCw,ScanLine,SlidersHorizontal,WalletCards,X} from 'lucide-react';
import {Brand,Art} from './public';
import type {Wallet} from './wallet';
import {formatEther} from 'viem';

const pages={
  overview:['Overview',LayoutDashboard],agents:['Agents',Bot],policies:['Policies',SlidersHorizontal],
  activity:['Activity',Activity],treasury:['Treasury',Landmark],scan:['Check payment',ScanLine],
  developers:['Developers',KeyRound],wallet:['Wallet',WalletCards]
} as const;
export type Page=keyof typeof pages;
type Access={token:string;logout:()=>void};
export function Dashboard({page,wallet,children}:{page:Page;wallet:Wallet;children:(access:Access)=>ReactNode}){
  const [client,setClient]=useState<SupabaseClient>();
  const [session,setSession]=useState<Session|null>();
  const [linked,setLinked]=useState('');
  const [status,setStatus]=useState('Checking your session…');
  const [error,setError]=useState('');
  const [mode,setMode]=useState<'signin'|'signup'>('signin');
  const [busy,setBusy]=useState(false);
  const [open,toggle]=useState(false);
  const [retry,reload]=useState(0);
  const [message,setMessage]=useState('');
  const token=session?.access_token;
  useEffect(()=>{
    sessionStorage.removeItem('veto.operator');
    let active=true;
    let stop=()=>{};
    fetch('/api/auth/config',{signal:AbortSignal.timeout(10000)}).then(r=>r.json()).then(({url,publishableKey})=>{
      if(!active)return;
      const auth=createClient(url,publishableKey);
      setClient(auth);
      const {data}=auth.auth.onAuthStateChange((event,current)=>{
        if(!active)return;
        if(!current){setLinked('');setStatus('');}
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
    if(!response.ok)throw Error(data.error??'Unable to check access.');
    return data.linked;
  }
  useEffect(()=>{
    if(!token)return;
    let active=true;
    setStatus('Verifying operator access…');setError('');setMessage('');
    link().then(ok=>{if(active)setLinked(ok?token:'');})
      .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setStatus('');});
    return ()=>{active=false;};
  },[token,retry]);
  async function logout(){
    setLinked('');setError('');setMessage('');setMode('signin');
    const result=await client?.auth.signOut({scope:'local'});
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
        if(result.error)throw result.error;
        if(!result.data.session){setMessage('Check your inbox for the confirmation link, then sign in.');setMode('signin');}
      }
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  if(!token||linked!==token)return <div className="auth-screen">
    <div className="auth-graphic"><Brand/><Art/><p>Keep watch over every agent payment.</p></div>
    <div className="auth-body"><Brand/><div>
      <h1>{token?'Link your account':mode==='signup'?'Create account':'Sign in'}</h1>
      {status?<p role="status">{status}</p>:<>
        <p>{token?'Signed in as '+session?.user.email+'. Enter your team’s operator code once to access this treasury.':
          mode==='signup'?'Verify your email, then link your team’s operator code.':'Access your veto402 dashboard with your email and password.'}</p>
        {message&&<p role="status" className="notice">{message}</p>}
        {error&&<p role="alert" className="notice error">{error}</p>}
        {!client?<button className="quiet" onClick={()=>location.reload()}>Reload</button>:<form className="scan-form" onSubmit={submit}>
          {token?<label>Operator code<input name="code" autoComplete="off" type="password" required/></label>:<>
          <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@company.com" required/></label>
          <label>Password<input name="password" type="password" minLength={mode==='signup'?8:1} placeholder={mode==='signup'?'At least 8 characters':'Your password'} required autoComplete={mode==='signup'?'new-password':'current-password'}/></label></>}
          <button className="solid" disabled={busy}>{busy?'Please wait…':token?'Link account':mode==='signup'?'Create account':'Sign in'}<ArrowRight size={18}/></button>
        </form>}
        <div className="auth-links">{token?<><button onClick={logout}>Sign out</button>{error&&<button onClick={()=>reload(n=>n+1)}>Retry access check</button>}</>:
          <button onClick={()=>{setMessage('');setError('');setMode(mode==='signup'?'signin':'signup');}}>{mode==='signup'?'Already registered? Sign in':'New to veto402? Create account'}</button>}
          <a href="/docs">Read the docs</a></div>
      </>}
    </div></div>
  </div>;
  return <div className="console">
    <aside className={'rail '+(open?'is-open':'')}><div><Brand/><button className="mobile-menu" aria-label="Close navigation" onClick={()=>toggle(false)}><X/></button></div>
      <nav>{(Object.keys(pages) as Page[]).map(key=>{
        const [label,Icon]=pages[key];
        return <a key={key} href={key==='overview'?'/dashboard':'/dashboard/'+key} aria-current={key===page?'page':undefined}><Icon size={19}/>{label}</a>;
      })}</nav>
      <a href="/docs"><BookOpen size={18}/>Documentation<ArrowUpRight size={15}/></a>
      <small>{session.user.email}</small><button onClick={logout}><LogOut size={18}/>Sign out</button>
    </aside>
    <div className="workspace">
      <header><button className="mobile-menu" aria-label="Open navigation" onClick={()=>toggle(true)}><Menu/></button>
        <span className="network">Base Sepolia</span>
        <button className="quiet" onClick={wallet.open}><WalletCards size={18}/>{wallet.label}</button>{wallet.modal}</header>
      <main>{page==='overview'?<Overview token={token}/>:children({token,logout})}</main>
    </div>
  </div>;
}

type Row={id:string;agentId?:string;createdAt:string;verdict:string|null;execution:string;payload:{value:string}};
type Registry={agents:{id:string;name:string;active:boolean}[];keys:{revokedAt:string|null}[]};
function Overview({token}:{token:string}){
  const [state,setState]=useState<{registry:Registry;rows:Row[]}>();
  const [error,setError]=useState('');
  const [tick,refresh]=useState(0);
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);setError('');
    Promise.all(['agents','activity'].map(async name=>{
      const r=await fetch('/api/operator/'+name,{headers:{authorization:'Bearer '+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
      if(!r.ok)throw Error('Could not load this workspace. Refresh or sign in again.');
      return r.json();
    })).then(([registry,rows])=>setState({registry,rows})).catch(e=>{if(!controller.signal.aborted)setError(e.message);})
    .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[token,tick]);
  const rows=state?.rows??[], agents=state?.registry.agents??[];
  const active=agents.filter(a=>a.active).length;
  const reviews=rows.filter(r=>r.execution==='awaiting review').length;
  return <><header className="page-title"><div><h1>Overview</h1><p>Agent access and the latest {rows.length||''} payment checks across your treasury.</p></div>
    <button className="quiet" disabled={busy} onClick={()=>refresh(t=>t+1)}><RefreshCw size={16}/>{busy?'Loading…':'Refresh'}</button></header>
    {error&&<p className="notice error">{error}</p>}
    {state&&<>
      <section className="stats">{[['Active agents',active,'agents'],['Checks cleared',rows.filter(r=>r.verdict==='cleared').length,'activity'],['Awaiting review',reviews,'treasury'],['Blocked',rows.filter(r=>r.verdict==='blocked').length,'activity']].map(([label,value,path])=>
        <a key={label} href={'/dashboard/'+path}>{label}<strong>{value}<ArrowUpRight size={20}/></strong></a>)}</section>
      <div className="scan-grid"><section className="panel recent"><div className="panel-head"><h2>Recent checks</h2><a href="/dashboard/activity">View all</a></div>
        {rows.length?rows.slice(0,8).map(r=><a className="check-row" key={r.id} href={'/dashboard/scan/'+r.id}>
          <div><b>{agents.find(a=>a.id===r.agentId)?.name??'Public check'}</b><small>{new Date(r.createdAt).toLocaleString()}</small></div>
          <span>{formatEther(BigInt(r.payload.value))} ETH</span><span className={'status '+r.verdict}>{r.verdict??'Pending'}</span></a>):
          <div className="empty"><ScanLine size={32}/><h3>No paid checks yet</h3><p>Once your agent buys its first check, you’ll see the decision and payment status here.</p><a className="quiet" href="/dashboard/scan">Check a payment</a></div>}
      </section>
      <aside className="panel tasks"><h2>{agents.length?'Operator tools':'Connect your first agent'}</h2>
        {([['Register an agent','agents',!!agents.length],['Set spending limits','policies',false],['Issue an API key','developers',state.registry.keys.some(k=>!k.revokedAt)],['Run a free preflight','docs',false]] as const).map(([title,path,done])=>
          <a href={path==='docs'?'/docs#preflight':'/dashboard/'+path} key={path}>{done?<CheckCircle2 size={18}/>:null}{title}<ChevronRight size={16}/></a>)}
      </aside></div>
    </>}
  </>;
}
