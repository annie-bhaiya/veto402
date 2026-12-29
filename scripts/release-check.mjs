import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {ScanStore} from '../dist/api/store.js';
import {migrate} from '../dist/api/operations.js';

const root=mkdtempSync(join(tmpdir(),'veto-consumer-'));
const out=resolve('dist/release');
mkdirSync(out,{recursive:true});
const run=(args,cwd=process.cwd())=>execFileSync(process.execPath,args,{cwd,encoding:'utf8',stdio:['ignore','pipe','inherit']});
const npm=(args,cwd)=>run([process.env.npm_execpath,...args],cwd);
try{
  npm(['pack','./sdk','--pack-destination',out,'--silent']);
  const archive='veto402-sdk-'+JSON.parse(readFileSync('sdk/package.json','utf8')).version+'.tgz';
  const file=join(out,archive);
  const checksum=createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(file+'.sha256',checksum+'  '+archive+'\n');
  writeFileSync(join(root,'package.json'),'{"private":true,"type":"module"}');
  npm(['install','--ignore-scripts','--no-audit','--no-fund',file],root);
  run(['--input-type=module','-e',"import {Veto402} from '@veto402/sdk'; if(typeof Veto402!=='function')throw Error('Missing SDK');"],root);
  const source=join(root,'source.sqlite'),copy=join(root,'copy.sqlite'),archivePath=join(root,'snapshot');
  const store=new ScanStore(source);
  migrate(store);
  store.db.prepare("INSERT INTO members VALUES('test','owner','now')").run();
  process.env.VETO_BACKUP_KEY_FILE=join(root,'temporary.key');
  writeFileSync(process.env.VETO_BACKUP_KEY_FILE,randomBytes(32).toString('hex'),{mode:0o600});
  run(['scripts/backup.mjs','backup',source,archivePath]);
  store.close();
  run(['scripts/backup.mjs','restore',archivePath,copy]);
  const restored=new ScanStore(copy);
  migrate(restored);
  assert.equal(restored.db.prepare('SELECT role FROM members').get().role,'owner');
  restored.close();
  console.log('Verified clean SDK import and encrypted restore',checksum);
}finally{rmSync(root,{recursive:true,force:true});}
