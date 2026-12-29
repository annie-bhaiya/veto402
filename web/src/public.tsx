import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowRight,ArrowUpRight,BookOpen,Check,CircleCheck,Clock,CircleSlash,ChevronRight,Code2,Copy,Menu,ShieldCheck,X} from 'lucide-react';

export function Brand(){
  return <a className="wordmark" href="/" aria-label="veto402 home"><svg viewBox="0 0 44 40" aria-hidden="true">
    <path fill="#ff5c16" d="M0 2h13l9 18L31 2h13L22 40Z"/><path fill="#be3600" d="M0 2l22 18v20Z"/><path fill="#ff914f" d="M22 20 44 2H31Z"/>
  </svg>veto402</a>;
}
export function PublicHeader(){
  const [open,toggle]=useState(false);
  const menu=useRef<HTMLButtonElement>(null);
  const header=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!open)return;
    header.current?.querySelector<HTMLElement>('.public-links a')?.focus();
    function dismiss(e:Event){
      if(!header.current?.contains(e.target as Node))toggle(false);
    }
    function escape(e:KeyboardEvent){
      if(e.key==='Escape'){toggle(false);menu.current?.focus();}
    }
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('focusin',dismiss);
      document.removeEventListener('keydown',escape);
    };
  },[open]);
  return <header ref={header} className="public-header"><div className="wrap"><Brand/>
    <div id="public-links" onClick={()=>toggle(false)} className={'public-links '+(open?'expanded':'')}>
      <a href="/#product">How it works</a><a href="/#developers">Developers</a>
      <a href="/docs">Docs</a><a href="/demo">Live demo <ArrowUpRight size={15}/></a>
    </div>
    <a className="solid" href="/dashboard">Dashboard <ArrowUpRight size={18}/></a>
    <button ref={menu} aria-controls="public-links" aria-label="Navigation" aria-expanded={open} onClick={()=>toggle(!open)} className="mobile-menu">{open?<X/>:<Menu/>}</button>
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
  const Verdict=[CircleCheck,Clock,CircleSlash][example];
  return <div className="public"><PublicHeader/>
    <main className="landing">
      <section className="hero wrap">
        <div><h1>Let agents pay.<br/>Stay in <span>control.<svg viewBox="0 0 310 23" preserveAspectRatio="none" aria-hidden="true"><path d="M2 20Q124 -8 308 10Q191 7 3 23Z" fill="#ff5c16"/></svg></span></h1>
          <p>Set spending limits for AI agents, review risky payments, and block unauthorized transfers before they leave your treasury.</p>
          <div className="cta"><a className="solid" href="/dashboard">Open dashboard <ArrowRight size={20}/></a><a className="outline" href="/docs"><BookOpen size={18}/> Read the docs</a></div>
        </div>
        <Art/>
      </section>
      <div className="protocols"><div className="wrap"><span>Mainnets & testnets</span>
        <b><i className="base-mark"/>Ethereum + L2s</b><b><i className="h-mark">ℏ</i>Hedera</b><b><Code2/>x402</b><b><ShieldCheck/>MCP</b></div></div>
      <section id="product" className="split wrap"><div><h2>One policy.<br/>Three outcomes.</h2>
        <p>Try a sample supplier payment. This example allows up to 0.005 ETH automatically and requires review up to 0.01 ETH.</p>
        <a href="/demo">Open the walkthrough <ArrowRight size={18}/></a></div>
        <div className="decision"><small>Example payment · Base Sepolia</small>
          <div className="choices" data-choice={example}>{examples.map((entry,i)=><button key={entry[0]} aria-pressed={example===i} onClick={()=>set(i)}>{entry[1]}</button>)}</div>
          <div aria-live="polite"><div className="outcome" key={example}><h3><Verdict aria-hidden="true"/>{examples[example][0]}</h3><p>{examples[example][2]}</p></div></div>
        </div>
      </section>
      <section id="developers"><div className="split wrap"><div><h2>Connect your agent.</h2><p>Read the policy from your backend with our Node.js SDK, or connect an MCP client to check a payment without spending HBAR.</p>
        <a className="solid" href="/docs#quickstart">Start building <ArrowRight size={18}/></a></div><Code>{start}</Code></div></section>
    </main>
    <div className="wrap end"><Brand/><a href="/docs">Documentation</a><a href="/dashboard">Dashboard</a></div></div>;
}

