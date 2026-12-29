import {performance} from 'node:perf_hooks';
import {ScanStore} from '../dist/api/store.js';
import {settings} from '../dist/api/config.js';
import {migrate} from '../dist/api/operations.js';
import {policyFor} from '../dist/api/policy.js';
const store=new ScanStore(':memory:');
try{
  migrate(store);
  const config=settings();
  const db=store.db;
  const insert=db.prepare('INSERT INTO scans VALUES(?,?,?,NULL,?)');
  db.exec('BEGIN');
  for(let i=0;i<10000;i++){
    const id='example-'+i;
    insert.run(id,id,'fixture',JSON.stringify({id,agentId:'agent-'+(i%20),execution:i%3===0?'executed':'awaiting review',
      completedAt:new Date().toISOString(),payload:{value:'1'}}));
  }
  db.exec('COMMIT');
  function measure(fn){
    const runs=Array.from({length:100},(_,i)=>{const start=performance.now();fn(i);return performance.now()-start;}).sort((a,b)=>a-b);
    return {medianMs:runs[49].toFixed(2),p95Ms:runs[94].toFixed(2)};
  }
  console.log({rows:10000,agents:20,policy:measure(i=>policyFor(store,config,'agent-'+(i%20))),reviewBatch:measure(()=>store.batch('review'))});
}finally{store.close();}
