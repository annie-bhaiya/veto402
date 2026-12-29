import {Policies,type Policy} from './policies';
import {useEffect,useRef,useState,type FormEvent} from 'react';

type Agent={policy:Policy;id:string;name:string;active:boolean;createdAt:string};
type Key={scopes:string;feeBudget:string|null;expiresAt:string|null;id:string;agentId:string;name:string;prefix:string;createdAt:string;lastUsedAt:string|null;revokedAt:string|null};
type Registry={agents:Agent[];keys:Key[];proposals?:{agentId:string;author:string;expires:number;draft:object}[]};
const date=(value:string)=>new Date(value).toLocaleString();
const example=(chainId:number,network:string,live:boolean)=>`import { Veto402 } from '@veto402/sdk';

const veto = new Veto402({
  baseUrl: "${location.origin}/api",
  chainId: ${chainId}, network: "${network}",
  allowMainnet: ${live?"process.env.VETO_ALLOW_MAINNET === 'true'":"false"},
  apiKey: process.env.VETO_API_KEY
});

const agent = await veto.me();
console.log(agent.name, agent.id);

if (agent.account && agent.target) {
  const { chainId, account, target, calldata } = agent;
  const check = await veto.preflight({
    chainId, account, target, calldata, value: "1"
  });
  console.log(check.route, check.checks);
}`;

