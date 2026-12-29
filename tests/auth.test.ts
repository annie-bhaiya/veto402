import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {buildApp} from '../api/app.js';
import {settings} from '../api/config.js';
import {ScanStore} from '../api/store.js';

test('operator login distinguishes an auth outage from a rejected session and recovers on retry',async t=>{
  const store=new ScanStore(':memory:');
  const operator='operator code for in-memory test only';
  const {app}=buildApp({...settings(),operator},store);
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();store.close();});
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const request=globalThis.fetch;
  let mode='offline';
  t.mock.method(globalThis,'fetch',async ()=>{
    if(mode==='offline')throw new TypeError('fetch failed');
    if(mode==='expired')return Response.json({message:'Expired'},{status:401});
    return Response.json({id:'alice',email_confirmed_at:mode==='confirmed'?'2026-01-01T00:00:00Z':null});
  });
  const link=(code?:string)=>request('http://127.0.0.1:'+address.port+'/auth/link',{
    method:'POST',headers:{authorization:'Bearer test.session.token','content-type':'application/json'},
    body:JSON.stringify({code})
  });
  assert.equal((await link(operator)).status,503);
  mode='expired';
  assert.equal((await link(operator)).status,401);
  mode='unconfirmed';
  assert.equal((await link(operator)).status,401);
  mode='confirmed';
  assert.deepEqual(await (await link()).json(),{linked:false});
  assert.deepEqual(await (await link(operator)).json(),{linked:true});
  mode='offline';
  assert.equal((await link()).status,503);
  mode='confirmed';
  assert.deepEqual(await (await link()).json(),{linked:true});
});
