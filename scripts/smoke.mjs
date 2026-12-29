import assert from 'node:assert/strict';
const origin=new URL(process.argv[2]??'http://127.0.0.1:8088');
async function get(path){
  const response=await fetch(new URL(path,origin),{signal:AbortSignal.timeout(15000),redirect:'error'});
  assert.equal(response.status,200,path);
  if(!path.startsWith('/api/')){assert.match(await response.text(),/id="root"/);return;}
  assert.equal(response.headers.get('x-api-version'),'1');
  if(process.env.VETO_BUILD_ID)assert.equal(response.headers.get('x-build-id'),process.env.VETO_BUILD_ID);
  return response.json();
}
for(const path of ['/','/docs','/dashboard','/dashboard/team','/dashboard/activity','/demo','/api/ready','/api/health'])await get(path);
const contract=await fetch(new URL('/openapi.json',origin),{signal:AbortSignal.timeout(10000)}).then(r=>r.json());
assert.ok(contract.paths['/developer/preflight']?.post);
const auth=await get('/api/auth/config');
assert.ok(auth.url&&auth.publishableKey);
const config=await get('/api/config');
assert.ok(config.chainId&&config.network);
if(config.sandbox)assert.equal(config.acceptsPayments,false);
console.log('Verified routes and configuration',origin.origin,config.chainId,config.network);
