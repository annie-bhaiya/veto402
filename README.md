# veto402

**Agentic Markets demo:** [Compare the allowed and rejected transactions](http://localhost:8088/demo?view=judge) after starting the app. See the [submission draft and judging evidence](SUBMISSION.md) for the recording and partner details.

veto402 sells a Base Sepolia transaction scan for native HBAR on Hedera Testnet. Express and Blocky402 settle the customer payment. The broker verifies the transfer, buys a market observation from the same Hedera account, simulates the treasury action, and publishes an audit record to Hedera Consensus Service. The React dashboard shows charges, verdicts, and treasury outcomes.

A separate CLI submits cleared actions through an official Bloxchain BasicAccount. RuntimeRBAC restricts signing and submission to separate wallets. GuardController allows one payout selector and target. The immutable payout contract caps ETH in wei per call and forwards it to one fixed recipient. The worker authenticates the clearance off-chain. The account enforces its own roles, allowlist, and cap. The review threshold routes requests to a direct approval flow with an on-chain timelock.

## Architecture

1. **Hedera Testnet:** The customer pays veto402 in HBAR for the check. The broker buys market data, reads the Base Sepolia rules, and writes the check and fee evidence to Hedera Consensus Service.
2. **Base Sepolia:** The agent signs the payout request. The submitter sends it to the Bloxchain BasicAccount, where RuntimeRBAC checks the roles and GuardController checks the destination. The approved payout contract forwards the ETH to the supplier. A request above the configured threshold waits for the owner instead.
3. **Dashboard:** Scan and Activity explain the check and its settlement. The on-chain recording view checks the Base Sepolia receipts directly. Those two proof transactions exercise the treasury without a paid Hedera scan.

## Start locally

Use Node 24 LTS and npm, or Docker Compose.

```sh
npm ci
npm run build
npm test
npm run typecheck
npm start
# Run in another terminal for the dashboard at http://localhost:5173
npm run dev:web
```

```sh
docker compose up --build --wait
npm run verify -- smoke http://localhost:8088
```

Copy [.env.example](.env.example) to `.env` when configuring the service. The API exposes `GET /health`, `GET /ready`, `POST /scan`, and `GET /scans/:reference`. The dashboard proxies those routes under `/api`. The activity and treasury endpoints under `/operator` require the operator bearer token. Both health checks can pass while credentials or deployments are pending. A configured broker account enables unpaid quotes. Payment submission requires the broker credentials, audit topic, provider, and treasury simulation settings.

For Compose, mount broker secret files at `secrets/broker/` and give the API user's UID 1000 read access. In `.env`, set `BROKER_HEDERA_KEY_FILE=/run/veto-secrets/hedera-key`, `OPERATOR_TOKEN_FILE=/run/veto-secrets/operator-token`, and `CLEARANCE_KEY_FILE=/run/veto-secrets/clearance-key`. Use different random secrets of at least 32 bytes for the token and clearance. The API takes read-only EVM RPC access. The owner, setup broadcaster, agent, submitter, and external payer keys stay out of the API and browser bundle.

For hosting, place the web service behind your TLS reverse proxy and map a public domain such as `https://veto402.example` to it. Preserve `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`, HTTP status codes, and `Idempotency-Key`. Give customers the hosted dashboard URL or the HTTPS API base ending in `/api`. Keep the API internal and use one API replica with the SQLite volume.

## Vendor payment demo

Open [Demo](http://localhost:8088/demo) and choose a hosting bill. The browser walkthrough uses example funds. Follow the payment to veto402, the data purchase and network costs, the timestamped audit record, the broker’s margin, and the separate supplier payout. The three bills demonstrate routine payment, delayed owner approval, and a blocked payment to an unfamiliar address. The large bill lets you advance the example clock through the waiting period.

At **Decide to pay**, expand **Try a live rules check on Base Sepolia** to query the deployed ParticleCS contracts. The check uses that account’s own amounts and rules. It reads and simulates the payout without signing or sending a transaction. The real paid scan and worker commands are covered below.

### Record the qualification video

Use [On-chain receipts](http://localhost:8088/demo?view=on-chain) to record a roughly three-minute video. The recording view uses a dedicated Base Sepolia treasury and rechecks two already-mined transactions. It does not spend funds or need a wallet. Use the separate walkthrough for the illustrative Hedera fee and the broker’s share.

| Time | Show on screen |
| --- | --- |
| 0:00–0:30 | Show the governed treasury, the official Bloxchain factory, and the treasury creation link. Explain that the agent signs and a separate submitter broadcasts. |
| 0:30–1:20 | In **Allowed action**, verify the receipt and open it in BaseScan. Show the successful inner action and the relay’s `Paid` event for 123 wei. |
| 1:20–2:20 | In **Rejected action**, verify the receipt and open it in BaseScan. The signed request used the same treasury and amount but changed the destination. Show the mined revert, `TargetNotWhitelisted`, and zero payout. |
| 2:20–3:00 | Show the two outcomes together. Explain how the Hedera check fee is separate from the Base Sepolia payout, and point to the repo and builder feedback. |

The build pins `@bloxchain/contracts` 2.0.0 and `@bloxchain/sdk` 2.0.2, verified as the latest versions on the public npm registry on 6 December 2026. The account was cloned from the official Base Sepolia factory. [Official address catalog](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/official-deployed-addresses.json) · [Governed account](https://sepolia.basescan.org/address/0xb7330f2d96536c7419ab50a1e81239f17a3853e2) · [Factory creation receipt](https://sepolia.basescan.org/tx/0xbfef4216ed2ec08027cf41d0608d7e4feea44c14f7f896ccfeb57ccd32f41b48)

- [Allowed payment](https://sepolia.basescan.org/tx/0x0ed19bdf038d3f4eeccfcd811b36be0c273c71400b4141d5d26d63080fdeda1b) completed and transferred 123 wei to the approved supplier.
- [Rejected payment](https://sepolia.basescan.org/tx/0x7265528a95ec06a86e1b08cfaff54cfdff4a9882393bce7109bdfb97c9b261ad) reverted and transferred zero wei. Replaying the recorded call at the parent block returns `TargetNotWhitelisted` for the requested address.

The [builder feedback](FEEDBACK.md) is ready to link from the [Bloxchain Builder Feedback Form](https://forms.gle/DKkTisEkeEeh7nay7). Use the [public repository](https://github.com/annie-bhaiya/veto402) and the published feedback file URL. Note form completion in the submission write-up after submitting it.

## Hedera workflow

1. Fund a Hedera Testnet ECDSA broker account and set `BROKER_HEDERA_ACCOUNT` plus the corresponding key. Record the account funding outside revenue. Create a submit-key protected topic with `npm run hedera -- topic` and set `HCS_TOPIC_ID`.
2. Configure `PROVIDER_URL=https://www.onchainrouter.io/api/tools/liquidation-pressure`, `PROVIDER_PAY_TO=0.0.10407546`, and `PROVIDER_MAX_TINYBARS=10000000`. The broker sends a fixed `{"asset":"WETH","chain":"base"}` request. The paid answer appears in the scan as Base mainnet market context. Policy rules and RPC simulation determine whether the Base Sepolia action can clear. A missing input or unreconciled provider payment blocks clearance. `npm run verify -- provider-quote` checks the public quote without paying. With the broker funded, `npm run hedera -- provider` makes one pre-integration test purchase and prints the decoded `PAYMENT-RESPONSE` and Mirror Node evidence. The provider's unit quote was 10,000,000 tinybars (0.1 HBAR) on 4 December 2026. [Provider tool and settlement documentation](https://www.onchainrouter.io/tools/liquidation-pressure)
3. Set `SCAN_FEE_TINYBARS` after budgeting provider and HCS costs. The default is 25,000,000 tinybars (0.25 HBAR). The 15,000,000-tinybar difference at the observed quote is before fees. Measure actual margin from confirmed settlements and attributable Hedera transaction fees, including both HCS messages. Topic creation, initial funding, RPC/hosting, and Base Sepolia gas are separate operating costs.
4. The independent customer clones this repository, runs `npm ci && npm run build:api`, and sets only `PAYER_HEDERA_ACCOUNT` and `PAYER_HEDERA_KEY` (or its `_FILE` equivalent). They get the command from the Scan view or call the payer directly. The command carries the broker ID and exact maximum, and requires a random idempotency key.

```sh
# Example scan.json contains chainId (84532), account, target, calldata, and value (decimal wei string).
REQUEST_KEY="$(node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))")"
npm run payer -- https://veto402.example/api @scan.json "$REQUEST_KEY" BROKER_ACCOUNT_ID 25000000
npm run verify -- scan https://veto402.example OPAQUE_SCAN_REFERENCE
```

Use the same idempotency key and exact payload to check a retry. The opaque lookup reference is private to the customer and operator. Public HCS messages carry a separately derived audit scan ID, digest, verdict, settlement IDs, base-unit amounts, and an input hash. The first record captures the scan outcome. The linked economics record includes confirmed amounts, fees known before its own submission, and margin before that final message's fee. The API adds that fee after Mirror Node reconciliation. If settlement is uncertain, the API reconciles the saved transaction ID. The purchase and HCS outbox preserve their original identifiers across restarts. The outbox may replay the same signed HCS message during its validity period. An expired unresolved submission stays available for reconciliation. The service does not buy replacement data automatically. Verify the payer is outside the team before counting the scan as external revenue.

## Base Sepolia workflow

Set `BASE_SEPOLIA_RPC_URL` and public addresses for the agent, restricted submitter, recovery, and payout recipient. Use distinct owner and configuration broadcaster keys to deploy. Set a positive `TREASURY_CAP_WEI`, a lower `TREASURY_REVIEW_ABOVE_WEI`, and an unapproved `TREASURY_DENIED_TARGET`. The BasicAccount default review delay is 86,400 seconds.

```sh
npm run deploy -- catalog
npm run deploy
# Record the printed deployment and configuration hashes.
# Set TREASURY_ACCOUNT, TREASURY_TARGET, and TREASURY_REVIEWER from the deployment.
# Fund the BasicAccount with Base Sepolia ETH and fund the relevant transaction senders for gas.
npm run treasury -- allowed-demo 123
npm run treasury -- rejected-demo 123
npm run treasury -- over-cap-demo 10001
npm run treasury -- review-demo 1111
npm run treasury -- approve REVIEW_ID
# Or, for a separate pending request:
npm run treasury -- reject REVIEW_ID
```

The example values assume a 10,000 wei cap and a 1,000 wei review threshold. The demonstration commands exercise the chain policy directly. `rejected-demo` uses fixed gas and checks the mined outer revert and unchanged destination balance. `over-cap-demo` checks a failed inner action and unchanged recipient balance because BasicAccount can record an inner failure in a successful outer receipt. `review-demo` checks that a request has no payout and that early approval fails. Direct approval can execute after release.

For the paid workflow, `npm run treasury -- execute SCAN_REFERENCE` checks the digest, fresh authenticated clearance, successful simulation, and published audit before preparing a transaction. It needs the restricted agent and submitter keys plus the shared clearance secret and SQLite state. `npm run treasury -- request SCAN_REFERENCE` accepts a fresh authenticated review verdict with just the agent key and clearance secret. Use the owner wallet or `approve` / `reject` for review. Both CLI submission and the dashboard distinguish a broker verdict from a verified treasury state. The worker stores signed transaction bytes and their hash before broadcast. A retry uses the original hash and signed transaction. A transaction that becomes uncertain remains pending while receipt reconciliation continues.

### Container tools and state

The tools service accepts a compiled script and arguments. Pass only the secrets required for that command. Environment forwarding below refers to values already provided by your local secret manager or shell. You can instead mount an individual file with `-v /absolute/file:/run/signer:ro -e KEY_NAME_FILE=/run/signer`.

```sh
docker compose run --rm tools dist/scripts/deploy.js catalog
docker compose run --rm -e EVM_OWNER_KEY -e EVM_BROADCASTER_KEY tools dist/scripts/deploy.js
docker compose run --rm -e EVM_AGENT_KEY -e EVM_SUBMITTER_KEY -e CLEARANCE_KEY tools dist/scripts/treasury.js execute SCAN_REFERENCE
docker compose run --rm -e EVM_OWNER_KEY tools dist/scripts/treasury.js approve REVIEW_ID
docker compose run --rm -e BROKER_HEDERA_KEY tools dist/scripts/hedera.js topic
# On the customer's machine, with only their own credentials
docker compose run --rm -e PAYER_HEDERA_ACCOUNT -e PAYER_HEDERA_KEY tools dist/scripts/payer.js HTTPS_API_BASE BASE64URL_PAYLOAD REQUEST_KEY BROKER_ID MAX_TINYBARS
```

The tools service and API share `veto402_state`. For a file backup, stop the API and allow any worker command to finish. Mount the volume read-only and archive it with a temporary container. To restore, create a fresh state volume, extract the archive into it, retain UID/GID 1000 for the database files, then point Compose at that volume before starting the API.

```sh
docker compose stop api
docker run --rm -v veto402_state:/data:ro -v "$PWD:/backup" node:24.18.0-bookworm-slim tar -czf /backup/veto-state.tgz -C /data .
docker compose start api
```

## Verification status

| Check | Observed result |
| --- | --- |
| Clean installation and checks | Lockfile installation, TypeScript, tests, frontend build, and dependency audit |
| Container and dashboard | API and web healthy, refreshable deep links, a Hedera x402 402 through Nginx, and a SQLite scan fixture readable after restart. Desktop and mobile browser checks exercised the quote and sample controls. |
| Hedera facilitator and provider | Blocky402 advertised v2 exact payments on `hedera:testnet`. The independent OnchainRouter endpoint returned a live unpaid HBAR quote. Tests exercised signed x402 payloads with a local facilitator double. |
| Public Bloxchain catalog | All six catalog contracts returned deployed bytecode on Base Sepolia. [Factory](https://sepolia.basescan.org/address/0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8) · [BasicAccount implementation](https://sepolia.basescan.org/address/0xcD82b509a099B69e612eBC8c20bBe9f900b17402) |
| Governed treasury execution | Local Base Sepolia fork deployed from the official factory and exercised configuration, successful payout, mined allowlist revert, inner cap failure, and delayed review. The recipient received 123 wei from the direct payout, 1,111 wei after review, and exactly 7 wei from a clearance worker run repeated with the same scan. |
| Public treasury policy | The deployed Base Sepolia BasicAccount exposes the authorized agent, allowlisted payout contract, 10,000 wei cap, and 86,400-second timelock. [Treasury](https://sepolia.basescan.org/address/0x2440843d6188071c2ef4fd72251be865cc84bc52) · [Payout contract](https://sepolia.basescan.org/address/0x122ea7ffef8e621a47f8de54faca0e2042e06765) |
| Public Hedera settlement | The funded [broker account](https://hashscan.io/testnet/account/0.0.11732002) and active [HCS topic](https://hashscan.io/testnet/topic/0.0.11748965) were verified. The current scan awaits the independent payer. Its incoming transfer, provider expense, HCS entries, and net margin are pending. |

### Local paid scan handoff

On 5 December 2026, `docker compose up --build --wait` brought both services to healthy. The dashboard's approved address example quoted **0.25 HBAR** for a **1,000 wei** payout. OnchainRouter's unpaid quote was **0.10 HBAR**. After the treasury was funded, its Base Sepolia balance was **0.04 test ETH**, and both the guarded request and payout passed read-only simulation.

The independent payer runs the command from **Copy payment command** on the machine hosting the broker when it uses `localhost`, with their own Hedera Testnet credentials. The command returns a private check reference. Open it with **Track a check** or visit `http://localhost:8088/scan/<reference>`. Wait for the customer transfer and provider cost to show as confirmed and look under **Costs, check details and receipts** for the margin and HashScan links. The copied command and private check reference stay out of committed documentation.

Run this from the repository to verify settlement evidence through the Compose network after the scan has reconciled:

```sh
docker compose run --rm tools dist/scripts/verify.js scan http://web:8080 SCAN_REFERENCE
```

To reproduce the local fork checks, run the following with Docker and Node. The script creates throwaway keys, asserts it is connected to a loopback Anvil fork, funds only the fork, and advances its clock for direct review. The final worker check injects a local clearance fixture to exercise authenticated submission and retries without testnet HBAR.

```sh
docker run --rm -p 127.0.0.1:18545:8545 --entrypoint anvil ghcr.io/foundry-rs/foundry:v1.5.1 --host 0.0.0.0 --chain-id 84532 --fork-url https://sepolia.base.org --accounts 0 --silent
# Separate terminal
npm run build:api
node dist/scripts/fork-check.js
```
