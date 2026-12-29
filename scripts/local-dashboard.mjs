// Loopback-only registration and SDK development, isolated from paid worker state.
import {randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {parseEnv} from 'node:util';

if(process.env.VETO_STAGE==='production')throw Error('Local preview cannot run as production');
const settings=existsSync('.env')?parseEnv(readFileSync('.env','utf8')):{};
for(const key of Object.keys(settings)){
  if(key.startsWith('TREASURY_')||['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','VETO_MFA','VETO_CHAIN_ID','VETO_HEDERA_NETWORK','EVM_RPC_URL','VETO_ALLOW_MAINNET','BASE_SEPOLIA_RPC_URL','SCAN_FEE_TINYBARS'].includes(key))process.env[key]=settings[key];
}
const {selected}=await import('../dist/api/networks.js');
if(selected.live)throw Error('Local preview requires test networks. Use npm run sandbox for isolated fixtures.');
mkdirSync('data',{recursive:true});
const tokenFile='data/local-operator.txt';
if(!existsSync(tokenFile))writeFileSync(tokenFile,randomBytes(32).toString('base64url'),{mode:0o600,flag:'wx'});
for(const name of ['BROKER_HEDERA_ACCOUNT','BROKER_HEDERA_KEY','BROKER_HEDERA_KEY_FILE','OPERATOR_TOKEN','CLEARANCE_KEY','CLEARANCE_KEY_FILE']){
  delete process.env[name];
}
Object.assign(process.env,{VETO_LOCAL_PREVIEW:'1',VETO_HOST:'127.0.0.1',PORT:'5182',WEB_ROOT:'web/dist',STATE_PATH:selected.profile==='84532/testnet'?'data/local-dashboard.sqlite':'data/local-dashboard-'+selected.info.id+'-'+selected.fee+'.sqlite',
  OPERATOR_TOKEN_FILE:tokenFile});
// Vite strips /api and serves the frontend itself during development.
const vite=process.argv.includes('--vite');
if(vite){
  delete process.env.WEB_ROOT;
  process.env.PORT='8080';
}
const dashboardUrl='http://127.0.0.1:'+(vite?'5173':'5182')+'/dashboard';
console.log('Open '+dashboardUrl+' and link your account with the operator code in '+tokenFile+'. Paid scanning is disabled.');
// Supabase's default local email confirmation link returns to localhost:3000.
const {createServer}=await import('node:http');
const callback=createServer((_req,res)=>{
  res.writeHead(302,{Location:dashboardUrl,'Cache-Control':'no-store'});
  res.end();
});
callback.on('error',()=>console.warn('Port 3000 unavailable. Configure the Supabase site URL for this preview.'));
callback.listen(3000,'127.0.0.1');
await import('../dist/api/main.js');
