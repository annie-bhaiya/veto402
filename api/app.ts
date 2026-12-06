import { AsyncLocalStorage } from 'node:async_hooks';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';
import { paymentMiddlewareFromHTTPServer } from '@x402/express';
import { ExactHederaScheme } from '@x402/hedera/exact/server';
import { z } from 'zod';
import { createBroker, paymentConfigured, view } from './broker.js';
import { matches } from './clearance.js';
import type { Settings } from './config.js';
import { paymentCandidate } from './hedera.js';
import { asset, network, payloadSchema, relaySelector, transactionDigest, type Payload } from './model.js';
import { ScanStore } from './store.js';
import { particlePreflight, rejectedPayoutReceipt, treasuryPolicy } from './treasury.js';

const idPattern = /^[a-zA-Z0-9_-]{32}$/;
const requestKey = z.string().regex(/^[a-zA-Z0-9_-]{32,96}$/);

export function buildApp(config: Settings, store: ScanStore) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit:'16kb', strict:true}));
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    next();
  });
  const broker = createBroker(config, store);
  const session = new AsyncLocalStorage<{payload:Payload; key:string; id?:string}>();
  const pay = config.broker ? (() => {
    const resource = new x402ResourceServer(new HTTPFacilitatorClient({url:config.facilitator, timeoutMs:7500}))
      .register(network, new ExactHederaScheme())
      .onBeforeSettle(async ({paymentPayload, requirements}) => {
        const context = session.getStore();
        if (!context) return {abort:true, reason:'Missing scan request'};
        let candidate: string;
        try { candidate = paymentCandidate(paymentPayload.payload, requirements.payTo, requirements.amount); }
        catch { return {abort:true, reason:'Payment cannot be reconciled'}; }
        const scan = store.reserve(context.key, transactionDigest(context.payload), context.payload, candidate);
        if (!scan) return {abort:true, reason:'Payment or idempotency key is already associated with a scan'};
        context.id = scan.id;
      })
      .onAfterSettle(async ({result, requirements}) => {
        const id = session.getStore()?.id;
        if (!id || !result.success || !result.transaction) return;
        store.change(id, scan => ({...scan, incoming:{
          id:result.transaction, amount:requirements.amount, payer:result.payer || undefined, payTo:requirements.payTo,
        }}));
        void broker.run(id);
      });
    const middleware = paymentMiddlewareFromHTTPServer(new x402HTTPResourceServer(resource, {
      ['POST /scan']:{
        accepts:{scheme:'exact', network, payTo:config.broker!,
          price:{asset, amount:config.fee}, maxTimeoutSeconds:90,
          extra:{assetTransferMethod:'cryptoTransfer', paymentFlow:'upfront'}},
        description:'veto402 Base Sepolia transaction risk scan',
        mimeType:'application/json',
        unpaidResponseBody:() => ({contentType:'application/json',
          body:{status:'payment required', providerConfigured:paymentConfigured(config)}}),
        settlementFailedResponseBody:() => ({contentType:'application/json',
          body:{status:'settlement unavailable', scanId:session.getStore()?.id}}),
      },
    }));
    return middleware;
  })() : null;

  app.get('/health', (_req,res) => res.json({status:'alive'}));
  app.get('/ready', (_req,res) => {
    store.ready();
    res.json({status:'ready'});
  });
  app.get('/config', (_req,res) => res.json({
    network, asset, fee:config.fee, broker:config.broker ?? null, acceptsPayments:paymentConfigured(config),
    account:config.treasury ?? null, target:config.target ?? null, deniedTarget:config.deniedTarget ?? null,
    agent:config.agent ?? null, selector:relaySelector,
    sampleValue:config.reviewAbove === '0' ? '1' : (config.reviewAbove ?? '1'),
    cap:config.cap ?? null, reviewAbove:config.reviewAbove ?? null,
    submitter:config.submitter ?? null, reviewer:config.owner ?? null, recipient:config.recipient ?? null,
    provider:config.providerPayTo ?? null, topic:config.topic ?? null,
  }));
  app.post('/demo/preflight', async (req,res) => {
    const parsed = payloadSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.account !== config.treasury) {
      res.status(400).json({error:'Use a payout from the configured Base Sepolia treasury.'});
      return;
    }
    res.json(await particlePreflight(config,parsed.data));
  });
  app.post('/demo/rejection', async (req,res) => {
    const hash = z.string().regex(/^0x[a-fA-F0-9]{64}$/).safeParse(req.body?.hash);
    const parsed = payloadSchema.safeParse(req.body?.payload);
    if (!hash.success || !parsed.success || parsed.data.account !== config.treasury || parsed.data.target !== config.deniedTarget) {
      res.status(400).json({error:'Enter a Base Sepolia transaction hash for the configured substituted target.'});
      return;
    }
    const receipt = await rejectedPayoutReceipt(config,parsed.data,hash.data.toLowerCase() as `0x${string}`);
    if (!receipt) {
      res.status(404).json({error:'No matching mined revert was found for this treasury and payout.'});
      return;
    }
    res.json(receipt);
  });

  app.post('/scan', (req,res,next) => {
    const parsed = payloadSchema.safeParse(req.body);
    const key = requestKey.safeParse(req.get('idempotency-key'));
    if (!parsed.success || !key.success) {
      res.status(400).json({error:parsed.success ? 'Supply a random Idempotency-Key of at least 32 characters' : 'Invalid Base Sepolia payload'});
      return;
    }
    const existing = store.byKey(key.data);
    if (existing) {
      if (existing.digest !== transactionDigest(parsed.data)) {
        res.status(409).json({error:'This idempotency key is bound to another transaction'});
        return;
      }
      void broker.run(existing.id);
      res.status(existing.result ? 200 : 202).json(view(config, existing));
      return;
    }
    if (!pay || ((req.get('payment-signature') || req.get('x-payment')) && !paymentConfigured(config))) {
      res.status(503).json({error:'Paid scanning is unavailable until the broker, provider, and audit topic are configured'});
      return;
    }
    return session.run({payload:parsed.data, key:key.data}, () => pay(req,res,next));
  }, (_req,res) => {
    const id = session.getStore()?.id;
    if (!id) {
      res.status(503).json({error:'Settlement is unavailable'});
      return;
    }
    res.status(202).json(view(config, store.get(id)!));
  });
  app.get('/scans/:id', (req,res) => {
    const id = req.params.id;
    const scan = idPattern.test(id) ? store.get(id) : null;
    if (!scan) {
      res.status(404).json({error:'Scan reference was not found'});
      return;
    }
    res.json(view(config, scan));
  });
  const auth: RequestHandler = (req,res,next) => {
    if (!config.operator || !matches(req.get('authorization') ?? '', 'Bearer ' + config.operator)) {
      res.status(401).json({error:'Operator token required'});
      return;
    }
    next();
  };
  app.get('/operator/activity', auth, (_req,res) => res.json(store.list().map(scan => view(config, scan, true))));
  app.get('/operator/treasury', auth, async (_req,res) => {
    try { res.json({policy:await treasuryPolicy(config)}); }
    catch { res.status(503).json({error:'The deployed treasury policy could not be verified on Base Sepolia'}); }
  });
  const handler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) { next(error); return; }
    const status = error.status === 400 || error.status === 413 ? error.status : 503;
    if (status === 503) console.error('Request failed', error instanceof Error ? error.name : 'error');
    res.status(status).json({error:status === 503 ? 'Service unavailable' : 'Invalid JSON request'});
  };
  app.use(handler);
  return {app, broker};
}
