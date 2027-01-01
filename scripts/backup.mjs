import {DatabaseSync,backup} from 'node:sqlite';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,chmodSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const [mode,input,output]=process.argv.slice(2);
if(!input||!output||!['backup','restore'].includes(mode))throw Error('Expected backup|restore input new-output');
const encoded=readFileSync(process.env.VETO_BACKUP_KEY_FILE,'utf8').trim();
if(!/^[a-f0-9]{64}$/i.test(encoded))throw Error('Expected 32-byte backup key as hex');
const key=Buffer.from(encoded,'hex');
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
  const dir=mkdtempSync(join(tmpdir(),'veto-restore-'));
  const path=join(dir,'quarantine');
  try{
    writeFileSync(path,plain,{flag:'wx',mode:0o600});
    verify(path);
    const db=new DatabaseSync(path);
    try{
      // Never publish a restored file until all three stops are in the main file.
      db.exec('PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE');
      const installation=db.prepare('SELECT workspace,version FROM installation WHERE id=1').get();
      if(installation?.version!==1)throw Error('Unsupported workspace schema');
      if(process.env.VETO_WORKSPACE && installation.workspace!==process.env.VETO_WORKSPACE)
        throw Error('Unexpected restore workspace');
      db.exec(`CREATE TABLE IF NOT EXISTS emergency_stops(
        action TEXT PRIMARY KEY CHECK(action IN ('fees','signing','broadcast')),
        actor TEXT NOT NULL, changedAt TEXT NOT NULL
      ); DELETE FROM worker_state;`);
      const now=new Date().toISOString();
      for(const action of ['fees','signing','broadcast']){
        db.prepare('INSERT OR IGNORE INTO emergency_stops VALUES(?,?,?)').run(action,'restore',now);
      }
      db.prepare('INSERT INTO events(actor,action,subject,at,request,detail) VALUES(?,?,?,?,?,?)')
        .run('system','restore','emergency stops',now,randomBytes(16).toString('hex'),
          JSON.stringify({workspace:installation.workspace,reason:'Reconcile receipts and nonces before resuming'}));
      db.exec('COMMIT');
    }finally{db.close();}
    verify(path);
    if(['-shm','-wal','-journal'].some(ext=>existsSync(output+ext)))throw Error('Choose a path without SQLite sidecars');
    writeFileSync(output,readFileSync(path),{flag:'wx',mode:0o600});
  }finally{plain.fill(0);rmSync(dir,{recursive:true,force:true});}
  console.log('Restored with fees, signing and broadcast paused. Reconcile external receipts and nonces before resuming.');
}
