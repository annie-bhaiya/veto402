import {url as authUrl} from './auth.js';
import {production,workspace} from './operations.js';
import {selected} from './networks.js';
import { resolve } from 'node:path';
import express from 'express';
import { settings } from './config.js';
import { buildApp } from './app.js';
import { ScanStore } from './store.js';
import { reconcileExecution } from './execution.js';

if(production&&(!process.env.VETO_OWNER_ID||workspace==='local'||!process.env.SUPABASE_URL||(!process.env.VETO_BUILD_ID||process.env.VETO_BUILD_ID==='development')||
    selected.profile!=='84532/testnet'||process.env.VETO_SANDBOX!=='true'))throw Error('Pilot requires an isolated workspace, owner, build, Supabase and testnet sandbox');
const config = settings();
if(production&&(!config.operator||config.brokerKey||config.clearanceKey))throw Error('Pilot requires operator access and no payment credentials');
const store = new ScanStore(config.state);
const {app, broker} = buildApp(config, store);
const webRoot = process.env.WEB_ROOT;
const host = webRoot ? serveDashboard(webRoot) : app;
const server = host.listen(config.port, process.env.VETO_HOST || '0.0.0.0', () => console.log('veto402 listening on port', config.port));

function serveDashboard(directory: string) {
  const root = resolve(directory);
  const dashboard = express();
  dashboard.disable('x-powered-by');
  dashboard.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' " + authUrl + "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    next();
  });
  dashboard.use('/api', app, (_req, res) => res.status(404).json({error:'API route not found'}));
  dashboard.use(express.static(root));
  dashboard.get(['/', '/docs', '/dashboard', '/dashboard/:page', '/dashboard/scan/:reference', '/agents', '/policies', '/developers', '/wallet', '/scan', '/scan/:reference', '/activity', '/treasury', '/demo'], (_req, res) => {
    res.sendFile('index.html', {root});
  });
  return dashboard;
}
let busy = false;
let stopping = false;
let cycle: Promise<void> | undefined;
const timer = setInterval(async () => {
  if (busy || stopping) return;
  busy = true;
  cycle = (async () => {
    for (const scan of [...store.pendingExecution(), ...store.batch('review')]) {
      if (stopping) return;
      await reconcileExecution(config,store,scan).catch(()=>console.warn('Reconciliation deferred',scan.id));
      if(scan.execution==='awaiting review')store.reschedule(scan,'review');
    }
    for (const scan of store.batch('economics')) {
      if (stopping) return;
      await broker.run(scan.id);
      store.reschedule(scan,'economics');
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
