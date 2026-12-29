import {Veto402} from '../sdk/dist/index.js';
const client=new Veto402({baseUrl:process.env.VETO_BASE_URL??'http://127.0.0.1:5183/api',apiKey:process.env.VETO_API_KEY});
const {account,target,calldata,chainId}=await client.me();
if(!account||!target)throw Error('Missing treasury');
for(const value of ['1','5001','10001']){
  const result=await client.preflight({account,target,calldata,chainId,value});
  console.log(value,result.route,result.simulation);
}
