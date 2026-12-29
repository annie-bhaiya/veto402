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
if(report.overdue)problems.push('Unreconciled charges');
if(!report.paused.signing&&(!report.worker||Date.now()-report.worker>120000))problems.push('Worker heartbeat missing');
if(report.queue.some(q=>q.state==='unsubmitted'&&q.oldest&&Date.now()-Date.parse(q.oldest)>90000))problems.push('Queue exceeds 90 seconds');
console.log(JSON.stringify({workspace:report.workspace,build:report.buildId,problems}));
if(problems.length)process.exitCode=1;
