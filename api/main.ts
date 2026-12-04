import { settings } from './config.js';
import { buildApp } from './app.js';
import { ScanStore } from './store.js';
import { reconcileExecution } from './execution.js';

const config = settings();
const store = new ScanStore(config.state);
const {app, broker} = buildApp(config, store);
const server = app.listen(config.port, '0.0.0.0', () => console.log('veto402 API on port', config.port));
let busy = false;
let stopping = false;
let cycle: Promise<void> | undefined;
const timer = setInterval(async () => {
  if (busy || stopping) return;
  busy = true;
  cycle = (async () => {
    for (const scan of [...store.pendingExecution(), ...store.awaitingReview()]) {
      if (stopping) return;
      await reconcileExecution(config,store,scan).catch(()=>{});
    }
    for (const scan of store.reconciling()) {
      if (stopping) return;
      await broker.run(scan.id);
    }
  })();
  try {
    await cycle;
  } catch (error) {
    console.error('Reconciliation cycle failed', error instanceof Error ? error.name : 'error');
  } finally { busy = false; }
}, 6000);
timer.unref();
function shutdown() {
  stopping = true;
  clearInterval(timer);
  server.close(async () => {
    await broker.drain();
    await cycle?.catch(()=>{});
    store.close();
  });
  setTimeout(() => process.exit(1), 28000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
