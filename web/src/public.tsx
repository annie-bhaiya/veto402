import {useState,type ReactNode} from 'react';
import {ArrowRight,ArrowUpRight,BookOpen,Check,ChevronRight,Code2,Copy,Menu,ShieldCheck,X} from 'lucide-react';

export function Brand(){
  return <a className="wordmark" href="/" aria-label="veto402 home"><svg viewBox="0 0 44 40" aria-hidden="true">
    <path fill="#ff5c16" d="M0 2h13l9 18L31 2h13L22 40Z"/><path fill="#be3600" d="M0 2l22 18v20Z"/><path fill="#ff914f" d="M22 20 44 2H31Z"/>
  </svg>veto402</a>;
}
export function PublicHeader(){
  const [open,toggle]=useState(false);
  return <header className="public-header"><div className="wrap"><Brand/>
    <div className={'public-links '+(open?'expanded':'')}>
      <a href="/#product">How it works</a><a href="/#developers">Developers</a>
      <a href="/docs">Docs</a><a href="/demo">Live demo <ArrowUpRight size={15}/></a>
    </div>
    <a className="solid" href="/dashboard">Dashboard <ArrowUpRight size={18}/></a>
    <button aria-label="Navigation" aria-expanded={open} onClick={()=>toggle(!open)} className="mobile-menu">{open?<X/>:<Menu/>}</button>
  </div></header>;
}
export function Art(){
  return <div className="art" aria-hidden="true"><div className="star"/><img fetchPriority="high" src="/watchdog.png" alt=""/></div>;
}
export function Code({children}:{children:string}){
  const [label,set]=useState('Copy');
  return <div className="sample-code"><button onClick={async()=>{
    try{await navigator.clipboard.writeText(children);set('Copied');}catch{set('Select code manually');}
    setTimeout(()=>set('Copy'),2000);
  }}>{label==='Copied'?<Check size={15}/>:<Copy size={15}/>}{label}</button>
  <pre><code>{children}</code></pre></div>;
}
const start=`import { Veto402 } from '@veto402/sdk';

const veto = new Veto402({
  baseUrl: '${location.origin}/api',
  apiKey: process.env.VETO_API_KEY
});

const agent = await veto.me();
console.log(agent.policy);`;
const preview=`const { account, target, calldata, chainId } = agent;
if (!account || !target) throw Error('Missing treasury');

const payment = {
  account, target, calldata, chainId, value: '1'
};
const result = await veto.preflight(payment);
console.log(result.route, result.checks);`;
const examples=[
  ['Cleared','0.002 ETH','The supplier is approved and the amount is within the automatic limit. The agent can request execution.'],
  ['Owner review','0.008 ETH','This payment exceeds the automatic limit. The treasury owner must review the request after the waiting period.'],
  ['Blocked','0.025 ETH','The amount exceeds the per-payment maximum. The worker will not submit it.']
];
export function Landing(){
  const [example,set]=useState(0);
  return <div className="public"><PublicHeader/>
    <main className="landing">
      <section className="hero wrap">
        <div><h1>Let agents pay.<br/>Stay in <span>control.<svg viewBox="0 0 310 23" preserveAspectRatio="none" aria-hidden="true"><path d="M2 20Q124 -8 308 10Q191 7 3 23Z" fill="#ff5c16"/></svg></span></h1>
          <p>Set spending limits for AI agents, review risky payments, and block unauthorized transfers before they leave your treasury.</p>
          <div className="cta"><a className="solid" href="/dashboard">Get started <ArrowRight size={20}/></a><a className="outline" href="/docs"><BookOpen size={18}/> Read the docs</a></div>
        </div>
        <Art/>
      </section>
      <div className="protocols"><div className="wrap"><span>Built for test networks</span>
        <b><i className="base-mark"/>Base Sepolia</b><b><i className="h-mark">ℏ</i>Hedera Testnet</b><b><Code2/>x402</b><b><ShieldCheck/>MCP</b></div></div>
      <section id="product" className="split wrap"><div><h2>One policy.<br/>Three outcomes.</h2>
        <p>Try a sample supplier payment. This example allows up to 0.005 ETH automatically and requires review up to 0.01 ETH.</p>
        <a href="/demo">Open the walkthrough <ArrowRight size={18}/></a></div>
        <div className="decision"><small>Example payment · Base Sepolia</small>
          <div className="choices">{examples.map((entry,i)=><button key={entry[0]} aria-pressed={example===i} onClick={()=>set(i)}>{entry[1]}</button>)}</div>
          <div aria-live="polite"><h3>{examples[example][0]}</h3><p>{examples[example][2]}</p></div>
        </div>
      </section>
      <section id="developers"><div className="split wrap"><div><h2>Connect your agent.</h2><p>Read the policy from your backend with our Node.js SDK, or connect an MCP client to check a payment without spending HBAR.</p>
        <a className="solid" href="/docs#quickstart">Start building <ArrowRight size={18}/></a></div><Code>{start}</Code></div></section>
    </main>
    <div className="wrap end"><Brand/><a href="/docs">Documentation</a><a href="/dashboard">Dashboard</a></div></div>;
}

