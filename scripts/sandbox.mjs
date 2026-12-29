import {randomBytes} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
// A fresh database per run. Never inherit a funded deployment's credentials.
const dir=resolve('data','sandbox-'+randomBytes(8).toString('hex'));
mkdirSync(dir,{recursive:true,mode:0o700});
const token=resolve(dir,'owner.txt');
writeFileSync(token,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600});
const port=Number(process.env.SANDBOX_PORT||5183);
for(const k of Object.keys(process.env))if(/^(VETO_|OPERATOR_|BROKER_|HCS_|TREASURY_|PROVIDER_|CLEARANCE_|BLOCKY402_|HEDERA_|SCAN_FEE_|BASE_SEPOLIA_|EVM_)/.test(k))delete process.env[k];
Object.assign(process.env,{VETO_WORKSPACE:dir.split('sandbox-').at(-1),VETO_HOST:'127.0.0.1',PORT:String(port),
  VETO_SANDBOX:'true',VETO_FIXTURES:'true',STATE_PATH:resolve(dir,'sandbox.sqlite'),OPERATOR_TOKEN_FILE:token,WEB_ROOT:'web/dist'});
console.log('Fresh simulation workspace at http://127.0.0.1:'+port+'/dashboard. First owner code file: '+token);
await import('../dist/api/main.js');
