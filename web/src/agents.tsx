import {Policies,type Policy} from './policies';
import {useEffect,useState,type FormEvent} from 'react';

type Agent={policy:Policy;id:string;name:string;active:boolean;createdAt:string};
type Key={id:string;agentId:string;name:string;prefix:string;createdAt:string;lastUsedAt:string|null;revokedAt:string|null};
type Registry={agents:Agent[];keys:Key[]};
const date=(value:string)=>new Date(value).toLocaleString();
const snippet=`import { Veto402 } from '@veto402/sdk';

const veto = new Veto402({
  baseUrl: "${location.origin}/api",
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

export function Agents({token,developers,policies,lock}:{policies:boolean;token:string;developers:boolean;lock:()=>void}){
  const [data,setData]=useState<Registry>();
  const [selected,select]=useState(new URLSearchParams(location.search).get('agent')??'');
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [secret,setSecret]=useState('');
  const [copied,setCopied]=useState('');
  const [confirm,setConfirm]=useState('');
  const [notice,setNotice]=useState('');
  const agent=data?.agents.find(item=>item.id===selected)??data?.agents[0];
  const keys=data?.keys.filter(key=>key.agentId===agent?.id)??[];
  const live=keys.filter(k=>!k.revokedAt);
  async function request(path:string,method='GET',body?:object){
    const response=await fetch('/api/operator/'+path,{method,headers:{authorization:'Bearer '+token,
      ...(body?{'content-type':'application/json'}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
    if(response.status===401){lock();throw Error('Operator access expired.');}
    const value=await response.json();
    if(!response.ok)throw Error(value.error??'Request failed.');
    return value;
  }
  async function update(action?:()=>Promise<void>){
    setBusy(true);setError('');setNotice('');setConfirm('');
    try{
      if(action)await action();
      setData(await request('agents'));
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  useEffect(()=>{void update();},[]);
  function create(event:FormEvent){
    event.preventDefault();
    if(!name.trim()||busy||secret)return;
    void update(async()=>{
      if(developers&&agent){
        const result=await request('agents/'+agent.id+'/keys','POST',{name});
        setSecret(result.secret);setCopied('');
      }else if(!developers){
        const created=await request('agents','POST',{name});
        select(created.id);setNotice('Registered '+created.name+'. Create a key to connect its backend.');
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
      <input value={name} required maxLength={64} autoComplete="off" disabled={busy||!!secret}
        placeholder={developers?'Staging server':'Procurement agent'} onChange={e=>setName(e.target.value)}/></label>
    <button className="primary" disabled={busy||!!secret||!name.trim()}>{developers?'Create API key':'Register agent'}</button>
  </form>;
  return <>
    <header className="page-title"><div><h1>{policies?'Agent policies':developers?'Developer API keys':'AI agents'}</h1>
      <p>{policies?'Set payment limits and execution permissions for each agent.':developers?'Manage server credentials for payment checks. Keys cannot sign or approve payments.':
        'Register software agents and manage their access to Base Sepolia payment checks.'}</p></div>
      <div className="actions"><button className="quiet" disabled={busy} onClick={()=>update()}>Refresh</button>
      <button className="quiet" onClick={lock}>Lock this view</button></div></header>
    {error&&<p role="alert" className="notice error">{error}</p>}
    {notice&&<p role="status" className="notice">{notice}</p>}
    {!data&&busy&&<p role="status">Loading agents…</p>}
    {data&&<div className="scan-grid registry">
      <section className="panel">
        <div className="panel-head"><h2>{policies?'Payment limits':developers?'API keys':'Registered agents'}</h2>
          <span className="chain-chip">{policies?(agent?.policy.automation?'Automation enabled':'Manual submission'):developers?live.length+' active keys':data.agents.length+' registered'}</span></div>
        {developers||policies?agent?<><label className="agent-select">Agent
          <select disabled={busy||!!secret} value={agent.id} onChange={e=>{select(e.target.value);setConfirm('');setName('');setError('');}}>
            {data.agents.map(a=><option value={a.id} key={a.id}>{a.name}{a.active?'':' (paused)'}</option>)}</select></label>
          <small>Agent ID · <code>{agent.id}</code></small>
          {policies?<Policies key={agent.id+':'+agent.policy.revision} policy={agent.policy} busy={busy}
            save={draft=>update(async()=>{
              await request('agents/'+agent.id+'/policy','PUT',draft);
              setNotice('Policy saved for '+agent.name+'. Run new checks before submitting payments.');
            })}/>:<>
          {agent.active?form:<p className="notice">All keys are paused. <a href="/agents">Resume the agent</a> to restore access.</p>}
          {secret&&<div className="notice reveal" role="status"><strong>Save this key now</strong>
            <p>It appears only once. Store it as VETO_API_KEY on your server.</p><code>{secret}</code>
            <div className="actions"><button className="primary" onClick={()=>copy(secret)}>{copied==='key'?'Copied':'Copy key'}</button>
            <button className="quiet" onClick={()=>setSecret('')}>Hide key</button></div></div>}
          {!keys.length&&<p>No keys issued for this agent yet.</p>}
          {keys.map(key=><article className="agent-row" key={key.id}>
            <div><h3>{key.name}</h3><code>{key.prefix}…</code>
              <small>Created {date(key.createdAt)}</small>
              <small>{key.revokedAt?'Revoked '+date(key.revokedAt):key.lastUsedAt?'Last used '+date(key.lastUsedAt):'Never used'}</small></div>
            {!key.revokedAt&&(confirm===key.id?<div><p>Revoke permanently?</p><div className="actions">
              <button className="quiet danger" disabled={busy} onClick={()=>update(async()=>{
                await request('keys/'+key.id,'DELETE');setNotice('Key revoked.');
              })}>Confirm revoke</button><button className="quiet" onClick={()=>setConfirm('')}>Cancel</button></div></div>:
              <button className="quiet danger" disabled={busy||!!secret} onClick={()=>setConfirm(key.id)}>Revoke</button>)}
          </article>)}
        </>}</>:<p><a href="/agents">Register an agent</a> to get started.</p>:
        <>{form}
          {!agent&&<div className="empty"><h3>No agents yet</h3><p>Give your first agent a recognizable name, then issue its API key.</p></div>}
          {data.agents.map(a=><article key={a.id} className="agent-row">
            <div><h3>{a.name}</h3><code>{a.id}</code><small>{a.active?'Active':'Paused'} · {data.keys.filter(k=>k.agentId===a.id&&!k.revokedAt).length} unrevoked keys</small></div>
            <div className="actions"><a className="quiet" href={'/developers?agent='+a.id}>Manage keys</a><a className="quiet" href={'/policies?agent='+a.id}>Policy</a>
              <button className="quiet" disabled={busy} onClick={()=>update(async()=>{
                await request('agents/'+a.id,'PATCH',{active:!a.active});
                setNotice(a.name+(a.active?' paused. New authenticated requests are disabled.':' resumed.'));
              })}>{a.active?'Pause':'Resume'}</button></div>
          </article>)}</>}
      </section>
      {policies?<aside className="panel context-panel"><h2>How submission works</h2>
        <p>Limits apply to this agent at the broker and worker. Treasury rules still apply on Base Sepolia.</p>
        <p>Saving a policy invalidates previous checks that have not been submitted. Pending transfers and on-chain reviews continue.</p>
        <h3>Automated submission</h3>
        <p>Run <code>npm run worker</code> in the signing environment. Use the SDK or MCP to request execution after a paid check and audit. A scan alone never queues a payment.</p>
        <a className="quiet" href="/activity">View payment activity</a></aside>:developers?<aside className="panel quote"><div className="panel-head"><h2>Node.js SDK</h2>
        <button className="quiet" onClick={()=>copy(snippet)}>{copied==='code'?'Copied':'Copy code'}</button></div>
        <p>From the veto402 repository, build and install locally with Node 24.</p>
        <pre>npm run build:sdk{'\n'}npm pack ./sdk</pre>
        <p>Install the generated .tgz in your agent project with npm install.</p>
        <p>Verify the key and simulate a 1 wei payout for free.</p><pre>{snippet}</pre>
        <p>Paid scans require a separate Hedera Testnet payer. See sdk/README.md for setup.</p>
        <h3>MCP server</h3><p>After building the API, run this command from the repository through your MCP client.</p>
        <pre>node dist/scripts/mcp.js</pre><p>Set VETO_BASE_URL and VETO_API_KEY in the client environment. Tools start in read-only mode.</p></aside>:
      <aside className="panel context-panel"><h2>Connect an agent</h2>
        <ol className="next-steps">{[['Register a name','Each agent shares this deployment’s treasury policy.'],
          ['Create an API key','Keep it on your server. Issue separate keys for different environments.'],
          ['Run a preflight','Check the configured payout route without paying a fee.']].map(([title,body],i)=>
          <li key={title}><span>{i+1}</span><div><strong>{title}</strong><p>{body}</p></div></li>)}</ol>
        <a className="quiet" href="/developers">Open developer tools →</a>
        <p>Pausing blocks this agent’s API keys. Existing checks continue, and on-chain permissions stay unchanged.</p></aside>}
    </div>}
  </>;
}