const topics=[['quickstart','Quickstart'],['policies','Payment policies'],['preflight','Free preflight'],['paid','Paid checks'],['submit','Execution & review'],['mcp','MCP server'],['api','API reference']];
export function Docs(){
  return <div className="public"><PublicHeader/><main className="wrap docs">
    <aside><h3>Documentation</h3>{topics.map(([id,title])=><a key={id} href={'#'+id}>{title}<ChevronRight size={15}/></a>)}</aside>
    <article><h1>Developer docs</h1><p>Connect an AI agent to a governed Base Sepolia treasury. Start with a free simulation, then add paid checks and optional execution.</p>
      <Topic id="quickstart"><p>Sign in to the <a href="/dashboard">dashboard</a>, confirm your email, and link your operator code. Register an agent under Agents. In Developers, issue a key and save it on your server as <code>VETO_API_KEY</code>.</p>
        <p>Install the SDK archive from the veto402 repository using Node.js 24. Run the first two commands in the repository and install the package in your agent project.</p>
        <Code>{'npm ci\nnpm pack ./sdk\n# In your agent project\nnpm install /path/to/veto402-sdk-0.2.0.tgz'}</Code>
        <Code>{start}</Code><p>Keep the credential out of prompts and browser code. To rotate it, verify the replacement with <code>me()</code> before revoking the old key.</p></Topic>
      <Topic id="policies"><p>Open Policies and set a maximum per payment, a rolling 24-hour budget and the amount above which the owner must review. All amounts are decimal strings in wei. A review threshold of zero requires approval for every payment.</p>
      <p>Pending transfers and outstanding reviews reserve budget. Saving new limits invalidates earlier unsubmitted checks. The fixed supplier and on-chain cap still apply.</p></Topic>
      <Topic id="preflight"><p>Continue the quickstart to simulate a one-wei payment. Inspect the checks and route. A simulation never authorizes a transfer.</p><Code>{preview}</Code></Topic>
      <Topic id="paid"><p>A configured broker charges a Hedera Testnet fee through x402. Use a separate ECDSA payer and pin the broker ID and maximum fee. Persist one UUID per proposal and reuse it on retries. The local preview disables paid checks.</p>
        <Code>{`const paid = new Veto402({
  baseUrl: '${location.origin}/api',
  apiKey: process.env.VETO_API_KEY,
  payer: {
    account: process.env.PAYER_HEDERA_ACCOUNT,
    privateKey: process.env.PAYER_HEDERA_KEY,
    broker: process.env.BROKER_HEDERA_ACCOUNT,
    maxTinybars: process.env.MAX_SCAN_FEE_TINYBARS
  }
});
const scan = await paid.scan(payment, process.env.PROPOSAL_UUID);
const verdict = await paid.waitForVerdict(scan.id);`}</Code></Topic>
      <Topic id="submit"><p>Enable automated submission for the agent and run <code>npm run worker</code> with the signing credentials and shared database. Verify the amount and recipient, then check the audit and expiry. A cleared request can move test ETH. A review request needs the owner’s wallet in Treasury.</p>
        <Code>{`const current = await paid.getScan(scan.id);
if (current.auditStatus === 'published' &&
    ['cleared', 'review'].includes(current.verdict) &&
    current.digest === scan.digest &&
    Date.parse(current.clearanceExpiresAt) > Date.now() + 20000) {
  await paid.requestExecution(current.id, current.digest);
}`}</Code>
        <p>Poll <code>getScan</code> for the final execution state, queue errors and receipts. Never retry an uncertain transfer as a new payment.</p></Topic>
      <Topic id="mcp"><p>Run <code>npm run build:api</code>. Configure your stdio client with the absolute script path and supply the key through its secret environment.</p>
        <Code>{JSON.stringify({mcpServers:{veto402:{command:'node',args:['/path/to/veto402/dist/scripts/mcp.js'],env:{VETO_BASE_URL:location.origin+'/api',VETO_API_KEY:'<agent key>'}}}},null,2)}</Code>
        <p>The default tools are <code>get_spending_limits</code>, <code>check_transaction</code> and <code>get_payment_status</code>. Set <code>VETO_MCP_PAID=true</code> with the payer variables above to enable <code>purchase_scan</code>. Set <code>VETO_MCP_EXECUTION=true</code> for <code>request_execution</code>.</p></Topic>
      <Topic id="api"><p>Use a bearer agent key. Prefix these paths with <code>/api</code> on the dashboard host.</p>
        {['GET /developer/me','POST /developer/preflight','POST /scan','GET /scans/:id','POST /developer/executions/:id'].map((path,i)=><p key={path}><code>{path}</code><br/>{['Agent identity, spending policy and route.','Simulate the supplied payment.','Request an x402 check with an Idempotency-Key header.','Read a scan belonging to this agent.','Queue an audited payment using the original key and digest.'][i]}</p>)}</Topic>
    </article>
  </main></div>;
}
function Topic({id,children}:{id:string;children:ReactNode}){
  return <section id={id}><h2>{topics.find(topic=>topic[0]===id)?.[1]}</h2>{children}</section>;
}
