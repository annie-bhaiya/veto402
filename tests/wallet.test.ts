import test from 'node:test';
import assert from 'node:assert/strict';
import {submit,chainId,type Provider} from '../web/src/transaction.js';

const from='0x'+'a'.repeat(40),to='0x'+'b'.repeat(40);
const hash='0x'+'c'.repeat(64);
function wallet(change?:'account'|'network'|'revert') {
  let simulated=false;
  const sends:unknown[]=[];
  const provider:Provider={async request({method,params}){
    switch(method){
      case 'eth_accounts':return [simulated&&change==='account'?to:from];
      case 'eth_chainId':return simulated&&change==='network'?'0x1':chainId;
      case 'eth_call':
        if(change==='revert')throw Error('Reverted');
        simulated=true;
        return '0x';
      case 'eth_sendTransaction':
        assert.ok(simulated);
        sends.push(params?.[0]);
        return hash;
      default:throw Error(method);
    }
  }};
  return {provider,sends};
}

test('wallet submits exactly the reviewed Base Sepolia transfer',async()=>{
  const {provider,sends}=wallet();
  assert.equal(await submit(provider,from,to,{value:'0x1'}),hash);
  assert.deepEqual(sends,[{from,to,chainId,value:'0x1'}]);
});
for(const change of ['account','network','revert'] as const){
  test('wallet stops before signature on '+change,async()=>{
    const {provider,sends}=wallet(change);
    await assert.rejects(submit(provider,from,to,{data:'0x1234'}),/changed|Reverted/);
    assert.deepEqual(sends,[]);
  });
}
