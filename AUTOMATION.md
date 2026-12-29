# Agent policies, execution and MCP

[Network configuration](NETWORKS.md) must match across the API, worker and MCP environment. Examples below use the default testnets.

Run `npm ci` and `npm run build` under Node 24. The dashboard and agent use the same API. The worker is a separate process with signing access. These examples use test networks. Side-effecting tools require confirmed=true after explicit human approval.

## Operator setup

1. Register an agent under **Agents**, issue a server key under **Developers**, then open **Policies**. Select the correct agent and verify the displayed Base Sepolia treasury, contract and fixed supplier.
2. Set a positive payment maximum in wei, a rolling 24-hour budget at least as large as that maximum and a review threshold. Values above the threshold need owner approval. Zero requires review for every payment. Agent limits can tighten the deployment settings. They cannot raise them or change the on-chain allowlist.
3. For automated submission, enable the checkbox and confirm. This lets **only unexpired keys with execution permission** queue their own checked payments. Keep credentials server-side. Each save creates a new revision and invalidates unsubmitted checks from prior revisions. Pausing or revoking a key blocks its new submissions. Already submitted transactions and on-chain reviews continue.
4. Start a fully configured broker and a separate worker sharing the same absolute STATE_PATH database on the same host. The registration preview from `npm run dashboard:local` disables paid scans. Use a dedicated environment for the worker with the same CLEARANCE_KEY, BASE_SEPOLIA_RPC_URL, TREASURY_ACCOUNT, TREASURY_TARGET, TREASURY_RECIPIENT, TREASURY_AGENT, TREASURY_SUBMITTER, TREASURY_CAP_WEI and TREASURY_REVIEW_ABOVE_WEI as the broker. Provide EVM_AGENT_KEY and EVM_SUBMITTER_KEY only to the worker. Signer and clearance secrets support the corresponding _FILE variables. Keep the owner key in its wallet.
5. Run `node dist/scripts/treasury.js worker` with that environment or `npm run worker` with a dedicated .env. Use one worker per treasury. The broker continues reconciling receipts. Watch **Activity** and **Treasury** for submitted transactions and owner reviews.

Before saving the first policy, the agent inherits the configured per-payment cap and review threshold, the daily budget defaults to one cap, and automation is off. Budget usage counts recently completed transactions plus pending payments and outstanding reviews. Cancellation and reversion release reservations. Budgets apply to this agent's broker and worker submissions. Personal wallet transfers, other agents and separate public x402 scans fall outside this budget.

## Execution lifecycle

The [SDK guide](sdk/README.md) covers the API calls. Free preflight, paid scan and submission are separate actions. Only the key that created a scan can queue it, with the exact digest. A queue entry is not a receipt. The worker checks the authenticated verdict, published audit, fee, agent, key, current policy, budget and remaining validity. It signs a guarded transfer for a cleared verdict or a timelocked request for review. The owner approves or rejects from Treasury. The worker never signs an owner decision.

The worker stores the transaction hash and signed bytes before broadcasting. If a submission is uncertain, the queue waits for reconciliation. Check the original transaction on BaseScan before taking further action. Do not initiate a second payment to retry an ambiguous submission. If a job fails before submission, inspect queueError, fix the cause and run a fresh check. An expired scan cannot be submitted.

## MCP client setup

Use a stdio client with this server entry. Replace the absolute script path and provide VETO_API_KEY using the client's secret environment. Use the HTTPS dashboard URL plus /api for a remote deployment.

```json
{
  "mcpServers": {
    "veto402": {
      "command": "node",
      "args": ["E:/veto402/dist/scripts/mcp.js"],
      "env": {
        "VETO_BASE_URL": "http://127.0.0.1:5182/api",
        "VETO_API_KEY": "<agent credential from secret storage>"
      }
    }
  }
}
```

Use Node directly so stdout is reserved for the protocol. The MCP server reads its environment, never the broker .env. Default tools are **get_spending_limits**, **check_transaction** (value in wei as a string) and **get_payment_status** (scanId).

- Enable **purchase_scan** only with VETO_MCP_PAID=true and a dedicated Hedera Testnet PAYER_HEDERA_ACCOUNT, PAYER_HEDERA_KEY, BROKER_HEDERA_ACCOUNT and MAX_SCAN_FEE_TINYBARS. A proposalId UUID must be reused across retries. The maximum fee applies per purchase.
- Enable **request_execution** with VETO_MCP_EXECUTION=true. It takes scanId and digest. Verify the recipient, amount and audit before requesting execution. The same agent policy and worker checks apply.
- Restrict write tools in the MCP host to trusted workflows. Never give the MCP process operator, clearance, EVM signer or owner secrets.

