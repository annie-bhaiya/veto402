import {DatabaseSync,backup} from 'node:sqlite';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,chmodSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const [mode,input,output]=process.argv.slice(2);
if(!input||!output||!['backup','restore'].includes(mode))throw Error('Expected backup|restore input new-output');
const key=Buffer.from(readFileSync(process.env.VETO_BACKUP_KEY_FILE,'utf8').trim(),'hex');
if(key.length!==32)throw Error('Expected 32-byte backup key as hex');
function verify(path){
  const db=new DatabaseSync(path,{readOnly:true});
  try{
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Database integrity check failed');
    if(!db.prepare('SELECT profile FROM deployment_network').get())throw Error('Missing deployment identity');
  }finally{db.close();}
}
if(mode==='backup'){
  const dir=mkdtempSync(join(tmpdir(),'veto-backup-'));
  const path=join(dir,'snapshot');
  try{
    const db=new DatabaseSync(input,{readOnly:true});
    try{await backup(db,path);}finally{db.close();}
    chmodSync(path,0o600);
    verify(path);
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    const encrypted=Buffer.concat([cipher.update(readFileSync(path)),cipher.final()]);
    writeFileSync(output,Buffer.concat([iv,cipher.getAuthTag(),encrypted]),{flag:'wx',mode:0o600});
  }finally{rmSync(dir,{recursive:true,force:true});}
}else{
  const bytes=readFileSync(input);
  const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(12,28));
  const plain=Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]);
  writeFileSync(output,plain,{flag:'wx',mode:0o600});
  try{verify(output);}catch(e){unlinkSync(output);throw e;}
  console.log('Restored to a new file. Keep signing paused until all on-chain receipts and nonces are reconciled.');
}
