# @veto402/sdk

**Install the local archive only. The npm registry name currently resolves to a different project.**

Use Node 24 on your agent server. From the veto402 repository, run `npm ci`, then `npm pack ./sdk`. Install the resulting archive in your application with `npm install /path/to/veto402-sdk-0.3.0.tgz`. This package is distributed locally.

## Select networks

The examples use Base Sepolia and Hedera Testnet. Pin both options on each Veto402 client to match the operator's deployment. For Arbitrum Sepolia supply `chainId: 421614, network: 'hedera:testnet'`. Other Sepolia IDs are Ethereum 11155111, Base 84532 and OP 11155420. Mainnet IDs are Ethereum 1, Arbitrum 42161, Base 8453 and OP 10. For Hedera Mainnet use `network: 'hedera:mainnet'`. Either mainnet requires a deployment-issued veto_live_ key and explicit `allowMainnet: true`. Paid checks can spend real HBAR and execution may transfer real ETH.

## First connection

Open **Agents** after signing in to the dashboard and accepting an invitation from its owner, register a name and choose **Manage keys**. Issue one key per environment. Read and simulation are the defaults. An administrator must explicitly grant buy and execute permissions. Rotate before expiry. Store it in a server secret manager as `VETO_API_KEY`. Keep secrets out of frontend code, agent prompts and logs. An API key authenticates one software agent. It grants no signing permission.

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

## Requesting execution

An operator must enable automation for this agent and run the separate treasury worker. A paid check alone never submits a payment. Verify the proposal, configured supplier and amount before requesting execution. Use the same credential that paid for the check. A review verdict queues a timelocked request requiring the owner. A cleared verdict can move test ETH.

```js
const current = await paid.getScan(scan.id);
if (current.auditStatus === 'published' &&
    ['cleared', 'review'].includes(current.verdict) &&
    current.digest === scan.digest &&
    Date.parse(current.clearanceExpiresAt) > Date.now() + 20000) {
  const job = await paid.requestExecution(current.id, current.digest);
  console.log(job.queuedAt, job.execution, job.queueError);
}
```

The endpoint is `POST /developer/executions/:id` with JSON containing the exact digest. Repeating the same request returns the existing job. Poll getScan for the final status, queueError, reviewId and links. If the verdict appears before audit publication, poll for the audit first. An expired clearance or updated policy requires a new check. Use the policy returned by me() to inspect the payment maximum, 24-hour budget, reserved usage and fixed recipient.

## Access and rotation

- `GET /developer/me` returns the authenticated identity and configured payout defaults.
- `POST /developer/preflight` accepts a payout. `POST /scan` uses the same body and an Idempotency-Key, then the Hedera x402 exchange.
- `GET /scans/:id` for agent scans requires a key belonging to the same agent or a linked operator session.
- Create a replacement key, switch the backend, verify `me()`, then revoke the old key. Pausing disables all agent keys until resumed. Revoked keys remain revoked. Previously accepted jobs can finish.
- Existing unauthenticated x402 clients can still purchase independent public scans. They cannot reuse an agent's identity or view its private scans.

