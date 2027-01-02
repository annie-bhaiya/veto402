import {installOperations,paused,sandbox,workspace,production} from './operations.js';
import {activity} from './activity.js';
import {selected} from './networks.js';
import {policyCheck} from './policy.js';
import {installAgents} from './agents.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import express, { type ErrorRequestHandler } from 'express';
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';
import { paymentMiddlewareFromHTTPServer } from '@x402/express';
import { ExactHederaScheme } from '@x402/hedera/exact/server';
import { z } from 'zod';
import { createBroker, paymentConfigured, view } from './broker.js';
import {installAuth,verifySession} from './auth.js';
import type { Settings } from './config.js';
import { demoDeployment } from './demo-deployment.js';
import { paymentCandidate } from './hedera.js';
import { asset, network, payloadSchema, relaySelector, transactionDigest, type Payload } from './model.js';
import { ScanStore } from './store.js';
import { demoPayoutProof, particlePreflight, treasuryPolicy } from './treasury.js';

const idPattern = /^[a-zA-Z0-9_-]{32}$/;
const requestKey = z.string().regex(/^[a-zA-Z0-9_-]{32,96}$/);

export function buildApp(config: Settings, store: ScanStore,verify=verifySession) {
  const app = express();
  if(process.env.VETO_PROXY_HOPS==='1')app.set('trust proxy',1);
  const metrics=installOperations(app,store);
  app.disable('x-powered-by');
  app.use(express.json({limit:'16kb', strict:true}));
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    next();
  });
  const {auth,identify}=installAuth(app,store,config.operator,verify);
  activity(app,store,config,auth);
  app.get('/operator/status',auth,(_req,res)=>res.json(metrics()));
  const agents=installAgents(app,store,config,auth);
  const broker = createBroker(config, store);
  const session = new AsyncLocalStorage<{payload:Payload; key:string; id?:string; agentId?:string; keyId?:string}>();
  const pay = config.broker && !sandbox ? (() => {
    const resource = new x402ResourceServer(new HTTPFacilitatorClient({url:config.facilitator, timeoutMs:7500}))
      .register(network, new ExactHederaScheme())
      .onBeforeSettle(async ({paymentPayload, requirements}) => {
        if(paused('fees',store))return {abort:true,reason:'Paid checks paused'};
        const context = session.getStore();
        if (!context) return {abort:true, reason:'Missing scan request'};
        let candidate: string;
        try { candidate = paymentCandidate(paymentPayload.payload, requirements.payTo, requirements.amount); }
        catch { return {abort:true, reason:'Payment cannot be reconciled'}; }
        return store.immediate(() => {
          if(paused('fees',store))return {abort:true as const,reason:'Paid checks paused'};
          const check = context.agentId ? policyCheck(store,config,context.agentId,context.payload) : null;
          if (check?.error) return {abort:true as const, reason:check.error};
          if (!agents.canCharge(context.keyId,context.agentId)) {
            return {abort:true as const, reason:'Daily check budget exhausted or credential inactive'};
          }
          const scan = store.reserve(context.key, transactionDigest(context.payload), context.payload,
            candidate, context.agentId, context.keyId, check?.policy.revision, config.fee);
          if (!scan) return {abort:true as const, reason:'Payment or idempotency key is already associated with a scan'};
          context.id = scan.id;
        });
      })
      .onAfterSettle(async ({result, requirements}) => {
        const id = session.getStore()?.id;
        if (!id || !result.success || !result.transaction) return;
        store.recordIncoming(id, {
          id:result.transaction, amount:requirements.amount, payer:result.payer || undefined, payTo:requirements.payTo,
        });
        void broker.run(id);
      });
    const middleware = paymentMiddlewareFromHTTPServer(new x402HTTPResourceServer(resource, {
      ['POST /scan']:{
        accepts:{scheme:'exact', network, payTo:config.broker!,
          price:{asset, amount:config.fee}, maxTimeoutSeconds:90,
          extra:{assetTransferMethod:'cryptoTransfer', paymentFlow:'upfront'}},
        description:'veto402 '+selected.info.name+' transaction risk scan',
        mimeType:'application/json',
        unpaidResponseBody:() => ({contentType:'application/json',
          body:{status:'payment required', providerConfigured:paymentConfigured(config,store)}}),
        settlementFailedResponseBody:() => ({contentType:'application/json',
          body:{status:'settlement unavailable', scanId:session.getStore()?.id}}),
      },
    }));
    return middleware;
  })() : null;

  app.get('/health', (_req,res) => res.json({status:'alive'}));
  app.get('/ready', (_req,res) => {
    store.ready();
    const heartbeat=store.db.prepare('SELECT heartbeat FROM worker_state WHERE id=1').get()?.heartbeat as number|undefined;
    const worker={
      status:heartbeat===undefined?'not-seen':Date.now()-heartbeat<=15000?'healthy':'stale',
      lastHeartbeat:heartbeat??null,
      staleAfterMs:15000,
    };
    res.json({status:'ready',buildId:process.env.VETO_BUILD_ID??'development',apiVersion:1,
      capabilities:{
        database:'ready',
        auth:!!config.operator?'configured':'missing',
        rpc:!!config.rpc?'configured':'missing',
        facilitator:!!config.facilitator?'configured':'missing',
        provider:config.providerUrl&&config.providerPayTo?'configured':'missing',
        payments:paymentConfigured(config,store)?'configured':'disabled',
        mirror:config.mirror?'configured':'missing',
        auditTopic:config.topic?'configured':'missing',
        worker,
        sandbox,
      }});
  });
  app.get('/config', (_req,res) => res.json({
    sandbox,workspace,chainId:selected.info.id,chainName:selected.info.name,network, asset, fee:config.fee, broker:config.broker ?? null, acceptsPayments:paymentConfigured(config,store),
    account:config.treasury ?? null, target:config.target ?? null, deniedTarget:config.deniedTarget ?? null,
    agent:config.agent ?? null, selector:relaySelector,
    sampleValue:config.reviewAbove === '0' ? '1' : (config.reviewAbove ?? '1'),
    cap:config.cap ?? null, reviewAbove:config.reviewAbove ?? null,
    submitter:config.submitter ?? null, reviewer:config.owner ?? null, recipient:config.recipient ?? null,
    provider:config.providerPayTo ?? null, topic:config.topic ?? null,
    recording:selected.profile==='84532/testnet'?demoDeployment:undefined,
  }));
  app.post('/demo/preflight', async (req,res) => {
    const parsed = payloadSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.account !== config.treasury) {
      res.status(400).json({error:'Use a payout from the configured '+selected.info.name+' treasury.'});
      return;
    }
    res.json(await particlePreflight(config,parsed.data));
  });
  app.post('/demo/proof', async (req,res) => {
    if(selected.profile!=='84532/testnet'){res.status(404).json({error:'Recording available on the Base Sepolia demo only.'});return;}
    const parsed = z.strictObject({kind:z.enum(['allowed','rejected']),hash:z.string().regex(/^0x[a-fA-F0-9]{64}$/)}).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({error:'Choose a demo action and enter its full Base Sepolia transaction hash.'});
      return;
    }
    const {kind,hash} = parsed.data;
    if (hash.toLowerCase() !== demoDeployment[kind]) {
      res.status(404).json({error:'This hash does not match the published recording action.'});
      return;
    }
    const {account,target,deniedTarget,agent,submitter,recipient} = demoDeployment;
    const proof = await demoPayoutProof({...config,rpc:config.rpc ?? 'https://sepolia.base.org',treasury:account,
      target,deniedTarget,agent,submitter,recipient},kind,demoDeployment[kind]);
    if (!proof) {
      res.status(404).json({error:'This hash did not verify the expected outcome for the configured treasury. Confirm the transaction is mined on Base Sepolia and matches this action.'});
      return;
    }
    res.json(proof);
  });

  app.post('/scan', (req,res,next)=>req.get('authorization')!==undefined?agents.developer(req,res,next):next(), (req,res,next) => {
    const parsed = payloadSchema.safeParse(req.body);
    const key = requestKey.safeParse(req.get('idempotency-key'));
    if (!parsed.success || !key.success) {
      res.status(400).json({error:parsed.success ? 'Supply a random Idempotency-Key of at least 32 characters' : 'Invalid payload for '+selected.info.name+''});
      return;
    }
    const agent=res.locals.agent;
    if(agent && parsed.data.account!==config.treasury){
      res.status(400).json({error:'Use the configured treasury account.'});return;
    }
    const scopedKey=agent ? agent.id+':'+key.data : key.data;
    const existing = store.byKey(scopedKey);
    if (existing) {
      if (existing.digest !== transactionDigest(parsed.data)) {
        res.status(409).json({error:'This idempotency key is bound to another transaction'});
        return;
      }
      if(existing.economicsAudit?.fees===undefined && !store.db.prepare("SELECT 1 FROM retries WHERE scan=? AND kind='economics'").get(existing.id))void broker.run(existing.id);
      res.status(existing.result ? 200 : 202).json(view(config, existing));
      return;
    }
    if(!agents.canCharge(agent?.keyId,agent?.id)){res.status(409).json({error:'Daily check budget exhausted.'});return;}
    if(paused('fees',store)){res.status(503).json({error:'Paid scans are paused.'});return;}
    if(production&&!agent){res.status(401).json({error:'Use an agent key for paid scans.'});return;}
    if(agent){
      const {error}=policyCheck(store,config,agent.id,parsed.data);
      if(error){res.status(409).json({error});return;}
    }
    if (!pay || ((req.get('payment-signature') || req.get('x-payment')) && !paymentConfigured(config,store))) {
      res.status(503).json({error:'Paid scanning is unavailable until the broker, provider, and audit topic are configured'});
      return;
    }
    return session.run({payload:parsed.data, key:scopedKey,agentId:agent?.id,keyId:agent?.keyId}, () => pay(req,res,next));
  }, (_req,res) => {
    const id = session.getStore()?.id;
    if (!id) {
      res.status(503).json({error:'Settlement is unavailable'});
      return;
    }
    res.status(202).json(view(config, store.get(id)!));
  });
  app.get('/scans/:id', async (req,res) => {
    const id = req.params.id;
    const scan = idPattern.test(id) ? store.get(id) : null;
    const header=req.get('authorization')??'';
    const operator=scan && !header.startsWith('Bearer veto_') && (await identify(header))?.linked;
    if (!scan || (production&&!scan.agentId&&!operator) || (scan.agentId && !operator && agents.authenticate(header,'read')?.id!==scan.agentId)) {
      res.status(404).json({error:'Scan reference was not found'});
      return;
    }
    res.json(view(config, scan));
  });
  app.get('/operator/activity', auth, (_req,res) => res.json(store.list().map(scan => view(config, scan, true))));
  app.get('/operator/treasury', auth, async (_req,res) => {
    try { res.json({policy:await treasuryPolicy(config)}); }
    catch { res.status(503).json({error:'The deployed treasury policy could not be verified on '+selected.info.name+''}); }
  });
  const handler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) { next(error); return; }
    const status = error.status === 400 || error.status === 413 ? error.status : 503;
    if (status === 503) console.error('Request failed', error instanceof Error ? error.name : 'error');
    res.status(status).json({error:status === 503 ? 'Service unavailable. Reference '+res.locals.requestId : 'Invalid JSON request'});
  };
  app.use(handler);
  return {app, broker};
}
