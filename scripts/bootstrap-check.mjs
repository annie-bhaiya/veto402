import {Veto402} from '../sdk/dist/index.js';
import {createClient} from '@supabase/supabase-js';
const url=new URL(process.argv[2]);
if(url.protocol!=='https:'||url.origin!==process.env.VETO_STAGING_ORIGIN)throw Error('Select the approved HTTPS staging origin');
const api=url.origin+'/api';
const get=async path=>(await fetch(api+path,{signal:AbortSignal.timeout(10000),redirect:'error'})).json();
const config=await get('/config');
if(!config.sandbox||config.acceptsPayments||config.chainId!==84532)throw Error('Expected an isolated sandbox');
const auth=await get('/auth/config');
if(auth.url!==process.env.SUPABASE_URL)throw Error('Unexpected identity provider');
const client=createClient(auth.url,auth.publishableKey,{auth:{persistSession:false,autoRefreshToken:false}});
const result=await client.auth.signInWithPassword({email:process.env.VETO_SYNTHETIC_EMAIL,password:process.env.VETO_SYNTHETIC_PASSWORD});
if(result.error||!result.data.session)throw Error('Synthetic sign-in failed');
try{
  const sdk=new Veto402({baseUrl:api,apiKey:process.env.VETO_API_KEY});
  const {account,chainId,target,calldata}=await sdk.me();
  const check=await sdk.preflight({account,chainId,target,calldata,value:'1'});
  if(check.route==='blocked')throw Error('Synthetic preflight unexpectedly blocked');
  console.log('Password authentication and free preflight succeeded');
}finally{await client.auth.signOut({scope:'local'});}
