# veto402

### Treasury operation preview

POST `/developer/operations/preflight` with a simulate-scoped bearer key.
Send JSON containing `version: 1`, `route: "treasury"`, an opaque UUID
`operationId`, Unix-seconds `expiresAt` within five minutes, numeric
`policyRevision`, fixed supplier `recipient` and the usual `payload`
(chainId, account, target, calldata, value in decimal wei). Read the current
configuration from `/developer/me`. A 409 requires a fresh preview.
Inspect `preview.route` and `preview.simulation` even on HTTP 200.
This operation never charges, queues or signs. Its digest covers only the
transaction fields. Retain the full request for approval and recheck before
any paid action. The original `/developer/preflight` remains available.


**Pilot setup** · [Operating guide](PILOT.md) · [Release checklist](PRODUCTION-READINESS.md) · [Developer API](web/public/openapi.json)

Run `npm ci` and `npm run sandbox` on Node 24 for a fresh fixture workspace. Use only this repository’s SDK archive. The npm registry name belongs to another project.

**[Open the live demo](https://veto402-agenticmarkets.azurewebsites.net/demo?view=judge)** to compare the approved and blocked Base Sepolia payments. No wallet is needed.

veto402 helps teams give software agents permission to pay suppliers within limits. In the default setup, an agent can buy a check for a proposed payment in HBAR on Hedera Testnet. The supplier is paid separately in ETH from a governed account on Base Sepolia.

For example, a team can let its operations agent handle routine hosting bills. A bill with an unapproved destination is blocked on-chain. A larger bill can be held for the treasury owner to approve after a waiting period.

See [network setup](NETWORKS.md) for 20 wallet networks, eight ETH treasury networks and Hedera Testnet or Mainnet.

## Agent policies and automation

Use **Policies** to set per-agent payment limits, 24-hour budgets and owner review thresholds. The [automation and MCP guide](AUTOMATION.md) covers the optional signing worker and connecting an AI agent over stdio. Automation starts disabled.

## Get started

The public landing page is at / and the integration guide is at /docs. Sign in at /dashboard with a verified Supabase email account and accept a single-use invitation from Team. Then open **Agents**. Register a name, select **Manage keys**, and create a server key under **Developers**. Save its value immediately. To rotate, create and test a replacement before revoking the old key. For SDK setup and payment examples see [the Node.js SDK guide](sdk/README.md).

For local integration testing with Node 24, run `npm ci` and `npm run dashboard:local`. Open [Dashboard](http://127.0.0.1:5182/dashboard). The generated operator code is in `data/local-operator.txt`. The loopback server uses an isolated SQLite database, reads treasury and RPC settings from .env, and disables paid scanning. Keep the data directory private. Other deployments require their own OPERATOR_TOKEN or OPERATOR_TOKEN_FILE.

Open **Wallet** at `/dashboard/wallet` and select a browser wallet. Choose the network and confirm the switch in your wallet. Use **Receive** to copy your address, **Send** for a personal native coin transfer, or **Fund treasury** to deposit into the configured team account. Review the destination and amount before confirming in your wallet. The last 25 transfer hashes per address and chain are saved on this device until cleared.

Personal transfers skip treasury checks. Use **Check payment** for a governed payout and **Treasury** for owner decisions. The SDK and the payer CLI support fees on the configured Hedera network. Disconnecting in the app clears its wallet selection. Manage site permissions in your wallet.

### Supabase sign-in

Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY together. Local development defaults to the existing project. It verifies sessions with Supabase Auth and checks a per-user operator link in the shared SQLite database. The operator code alone cannot call operator endpoints. Rotating OPERATOR_TOKEN invalidates all links. Changing a user password does not change their operator link.

The local preview listens on loopback port 5182 and handles default email confirmation returns on localhost:3000. For other deployments configure the Supabase Auth Site URL and allowed redirect URLs for the dashboard origin and /dashboard path. If switching projects, update api/auth.ts and the connect-src allowlists in api/main.ts and web/nginx.conf. Never supply a service role key to the web client.

### Docker Compose

Install Docker with Compose, then run:

```sh
git clone https://github.com/annie-bhaiya/veto402.git
cd veto402
docker compose up --build --wait
```

Open the [dashboard](http://localhost:8088). The [interactive walkthrough](http://localhost:8088/demo) uses example funds. The [on-chain comparison](http://localhost:8088/demo?view=judge) verifies two already-mined Base Sepolia transactions. Both views work without a wallet or credentials. Verifying the receipts requires network access.

### Node.js

With Node.js 24 LTS and npm installed, run these commands from the repository root:

```sh
npm ci
npm run build:api
npm start
```

In a second terminal, run `npm run dev:web` and open the [development dashboard](http://localhost:5173). Vite proxies API requests to port `8080`.

## Architecture

1. **Hedera Testnet.** The Express API quotes the fee over x402. Blocky402 handles settlement, and the broker checks the transfer against Hedera Mirror Node. The broker buys market data, evaluates the proposal, and publishes the result and costs through Hedera Consensus Service.
2. **Base Sepolia.** For the paid workflow, a separate CLI validates the clearance and published audit record before submission. The agent signs, and a distinct submitter broadcasts. Bloxchain’s BasicAccount checks role permissions and the approved destination. The payout contract caps each transfer and forwards ETH to the configured supplier.
3. **Dashboard.** The React interface shows the check result, settlement evidence, and treasury activity. The operator can inspect rules and pending requests. The treasury owner can approve a released request using the authorized wallet.

## Configure a testnet integration

Copy [.env.example](.env.example) to `.env` and supply your own testnet configuration. A paid run requires credentials and funded testnet accounts.

| Component | Configuration |
| --- | --- |
| Hedera broker | Set `BROKER_HEDERA_ACCOUNT`, provide the broker’s ECDSA key via `BROKER_HEDERA_KEY` or its `_FILE` setting, and set `HCS_TOPIC_ID` to a topic the broker can write to. Create a topic with `npm run hedera -- topic` after building the API. |
| Pricing and data | Set `SCAN_FEE_TINYBARS`, `PROVIDER_URL`, `PROVIDER_PAY_TO`, and `PROVIDER_MAX_TINYBARS`. The provider must accept native HBAR over x402 on Hedera Testnet. Set `BLOCKY402_URL` only to override the default facilitator. |
| Base Sepolia | Set `BASE_SEPOLIA_RPC_URL` and the public `TREASURY_*` settings in the template. Use `npm run deploy -- catalog` to check the official deployments and `npm run deploy` to create and configure your own governed account. The deploy command needs separate owner and configuration broadcaster keys. |
| Operator and worker | Use distinct `OPERATOR_TOKEN` and `CLEARANCE_KEY` secrets of at least 32 bytes. Keep the owner, payer, agent, and submitter signing keys with their respective tools. |

For Compose, place the broker, operator, and clearance secret files in `secrets/broker/`, or set `BROKER_SECRET_DIR` to your secret directory. Set `BROKER_HEDERA_KEY_FILE`, `OPERATOR_TOKEN_FILE`, and `CLEARANCE_KEY_FILE` to their mounted paths under `/run/veto-secrets/`. Keep `.env` and secret files out of version control.

After deploying the treasury, set `TREASURY_ACCOUNT`, `TREASURY_TARGET`, and `TREASURY_REVIEWER` from the deployment output. Fund the account with test ETH for payouts and fund transaction senders for gas. When running the Node CLI from the host, use key file paths readable from the host.

After configuration, **Check payment** provides an x402 quote and a command to pay the scan fee. Run the command with a separate Hedera Testnet payer account and its local key. Use the returned check reference to view the result. For a cleared payout, the worker entry point is `npm run treasury -- execute SCAN_REFERENCE`. For a review verdict, use `npm run treasury -- request SCAN_REFERENCE`.

## Public testnet evidence

The two Base Sepolia transactions use the same treasury, signer, submitter, and requested amount. Changing the destination changes the outcome. These are treasury-policy tests. The Hedera fee and broker margin in the interactive walkthrough are illustrative.

| Outcome | Evidence |
| --- | --- |
| An approved supplier received 123 wei | [Successful payout](https://sepolia.basescan.org/tx/0x0ed19bdf038d3f4eeccfcd811b36be0c273c71400b4141d5d26d63080fdeda1b) |
| An unapproved destination received zero wei | [Reverted payout](https://sepolia.basescan.org/tx/0x7265528a95ec06a86e1b08cfaff54cfdff4a9882393bce7109bdfb97c9b261ad) |
| The governed account was created by the official factory | [Governed account](https://sepolia.basescan.org/address/0xb7330f2d96536c7419ab50a1e81239f17a3853e2) · [Factory creation receipt](https://sepolia.basescan.org/tx/0xbfef4216ed2ec08027cf41d0608d7e4feea44c14f7f896ccfeb57ccd32f41b48) |

The code pins `@bloxchain/contracts` 2.0.0 and `@bloxchain/sdk` 2.0.2. The deployment tooling uses the [official Bloxchain address catalog](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/official-deployed-addresses.json).

## Build and test

```sh
npm run typecheck
npm test
npm run build
```

With the Compose stack running and dependencies installed locally, run `npm run verify -- smoke http://localhost:8088`. The smoke check verifies the dashboard and API routes and checks the x402 quote when a broker is configured.
