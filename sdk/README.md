# @veto402/sdk

Use Node 24 on your agent server. From the veto402 repository, run `npm ci`, then `npm pack ./sdk`. Install the resulting archive in your application with `npm install /path/to/veto402-sdk-0.1.0.tgz`. This package is distributed locally.

## First connection

Open **Agents** with the deployment's operator code, register a name and choose **Manage keys**. Issue one key per environment. Store it in a server secret manager as `VETO_API_KEY`. Keep secrets out of frontend code, agent prompts and logs. An API key authenticates one software agent. It grants no signing permission.

Use the dashboard origin plus `/api` as `VETO_BASE_URL`. Local development uses `http://127.0.0.1:5182/api`. A direct Express API without a dashboard uses its origin without the suffix.

```js
import { Veto402 } from '@veto402/sdk';

const options = {
  baseUrl: process.env.VETO_BASE_URL,
  apiKey: process.env.VETO_API_KEY,
};
const veto = new Veto402(options);
const { name, chainId, account, target, calldata } = await veto.me();
if (!account || !target) throw Error('Configure the treasury and payout relay first.');
const payout = { chainId, account, target, calldata, value: '1' };
const preview = await veto.preflight(payout);
console.log(name, preview.route, preview.simulation, preview.checks);
```

The free preflight simulates a proposed payment in wei on Base Sepolia. A preview is never authorization to pay. The configured relay pays its fixed supplier. Registration creates an API identity under the shared policy and leaves on-chain roles unchanged.

## Paid scans

Use a fully configured broker. Pin its Hedera account and a maximum fee in tinybars independently. The payer must be a separate Hedera Testnet account with a local ECDSA key. The SDK signs the x402 fee locally. Only the scan fee can be charged by this method.

Continue the example with a random UUID persisted by the application for this particular payment proposal. Reuse the same ID and identical payload on retries. Never generate a new ID for an ambiguous retry.

```js
const paid = new Veto402({
  ...options,
  payer: {
    account: process.env.PAYER_HEDERA_ACCOUNT,
    privateKey: process.env.PAYER_HEDERA_KEY,
    broker: process.env.BROKER_HEDERA_ACCOUNT,
    maxTinybars: process.env.MAX_SCAN_FEE_TINYBARS,
  },
});
const scan = await paid.scan(payout, process.env.STORED_PROPOSAL_UUID);
console.log('Scan reference', scan.id);
const decision = await paid.waitForVerdict(scan.id, 60000);
console.log(decision.verdict, decision.auditStatus, decision.execution);
```

Use `getScan(id)` for a single read. Resume polling after a timeout. A `VetoError` includes an HTTP status and may include a scan ID. When a settlement response includes an ID, check it before retrying. Fail closed on unavailable checks. The treasury worker separately validates the exact payload, audit, expiry and verdict before execution or an owner review request. A cleared verdict alone does not imply settlement.

## Access and rotation

- `GET /developer/me` returns the authenticated identity and configured payout defaults.
- `POST /developer/preflight` accepts a payout. `POST /scan` uses the same body and an Idempotency-Key, then the Hedera x402 exchange.
- `GET /scans/:id` for agent scans requires a key belonging to the same agent or the operator token.
- Create a replacement key, switch the backend, verify `me()`, then revoke the old key. Pausing disables all agent keys until resumed. Revoked keys remain revoked. Previously accepted jobs can finish.
- Existing unauthenticated x402 clients can still purchase independent public scans. They cannot reuse an agent's identity or view its private scans.

