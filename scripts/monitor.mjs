import assert from 'node:assert/strict';
const origin=new URL(process.argv[2]??'http://localhost:8088');
if(origin.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(origin.hostname))throw Error('Use HTTPS');
const token=process.env.VETO_MONITOR_SESSION;
if(!token)throw Error('Provide a short-lived auditor session via VETO_MONITOR_SESSION');
const res=await fetch(new URL('/api/operator/status',origin),{
  headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)});
assert.equal(res.status,200,'Operator monitor unavailable');
const report=await res.json();
const problems=[];
if(report.overdueReviews)problems.push('Overdue owner follow-up');
if(report.recentPolicyChanges)problems.push('Review recent policy changes');
const reviews=await fetch(new URL('/api/operator/reviews',origin),{
  headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(8000)});
assert.equal(reviews.status,200,'Review monitor unavailable');
const reviewReport=await reviews.json();
for(const alert of reviewReport.totals??reviewReport.alerts??[]){
  if(typeof alert.reason==='string'&&!problems.includes(alert.reason))problems.push(alert.reason);
}
if(process.env.VETO_MIN_TREASURY_WEI||process.env.VETO_MIN_BROKER_TINYBARS){
  const config=await fetch(new URL('/api/config',origin),{redirect:'error',signal:AbortSignal.timeout(8000)}).then(r=>r.json());
  if(process.env.VETO_MIN_TREASURY_WEI){
    const {createPublicClient,http}=await import('viem');
    if(!process.env.EVM_RPC_URL?.startsWith('https://')||!config.account)throw Error('Configure a treasury and private HTTPS RPC');
    const client=createPublicClient({transport:http(process.env.EVM_RPC_URL,{timeout:7000,retryCount:0})});
    assert.equal(await client.getChainId(),config.chainId);
    const balance=await client.getBalance({address:config.account});
    if(balance<BigInt(process.env.VETO_MIN_TREASURY_WEI))problems.push('Treasury ETH below threshold');
  }
  if(process.env.VETO_MIN_BROKER_TINYBARS){
    if(!config.broker||!process.env.HEDERA_MIRROR_URL?.startsWith('https://'))throw Error('Configure broker and network-specific HTTPS mirror');
    const endpoint=new URL('/api/v1/accounts/'+config.broker,process.env.HEDERA_MIRROR_URL);
    const account=await fetch(endpoint,{redirect:'error',signal:AbortSignal.timeout(8000)}).then(r=>r.json());
    if(!Number.isSafeInteger(account.balance?.balance))throw Error('Mirror balance unavailable');
    if(BigInt(account.balance.balance)<BigInt(process.env.VETO_MIN_BROKER_TINYBARS))problems.push('Broker HBAR below threshold');
  }
}
if(report.overdue)problems.push('Unreconciled charges');
if(!report.paused.signing&&(!report.worker||Date.now()-report.worker>120000))problems.push('Worker heartbeat missing');
if(report.queue.some(q=>q.state==='unsubmitted'&&q.oldest&&Date.now()-Date.parse(q.oldest)>90000))problems.push('Queue exceeds 90 seconds');
console.log(JSON.stringify({workspace:report.workspace,build:report.buildId,problems}));
if(problems.length)process.exitCode=1;