export function Agents({token,developers,policies,lock,chainId,feeNetwork,live}:{chainId:number;feeNetwork:string;live:boolean;policies:boolean;token:string;developers:boolean;lock:()=>void}){
  const snippet=example(chainId,feeNetwork,live);
  const guidance=useRef<HTMLDivElement>(null);
  const [data,setData]=useState<Registry>();
  const [selected,select]=useState(new URLSearchParams(location.search).get('agent')??'');
  const [level,chooseLevel]=useState('read,simulate');
  const [budget,setBudget]=useState('');
  const [days,lifetime]=useState(90);
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [secret,setSecret]=useState('');
  const [copied,setCopied]=useState('');
  const [confirm,setConfirm]=useState('');
  const [follow,setFollow]=useState(false);
  const [notice,setNotice]=useState('');
  const agent=data?.agents.find(item=>item.id===selected)??data?.agents[0];
  const keys=data?.keys.filter(key=>key.agentId===agent?.id)??[];
  const activeKeys=keys.filter(k=>!k.revokedAt&&(!k.expiresAt||Date.parse(k.expiresAt)>Date.now()));
  async function request(path:string,method='GET',body?:object,approve=false){
    const response=await fetch('/api/operator/'+path,{method,headers:{authorization:'Bearer '+token,...(approve?{'X-Approve-Policy':'true'}:{}),
      ...(body?{'content-type':'application/json'}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
    if(response.status===401){lock();throw Error('Operator access expired.');}
    const value=await response.json();
    if(!response.ok)throw Error(value.error??'Request failed.');
    return value;
  }
  async function update(action?:()=>Promise<void>){
    setFollow(false);setBusy(true);setError('');setNotice('');setConfirm('');
    try{
      if(action)await action();
      setData(await request('agents'));
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  useEffect(()=>{void update();},[]);
  useEffect(()=>{
    if(!busy&&(error||notice||secret))guidance.current?.focus();
  },[busy,error,notice,secret]);
  function create(event:FormEvent){
    event.preventDefault();
    if(!name.trim()||busy||secret)return;
    void update(async()=>{
      if(developers&&agent){
        const result=await request('agents/'+agent.id+'/keys','POST',{name,scopes:level.split(','),days,feeBudget:budget||undefined});
        setSecret(result.secret);setCopied('');
      }else if(!developers){
        const created=await request('agents','POST',{name});
        select(created.id);setFollow(true);setNotice(created.name+' is registered. Review the spending limits before connecting it.');
      }
      setName('');
    });
  }
  async function copy(text:string){
    try{await navigator.clipboard.writeText(text);setCopied(text===secret?'key':'code');}
    catch{setError('Select the text and copy it manually.');}
  }
  const form=<form className="agent-form" onSubmit={create}>
    <label>{developers?'Key label':'Agent name'}
      <small>{developers?'Choose a label so you can identify this key later, such as the server or environment.':'Give your program a unique name. You can connect its code after registration.'}</small>
      <input value={name} required maxLength={64} autoComplete="off" disabled={busy||!!secret}
        placeholder={developers?'Staging server':'Procurement agent'} onChange={e=>setName(e.target.value)}/></label>
    {developers&&<div className="key-options"><label>Permissions<select value={level} onChange={e=>chooseLevel(e.target.value)}>
      <option value="read">Read only</option><option value="read,simulate">Read and simulate</option>
      <option value="read,simulate,buy">Also buy checks</option><option value="read,simulate,buy,execute">Also request execution</option>
    </select></label>{level.includes('buy')&&<label>Daily fee limit (tinybars)<input inputMode="numeric" pattern="[1-9][0-9]{0,18}" placeholder="Default 100 checks" value={budget} onChange={e=>setBudget(e.target.value)}/></label>}<label>Expires in<select value={days} onChange={e=>lifetime(Number(e.target.value))}>{[1,7,30,90,365].map(n=><option key={n} value={n}>{n} days</option>)}</select></label></div>}
    <button className="primary" disabled={busy||!!secret||!name.trim()}>{developers?'Create API key':'Register agent'}</button>
  </form>;
  return <>
    <header className="page-title"><div><h1>{policies?'Agent policies':developers?'Developer API keys':'AI agents'}</h1>
      <p>{policies?'Set payment limits and execution permissions for each agent.':developers?'Choose the minimum permissions needed by each agent. Execution requires a permitted key and an enabled policy. Only the owner can approve a review.':
        'Register software agents and manage their access to treasury payment checks.'}</p></div>
      <div className="actions"><button className="quiet" disabled={busy} onClick={()=>update()}>Refresh</button>
      </div></header>
    {error&&<div ref={guidance} tabIndex={-1} role="alert" className="notice error">{error}</div>}
    {!error&&notice&&<div ref={guidance} tabIndex={-1} role="status" className="notice follow">{notice}
      {follow&&agent&&(developers?<a className="primary" href="/docs#quickstart">Connect your backend</a>:!policies?<a className="primary" href={'/dashboard/policies?agent='+agent.id}>Review limits</a>:
        !agent.active?<a href="/dashboard/agents">Resume agent</a>:activeKeys.length?<a className="primary" href={'/dashboard/scan?agent='+agent.id}>Simulate payment</a>:
        <a className="primary" href={'/dashboard/developers?agent='+agent.id}>Create an API key</a>)}</div>}
    {!data&&busy&&<p role="status">Loading agents…</p>}
    {data&&<div className="scan-grid registry">
      <section className="panel">
        <div className="panel-head"><h2>{policies?'Payment limits':developers?'API keys':'Registered agents'}</h2>
          <span className="chain-chip">{policies?(agent?.policy.automation?'Automation enabled':'Manual submission'):developers?activeKeys.length+(agent?.active?' active':' paused')+(activeKeys.length===1?' key':' keys'):data.agents.length+' registered'}</span></div>
        {developers||policies?agent?<><label className="agent-select">Agent
          <select disabled={busy||!!secret} value={agent.id} onChange={e=>{select(e.target.value);setConfirm('');setName('');setError('');setNotice('');setFollow(false);history.replaceState(null,'','?agent='+e.target.value);}}>
            {data.agents.map(a=><option value={a.id} key={a.id}>{a.name}{a.active?'':' (paused)'}</option>)}</select></label>
          <small>Agent ID · <code>{agent.id}</code></small>
          {policies&&data?.proposals?.filter(p=>p.agentId===agent.id).map(p=><div className="notice" key={p.agentId}>
            <strong>Independent approval required</strong>
            <p>Proposed by {p.author}. Expires {date(new Date(p.expires).toISOString())}. Amounts are in wei.</p>
            <p><code>{JSON.stringify(p.draft)}</code></p>
            <button disabled={busy} className="quiet" onClick={()=>{if(window.confirm('Approve this exact policy and invalidate older unsubmitted checks?'))void update(async()=>{
              await request('agents/'+agent.id+'/policy','PUT',p.draft,true);setNotice('Policy approved.');
            })}}>Approve these limits</button>
          </div>)}
          {policies?<Policies key={agent.id+':'+agent.policy.revision} policy={agent.policy} busy={busy}
            save={draft=>update(async()=>{
              const saved=await request('agents/'+agent.id+'/policy','PUT',draft);
              if(saved.pending){setNotice('Proposal recorded. A different administrator must approve it within 24 hours.');return;}
              setFollow(true);setNotice('Policy saved for '+agent.name+'. Previously unsubmitted payments need a new check.');
            })}/>:<>
          {agent.active?form:<p className="notice">All keys are paused. <a href="/dashboard/agents">Resume the agent</a> to restore access.</p>}
          {secret&&<div ref={error?undefined:guidance} tabIndex={-1} className="notice reveal" role="status"><strong>Save this key now</strong>
            <p>Copy this key before leaving. Store it as <code>VETO_API_KEY</code> on your agent’s server. Keep it out of browser code and chat prompts.</p><code>{secret}</code>
            <div className="actions"><button className="primary" onClick={()=>copy(secret)}>{copied==='key'?'Copied':'Copy key'}</button>
            <button className="quiet" onClick={()=>{setSecret('');setFollow(true);setNotice('Run the connection example with your saved key, then refresh to see when it was last used.');}}>I’ve saved it</button></div></div>}
          {!secret&&keys.length>0&&<p>Only the prefix is shown. Lost the key? Create a replacement, update your server, then revoke the old one. <a href="/docs#credentials">Key setup guide</a></p>}
          {keys.map(key=><article className="agent-row" key={key.id}>
            <div><h3>{key.name}</h3><code>{key.prefix}…</code>
              <small>Created {date(key.createdAt)}</small>
              <small>{key.scopes}{key.scopes.includes('buy')&&key.feeBudget?' · '+key.feeBudget+' tinybars/day':''} · {key.expiresAt?'Expires '+date(key.expiresAt):'Legacy key, rotate soon'}</small><small>{key.revokedAt?'Revoked '+date(key.revokedAt):key.lastUsedAt?'Last used '+date(key.lastUsedAt):'Never used'}</small></div>
            {!key.revokedAt&&(confirm===key.id?<div><p>Revoke permanently? This stops requests using this key.</p><div className="actions">
              <button className="quiet danger" disabled={busy} onClick={()=>update(async()=>{
                await request('keys/'+key.id,'DELETE');setNotice('Key revoked.');
              })}>Confirm revoke</button><button className="quiet" onClick={()=>setConfirm('')}>Cancel</button></div></div>:
              <button className="quiet danger" disabled={busy||!!secret} onClick={()=>setConfirm(key.id)}>Revoke</button>)}
          </article>)}
        </>}</>:<p><a href="/dashboard/agents">Register an agent</a> to get started.</p>:
        <>{form}
          {!agent&&<div className="empty"><h3>No agents yet</h3><p>Registration gives your agent an ID. You’ll choose how much it can spend next.</p></div>}
          {data.agents.map(a=><article key={a.id} className="agent-row">
            <div><h3>{a.name}</h3><code>{a.id}</code><small>{a.active?'Active':'Paused'} · {data.keys.filter(k=>k.agentId===a.id&&!k.revokedAt).length} unrevoked keys</small></div>
            <div className="actions"><a className="quiet" href={'/dashboard/policies?agent='+a.id}>Edit limits</a><a className="quiet" href={'/dashboard/developers?agent='+a.id}>Manage keys</a>
              {a.active&&<a className="quiet" href={'/dashboard/scan?agent='+a.id}>Simulate</a>}
              <button className="quiet" disabled={busy} onClick={()=>update(async()=>{
                await request('agents/'+a.id,'PATCH',{active:!a.active});
                setNotice(a.name+(a.active?' paused. New authenticated requests are disabled.':' resumed.'));
              })}>{a.active?'Pause':'Resume'}</button></div>
          </article>)}</>}
      </section>
      {policies?<aside className="panel context-panel"><h2>What these limits do</h2>
        <p>Start with the suggested values. Lower them if this agent needs less access. The treasury still enforces its own limits.</p>
        <p>Saving a policy invalidates previous checks that have not been submitted. Pending transfers and on-chain reviews continue.</p>
        <h3>Automated submission</h3>
        <p>Leave this off for simulations. To automate submissions, a server administrator must run <code>npm run worker</code> in the signing environment. Use the SDK or MCP to request execution after a paid check and audit. A scan alone never queues a payment.</p>
        <a className="quiet" href="/docs#submit">Execution setup guide</a></aside>:developers?<aside className="panel quote"><div className="panel-head"><h2>Node.js SDK</h2>
        <button className="quiet" onClick={()=>copy(snippet)}>{copied==='code'?'Copied':'Copy code'}</button></div>
        <p>From the veto402 repository, build and install locally with Node 24.</p>
        <pre>npm run build:sdk{'\n'}npm pack ./sdk</pre>
        <p>Install the generated .tgz in your agent project with npm install.</p>
        <p>Save the example as check.mjs in your agent project. Run node check.mjs with VETO_API_KEY set. {live&&'This deployment also requires VETO_ALLOW_MAINNET=true.'} It prints the agent name and checks a 1 wei payment for free.</p><pre>{snippet}</pre>
        <p>Paid scans require a separate payer on {feeNetwork}. <a href="/docs#paid">Set up paid checks</a>.</p>
        <h3>MCP server</h3><p>After building the API, run this command from the repository through your MCP client.</p>
        <pre>node dist/scripts/mcp.js</pre><p>Use <code>{location.origin}/api</code> for VETO_BASE_URL and the key above for VETO_API_KEY. <a href="/docs#mcp">See MCP setup</a>.</p></aside>:
      <aside className="panel context-panel"><h2>Connect an agent</h2>
        <ol className="next-steps">{[['Register a name','Each agent shares this deployment’s treasury policy.'],
          ['Save a policy','Choose a payment limit, a daily budget and when the owner must review.'],
          ['Connect your server','Create an API key in Developers and use it to run a free simulation.']].map(([title,body],i)=>
          <li key={title}><span>{i+1}</span><div><strong>{title}</strong><p>{body}</p></div></li>)}</ol>
        <a className="quiet" href="/dashboard/developers">Open developer tools →</a>
        <p>Pausing blocks this agent’s API keys. Existing checks continue, and on-chain permissions stay unchanged.</p></aside>}
    </div>}
  </>;
}
