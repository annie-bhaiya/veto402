# veto402 — Autonomous Transaction-Risk & Compliance Broker

## Objective

Build veto402, a full-stack project with two independently verifiable workflows.

1. **Hedera.** An independent customer buys a transaction scan over x402. The broker pays for a real scan input from the same Hedera account that earned the fee. It publishes revenue, costs, and the risk verdict to Hedera Consensus Service (HCS).
2. **ParticleCS.** A narrowly authorized agent invokes a governed treasury on Base Sepolia. Show a successful action and a mined transaction that the on-chain guard rejects. Demonstrate the review path if the supported account workflow is configured for it.

Keep the source in [annie-bhaiya/veto402](https://github.com/annie-bhaiya/veto402). Deliver the working API, operator dashboard, container configuration, deployment and verification scripts, tests, configuration template, and root README there. Use HTTP, CLI scripts, HashScan, and BaseScan to verify the workflows. The team handles hackathon submission materials separately.

## Stack and architecture

| Area | Choice |
| --- | --- |
| API and scripts | TypeScript, Node.js LTS, Express, Zod |
| Dashboard | React, Vite, TypeScript |
| Containers and state | Docker Compose, multi-stage images, SQLite on a named volume |
| Payment | x402 v2 on Hedera Testnet with Blocky402, @x402/core, @x402/express, @x402/fetch, and @x402/hedera |
| Audit | Hedera JavaScript SDK, HCS topic, Mirror Node, and HashScan |
| EVM | Base Sepolia (chain ID 84532), viem, and a Base Sepolia RPC |
| Treasury | Compatible releases of @bloxchain/contracts and @bloxchain/sdk, official BasicFactory, BasicAccount, SecureOwnable, RuntimeRBAC, and GuardController |
| Risk checks | EVM RPC simulation, calldata decoding, deterministic rules, and one real x402-paid input |

Start with HBAR for both directions if the chosen provider supports it. Pin compatible package versions and commit the lockfile after verifying both integrations. Keep Hedera payment credentials, the Base Sepolia agent signer, and treasury owner/reviewer credentials separate. The broker service gets its own Hedera key and read-only EVM RPC access. The execution client gets a restricted EVM signer.

The intended flow is customer → paid scan → broker buys input and simulates → broker publishes audit evidence → restricted execution client submits a cleared action → governed treasury enforces its own policy. The two networks have separate roles and require no token bridge.

## 1. Prove the integrations first

- Confirm Blocky402 advertises Hedera Testnet and verify one paid x402 request with the selected package versions.
- Find an independently operated x402 endpoint that accepts payment on Hedera and returns an input we actually use, such as security data, RPC data, or inference for scan explanations. Identify the provider, payout account, network, asset, unit price, and settlement receipt path. Verify a real purchase before integrating the full scan. An inference example can guide integration. Its existence alone does not establish that a compatible endpoint is live.
- Recruit a customer outside the project team to run the payer CLI using their own Hedera account. Budget for HCS and other Hedera fees before setting the scan price. Record initial funding separately from revenue.
- Read the installed package's official-deployed-addresses.json. Confirm Base Sepolia support and verify the factory and relevant infrastructure have deployed bytecode. Inspect the reference workflow for account initialization, role permissions, value-cap semantics, and delayed approval. Use the release's actual ABIs and documented entry points.

## 2. Build the paid broker

- Expose a public POST /scan endpoint that accepts the EVM chain ID, governed account, target, calldata, and native value. Validate addresses, payload length, supported chain, and integer amounts. Provide a free health endpoint.
- Use Express x402 middleware to quote the price and settle the customer payment with Blocky402 to the broker's Hedera account. Capture the confirmed settlement ID and amount.
- In the scan workflow, call the paid provider using @x402/fetch and the same Hedera account as payer. Configure the permitted provider, asset, per-call spend cap, and timeout. Capture and reconcile the outgoing settlement ID before reporting the cost as settled. Keep provider calls and spend bounded per scan.
- Run viem simulation for the exact proposed payload and meaningful caller context. Where feasible, simulate the BasicAccount execution entry point with the restricted signer to capture the policy path. Decode supported calls and apply rules for unknown targets/selectors, risky approvals, and unexpected value. A revert, timeout, unsupported call, or unavailable required input must never produce an automatic clearance.
- Return a typed JSON result with scan ID, transaction digest, verdict (cleared, review, or blocked), reasons, simulation status, scan time/expiry, and evidence references. Bind the digest to the chain, account, target, calldata, and value. Keep any LLM output explanatory and outside the execution decision.
- Persist scan and payment state so retries cannot repurchase the same input or schedule the same execution twice. Use a durable keyed store appropriate to the deployment. Reconcile uncertain settlements using transaction records before attempting a new payment. Test recovery when a paid provider or HCS submission fails after the incoming scan fee settles.

## 3. Publish audit and economic evidence

- Create an HCS topic and publish a compact record for each completed scan. Include scan ID, transaction digest, verdict, payment asset, incoming and outgoing transaction IDs and amounts, outcome, and known fees. Record failed paid scans and later reconciliations as linked events. Store amounts as integer base units.
- Verify HCS entries and payment transfers via a Mirror Node or HashScan. Include a collection of live links for the broker account, incoming transfer, outgoing transfer, and topic entry. Keep secrets, raw prompts, and private request data out of the public log.
- Compute the demonstrated margin as confirmed customer revenue minus confirmed provider costs and attributable fees. Report any other operating costs separately and disclose if the results use testnet assets. Show a positive demo margin if achieved. Initial wallet funding and team-funded requests do not qualify as external revenue.

## 4. Deploy and exercise the governed treasury

- Deploy a BasicAccount from the official Base Sepolia BasicFactory. Record the deployment hash and account address. Configure SecureOwnable, a restricted agent role through RuntimeRBAC, and GuardController policies for allowed targets and actions. Configure a supported on-chain value cap and review workflow. Test the configured units and distinguish native-value caps from ERC-20 amount limits. Implement and test a compatible on-chain guard if a supported built-in rule does not enforce the cap needed for the demo.
- For automatic execution, use a restricted CLI or worker that accepts fresh, authenticated clearance for the exact transaction digest. Recheck the payload and chain before submission. Treat unavailable or mismatched verdicts as requiring review or blocking submission.
- Document where the verdict is enforced. If clearance is checked only by the worker, describe it as an off-chain routing decision and demonstrate that role, target, and value restrictions still hold when the worker is bypassed. If on-chain proof of clearance is required for autonomous execution, use a verified compatible guard with a broker signature bound to the transaction, expiry, and replay protection. Do not claim the account enforces broker verdicts until that path passes an on-chain test.
- **Allowed demo.** Using the restricted agent signer, execute a small action through the governed account against an approved target. Start with a native testnet transfer if it exercises the configured guard. A test-token transfer or swap is suitable once its selector and amount restrictions are verified. Capture the successful receipt, explorer link, and balance or event change.
- **Rejected demo.** Submit an unapproved-target or over-cap action through the same governed entry point using the same otherwise-authorized signer. In the demo script, bypass the scan client's preflight or gas estimation if needed to broadcast the intentionally failing testnet call. Verify the mined revert and absence of the intended state change. Capture the explorer link. An RPC simulation error alone does not satisfy this check.
- **Review demo.** Submit a review-required action using the account's supported request workflow. Verify the action stays unsettled until an authorized reviewer acts, and record the review and final outcome. The worker may route a risky verdict to review only through a supported and configured path. An allowlist violation remains blocked unless the account policy itself is changed by authorized governance.

## 5. Build the operator dashboard

Use React, Vite, and TypeScript. Build three views around the same API and on-chain records used by the CLI.

| View | What the operator sees and does |
| --- | --- |
| Scan | Review the chain, treasury, caller, target, decoded action, and amount. See the x402 quote in HBAR, request or track a scan, and read the simulation result and plain-language reasons. Provide sample allowed and unapproved-target payloads for the testnet demo. |
| Activity | Browse recent scans with the fee, verdict, execution status, and timestamps. Open a row for payment and audit links on HashScan and any actual execution receipt on BaseScan. |
| Treasury | See the treasury address, agent role, allowed targets, cap and its units, and pending review requests. Show approve and reject controls only when the connected EVM wallet is authorized. Otherwise show the review details and use the authorized CLI workflow. |

- Use two distinct fields for the broker verdict and the treasury outcome. A broker verdict can be cleared, review, or blocked. A treasury action can be unsubmitted, pending, executed, awaiting review, or reverted. Set terminal on-chain statuses only from receipts or verified account state.
- Preserve the client-neutral x402 scan endpoint. For the first release, show the quote and a copyable command for the external customer's payer CLI. Open the resulting scan in the dashboard using an opaque scan reference. Add in-browser payment only if the selected Hedera wallet integration can produce the required x402 payment payload without exposing a private key. Never use the broker wallet to pay its own scan fee.
- Build authenticated operator read endpoints for activity and policy data. Return only the permitted record to a customer lookup. Use wallet signing or the existing restricted worker and CLI for writes. Keep treasury owner and review keys out of the API and frontend. Make it clear which actions still require a CLI or wallet step.
- Handle loading, empty activity, unpaid quotes, expired clearances, payment or RPC failures, and pending receipts explicitly. Keep a stable explorer link per verified artifact and avoid showing estimates as confirmed settlements. Make the views keyboard-accessible and usable on mobile.

## 6. Containerize the application

Commit a root compose.yaml, .dockerignore, and multi-stage Dockerfiles for the API and web app. Use the same committed dependency lockfile for development and container builds. Keep images reproducible with pinned base image versions and lockfile installs.

| Compose service | Runtime responsibility |
| --- | --- |
| api | Run the compiled Express app as a non-root user. Use a durable SQLite volume for scans, payment reconciliation, and execution state. Run one API replica with this storage setup. Put any separately run worker behind the same durable coordination model before scaling. |
| web | Serve the compiled Vite assets from a small unprivileged static server. Proxy /api to the internal API using same-origin routing. Preserve x402 response status and payment headers, and support client-side route refreshes. Publish the web port. |
| tools | Provide one-off commands for treasury deployment, a payer run, and verification using the API image or a dedicated tools build stage. Put these commands behind a Compose profile or run them explicitly. Inject only the signer needed for that command. |

- Pass non-secret settings at runtime and mount secrets for the services that need them. Include a checked-in .env.example and documented secret variable or file names. Exclude real env files, keys, database files, build outputs, and dependency directories from Git and the Docker build context. Bake no credentials into image layers, build arguments, or browser bundles.
- Bind the API to the container network. Serve a liveness endpoint and readiness check that includes access to local state. Use health checks and graceful shutdown. Keep provider and chain calls bounded by timeouts and retry only operations safe to retry or already reconciled.
- Document local startup with `docker compose up --build`, one-off migration or deployment commands where needed, the external payer invocation, and backup/restore for the state volume. Document an HTTPS public endpoint for independent customers in a hosted deployment.
- Smoke-test clean startup, both health checks, dashboard and deep-link loads, the x402 quote through the proxy, and restart persistence before running live testnet checks. Verify that Dockerized deployment and payer scripts receive distinct credentials.

## 7. Verify and document the project

Run the full flow from a clean checkout, both with the checked-in lockfile and with Docker Compose. Supply .env.example with variable names only. Document how the independent payer can call the API without access to broker, treasury, or reviewer credentials.

| Acceptance check | Evidence |
| --- | --- |
| Real external customer payment | Confirmed Hedera transfer from a non-team payer to the broker account |
| Autonomous provider expense | Confirmed payment from that same broker account to the provider and evidence the input was used |
| Auditable economics | HCS entry linking both payment IDs to a verdict, with revenue, costs, and measured margin |
| Governed account deployment | Factory transaction, BasicAccount address, network, and reproducible role/guard setup |
| Allowed and rejected on-chain actions | Two mined BaseScan receipts, one successful and one reverted under the configured guard |
| Review path | Request and reviewer transaction links, with evidence that settlement waited for review |
| Dashboard | Scan, Activity, and Treasury views show verified states and explorer links |
| Container startup | Compose builds, health checks pass, x402 headers survive proxying, and state survives restart |
| Repeatable setup | CLI instructions, configuration template, tests for changed payloads and retries, and a clean-install run |

Keep the README focused on setup, architecture, the actual economic model, and commands to reproduce the workflows. Include verified explorer links and measured amounts from any completed testnet runs. Report any deployment or verification step still awaiting credentials, funding, or an independent payer.

## References

- [Blocky402 quickstart](https://blocky402.com/docs/quickstart/)
- [Bloxchain Protocol and official deployment catalog](https://github.com/PracticalParticle/Bloxchain-Protocol)
- [ETHGlobal Agentic Markets prize requirements](https://ethglobal.com/events/agenticmarkets/prizes)
- [viem contract simulation](https://viem.sh/docs/contract/simulateContract)
