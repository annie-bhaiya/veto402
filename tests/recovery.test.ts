import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {ScanStore} from '../api/store.js';
import {migrate,paused,pauseActions,workspace} from '../api/operations.js';
import {payloadSchema,relaySelector,transactionDigest} from '../api/model.js';
import {policyFor} from '../api/policy.js';
import {settings} from '../api/config.js';

test('encrypted restore preserves claims and pending exposure but starts quarantined',t=>{
  const dir=mkdtempSync(join(tmpdir(),'veto-drill-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=(name:string)=>join(dir,name);
  const key=randomBytes(32).toString('hex');
  writeFileSync(path('key'),key,{mode:0o600});
  const run=(mode:string,input:string,output:string,expected=workspace)=>spawnSync(process.execPath,
    ['scripts/backup.mjs',mode,path(input),path(output)],{encoding:'utf8',env:{...process.env,
      VETO_BACKUP_KEY_FILE:path('key'),VETO_WORKSPACE:expected}});
  const source=new ScanStore(path('source'));
  migrate(source);
  const payload=payloadSchema.parse({chainId:84532,account:'0x'+'1'.repeat(40),
    target:'0x'+'2'.repeat(40),value:'17',calldata:relaySelector});
  const digest=transactionDigest(payload);
  const scan=source.reserve('intent',digest,payload,'payment','agent','key',1,'450')!;
  source.change(scan.id,row=>({...row,execution:'pending',signerNonce:7,executionHash:'0x1234'}));
  source.db.exec('INSERT INTO worker_state VALUES(1,123); DROP TABLE emergency_stops');
  try{
    const result=run('backup','source','snapshot');
    assert.equal(result.status,0,result.stderr);
  }finally{source.close();}
  assert.notEqual(run('restore','snapshot','wrong',workspace+'-other').status,0);
  assert.equal(existsSync(path('wrong')),false);
  const restored=run('restore','snapshot','copy');
  assert.equal(restored.status,0,restored.stderr);
  assert.notEqual(run('restore','snapshot','copy').status,0);
  writeFileSync(path('key'),randomBytes(32).toString('hex'));
  assert.notEqual(run('restore','snapshot','bad').status,0);
  assert.equal(existsSync(path('bad')),false);
  for(let restart=0;restart<2;restart++){
    const store=new ScanStore(path('copy'));
    try{
      migrate(store);
      assert.ok(pauseActions.every(action=>paused(action,store)));
      assert.equal(store.db.prepare('SELECT count(*) n FROM emergency_stops').get()?.n,3);
      assert.equal(store.db.prepare('SELECT heartbeat FROM worker_state').get(),undefined);
      assert.equal(store.byKey('intent')?.feeReserved,'450');
      assert.equal(store.byIncoming('payment')?.signerNonce,7);
      assert.equal(store.pendingExecution()[0].executionHash,'0x1234');
      assert.equal(policyFor(store,settings(),'agent').used,'17');
      assert.equal(store.reserve('intent',digest,payload,'another'),null);
      assert.equal(store.reserve('another',digest,payload,'payment'),null);
    }finally{store.close();}
  }
});