const topics=[['access','Dashboard access'],['quickstart','Quickstart'],['credentials','Keys & credentials'],['wallet','Wallet & networks'],['policies','Payment policies'],['preflight','Free preflight'],['paid','Paid checks'],['submit','Execution & review'],['mcp','MCP server'],['api','API reference']];
export function Docs(){
  const [active,setActive]=useState('');
  useEffect(()=>{
    const sections=topics.map(([id])=>document.getElementById(id));
    function update(){
      const current=sections.filter(section=>section&&section.getBoundingClientRect().top<=100).pop();
      setActive(current?.id??'');
    }
    update();
    window.addEventListener('scroll',update,{passive:true});
    return ()=>window.removeEventListener('scroll',update);
  },[]);
  return <div className="public"><PublicHeader/><main className="wrap docs">
    <aside><h3>Documentation</h3>{topics.map(([id,title])=><a key={id} aria-current={active===id?'location':undefined} href={'#'+id}>{title}<ChevronRight size={15}/></a>)}</aside>
    <article><h1>Developer docs</h1><p>Connect an AI agent to a governed ETH treasury. Start with a free simulation, then add paid checks and optional execution.</p>
      <Topic id="access">
        <p>Exploring? <a href="/demo">Try the walkthrough</a> with example funds. To manage a treasury, <a href="/dashboard">create an account</a>, confirm your email, then sign in and enter your invitation code.</p>
        <h3>How do I join a workspace?</h3>
        <p>Ask the owner for a single-use invitation. Enter it after confirming your email and signing in. Codes expire in 24 hours. Keep them private.</p>
        <p>Owners invite and remove members. Administrators manage policy and paid keys. Developers manage agents and simulation keys. Operators can simulate and assign follow-ups. Approvers can coordinate reviews. Auditors can read administrative history. Only owners and approvers may initiate a dashboard review. The authorized treasury wallet signs the decision.</p>
        <p><strong>Local preview.</strong> Run <code>npm run dashboard:local</code> in the repository. Open <code>data/local-operator.txt</code> there and copy the single line. For Windows PowerShell, run this from the project folder to copy it without printing it.</p>
        <Code>{'Get-Content -Raw data/local-operator.txt | Set-Clipboard'}</Code>
        <p><strong>Self-hosted.</strong> Use the value of <code>OPERATOR_TOKEN</code> or the contents of the file referenced by <code>OPERATOR_TOKEN_FILE</code>. If neither exists, the administrator must configure a random secret of at least 32 bytes and restart the API.</p>
        <p>If the code fails, check you’re on the right deployment and ask whether the code changed. A rotated code requires linking again. Email confirmation links only verify your email.</p>
      </Topic>
      <Topic id="quickstart"><ol>
        <li><a href="/dashboard/agents">Register an agent</a> using a name you choose for your program.</li>
        <li><a href="/dashboard/policies">Save its limits</a>. Leave automation off for your first test.</li>
        <li><a href="/dashboard/scan">Simulate a payment</a> for free. Select the agent, keep the approved supplier and try 1 wei.</li>
        <li>To connect your program, <a href="/dashboard/developers">create an API key</a> and store it on its server as <code>VETO_API_KEY</code>.</li>
      </ol>
        <p>Install the SDK archive from this repository using Node.js 24. The registry package with the same name is unrelated. Run the first two commands in the repository and install the package in your agent project.</p>
        <Code>{'npm ci\nnpm pack ./sdk\n# In your agent project\nnpm install /path/to/veto402-sdk-0.3.0.tgz'}</Code>
        <p>Save this example as <code>check.mjs</code> in your agent project. Set the key in your server environment, then run <code>node check.mjs</code>. Your agent’s policy should print in the terminal.</p><Code>{start}</Code><p>Keep the credential out of prompts and browser code. To rotate it, verify the replacement with <code>me()</code> before revoking the old key.</p></Topic>
      <Topic id="credentials">
        <p><strong>Agent API key.</strong> In Developers, select the agent, choose a label like “Staging server” and click Create API key. Copy the full value immediately. If you lose it, create a replacement and revoke the old one.</p>
        <p><strong>API base URL.</strong> Use this address for the SDK or <code>VETO_BASE_URL</code> on your MCP server. A localhost URL works only on the machine running the dashboard.</p>
        <Code>{location.origin+'/api'}</Code>
        <p><strong>Agent ID.</strong> Copy the ID under the agent name on the Agents page. The SDK finds the agent from its key.</p>
        <p><strong>Check reference.</strong> The paid scan returns a 32-character <code>scan.id</code>. You can also open <a href="/dashboard/activity">Activity</a> and copy a full result link. A transaction hash identifies a network transfer instead.</p>
      </Topic>
      <Topic id="wallet"><p>Open <a href="/dashboard/wallet">Wallet</a>, choose a network and connect your browser wallet. Approve the network switch in your wallet. Receive shows your public address. Send transfers the selected network’s native coin directly. Switching networks does not move funds.</p>
      <p>Choose a testnet first and request test coins from your team or a faucet for that chain. On mainnet you spend real funds. Fund treasury is available only on the configured payout chain.</p>
      <p>Governed ETH payments support Ethereum, Base, Arbitrum One and OP Mainnet, plus their Sepolia testnets. Personal transfers also support Polygon, BNB Smart Chain, Avalanche, Linea, Scroll and Unichain with their testnets.</p>
      <p>Check <a href="/api/config">this deployment’s settings</a> for chainId and network. SDK examples default to Base Sepolia and Hedera Testnet. Copy the matching snippet from <a href="/dashboard/developers">Developer tools</a> or pass both fields to each SDK client. For example, use <code>chainId: 421614, network: 'hedera:testnet'</code> for Arbitrum Sepolia. Mainnet access requires <code>allowMainnet: true</code>.</p></Topic>
      <Topic id="policies"><p>Ask the treasury administrator for the addresses deployed on the payout chain. The API reads <code>TREASURY_ACCOUNT</code> (team account), <code>TREASURY_TARGET</code> (payout contract), <code>TREASURY_RECIPIENT</code> (supplier), and <code>TREASURY_CAP_WEI</code> (contract limit). These values come from the deployment, not your personal wallet.</p><p>Open Policies and set a maximum per payment, a rolling 24-hour budget and the amount above which the owner must review. All amounts are decimal strings in wei. A review threshold of zero requires approval for every payment.</p>
      <p>Pending transfers and outstanding reviews reserve budget. Saving new limits invalidates earlier unsubmitted checks. The fixed supplier and on-chain cap still apply.</p></Topic>
      <Topic id="preflight"><p>Open <a href="/dashboard/scan">Check payment</a> for a browser simulation. To test the SDK instead, append this to the quickstart example to simulate a one-wei payment. Inspect the checks and route. A simulation never authorizes a transfer.</p><Code>{preview}</Code></Topic>
      <Topic id="paid"><p>A check buys a WETH market observation, payment simulation and decision record. The service checks whether data arrived. It does not score its text or guarantee a safe payout. The check fee is separate from ETH and gas. Use a key with buy permission.</p><p>A configured broker charges an HBAR fee on the configured Hedera network through x402. Use a separate ECDSA payer and pin the broker ID and maximum fee. Persist one UUID per proposal and reuse it on retries. The local preview disables paid checks.</p>
        <p>Get <code>PAYER_HEDERA_ACCOUNT</code> and its ECDSA key from a dedicated funded account on that network. Ask the operator for <code>BROKER_HEDERA_ACCOUNT</code> and verify it independently. Set <code>MAX_SCAN_FEE_TINYBARS</code> to your own fee ceiling. One HBAR equals 100,000,000 tinybars.</p>
        <p>Generate <code>PROPOSAL_UUID</code> once with <code>crypto.randomUUID()</code>, store it with the proposal, and pass that same value each time you retry. The example uses the payment from the free preflight above.</p>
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
      <Topic id="submit"><p>Use a key with buy and execute permissions. Enable automated submission for the agent and run <code>npm run worker</code> with the signing credentials and shared database. Verify the amount and recipient, then check the audit and expiry. A cleared request can move ETH. A review request needs the owner’s wallet in Treasury.</p>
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
      <Topic id="api"><p><a href="/openapi.json">Download the developer API contract (OpenAPI 3.1)</a></p><p>Use a bearer agent key. Prefix these paths with <code>/api</code> on the dashboard host.</p>
        {['GET /developer/me','POST /developer/preflight','POST /scan','GET /scans/:id','POST /developer/executions/:id'].map((path,i)=><p key={path}><code>{path}</code><br/>{['Agent identity, spending policy and route.','Simulate the supplied payment.','Request an x402 check with an Idempotency-Key header.','Read a scan belonging to this agent.','Queue an audited payment using the original key and digest.'][i]}</p>)}</Topic>
    </article>
  </main></div>;
}
function Topic({id,children}:{id:string;children:ReactNode}){
  return <section id={id}><h2>{topics.find(topic=>topic[0]===id)?.[1]}</h2>{children}</section>;
}
