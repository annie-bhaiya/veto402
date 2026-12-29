# How the three agent payment systems fit together

**The repositories run independently.** They share a dashboard theme and address related problems, but no service currently passes a verified request through all three. Each can reach a signer or an execution path on its own. The integration below is a proposal.

## What exists today

| System | Owns | Evidence and limits |
| --- | --- | --- |
| [EF-MP02 Access Layer](https://github.com/iitmgold/EF-MP02/tree/e135dda4903faa896f2facc5ebff5d2278894e82) | Local input, privacy filtering, typed intent, recipient provenance, deterministic transaction construction, fork simulation, separate approval window | The kernel checks the simulated changes against the intent. Mode A uses a wallet. Mode B already supports delegated sessions. See [packages](https://github.com/iitmgold/EF-MP02/tree/main/packages), [kernel](https://github.com/iitmgold/EF-MP02/tree/main/kernel) and [privacy](https://github.com/iitmgold/EF-MP02/blob/main/PRIVACY_LAYER.md). |
| [Veto402](README.md) | Workspace roles, API keys, per-agent budgets, paid checks, review decisions, signed clearances, treasury queue and settlement tracking | [Broker](api/broker.ts) reconciles x402 HBAR transfers and Hedera Consensus Service messages. [Policy](api/policy.ts) restricts agent payouts to the configured treasury and supplier contract. [Worker](scripts/treasury.ts) and [receipt tracking](api/execution.ts) handle the EVM transfer separately. |
| [AgentKey](https://github.com/annie-bhaiya/agentkey-policy-proxy) | Session issuance, owner registration, signed delegated calls, gas relaying, contract enforcement and revocation | [AgentPolicyProxy](https://github.com/annie-bhaiya/agentkey-policy-proxy/blob/main/contracts/AgentPolicyProxy.sol) checks session, expiry, nonce, target, selector and native ETH limits. The [demo](https://github.com/annie-bhaiya/agentkey-policy-proxy/blob/main/README.md) keeps signers in process memory and history in browser session storage. |

## Proposed routing

~~~mermaid
flowchart TD
  U[User or agent] --> A[Access Layer validates intent and simulates]
  A --> R{Choose one funded account and route}
  R -->|Personal wallet| W[Access Layer wallet or existing delegation]
  R -->|Governed supplier payout| V[Veto402 policy and paid scan]
  V -->|Check fees and audit only| H[Hedera]
  V -->|Cleared or owner review| T[Treasury worker and CappedPayout]
  V -->|Blocked| B[Stop]
  R -->|Delegated vault call| K[AgentKey session and relayer]
  K --> P[AgentPolicyProxy]
  W --> J[Shared receipt journal]
  T --> J
  P --> J
~~~

The router and shared journal are missing. Choose the account before final simulation and approval. If routing changes the sender, calldata, chain, value or recipient, rebuild and simulate the final call and collect fresh approval. Never fall back to a different signer after a denial or an ambiguous broadcast.

**Example.** A request to pay a supplier from the team treasury can use Access Layer to verify the recipient and Veto402 to check and submit the approved payout. AgentKey stays idle. A compute purchase from an AgentKey vault can use Access Layer for input checks and AgentKey for execution. Veto402 would need a vault-specific evaluator to participate in that second route. Paying for a scan does not prove a supplier received ETH.

## Where responsibilities overlap

| Overlap | Keep separate | Coordinate |
| --- | --- | --- |
| Identity and credentials | Local window tokens, Veto402 developer credentials, owner wallets and session private keys | Map the workspace, agent, owner and funded account explicitly. Pass scoped references and public addresses only. |
| Limits | Access Layer intent constraints, Veto402 rolling 24-hour reservations, AgentKey contract windows that reset after a day | Require every applicable check to pass. Track pending reservations across routes. Independent counters can otherwise allow double spending against one business budget. |
| Simulation | Local expected balance changes, treasury preflight and proxy simulation use different senders and contracts | Simulate the exact final call against a recent block. Recheck policy and expiry before submission. |
| Consent | An Access Layer approval ID, a Veto402 clearance and an AgentKey EIP-712 signature cover different fields | Bind each artifact to one operation. Preserve owner review when required. Never translate a review into automatic execution. |
| Execution | The wallet, treasury worker and proxy relayer each own a distinct nonce and broadcast lifecycle | Give exactly one executor the right to submit each operation. Keep uncertain receipts pending until reconciled. |
| Evidence | Local private data, Hedera accounting, EVM events and browser history have different visibility | Correlate opaque IDs with separate fee, audit and payout receipts. Keep prompts, documents, secrets and personal details out of public records. |

## Integration blockers

- **Accounts and networks.** The Access Layer examples use a Sepolia fork, Veto402 defaults to Base Sepolia plus Hedera Testnet, and AgentKey runs locally on chain 31337 by default. Equal address strings across forks or chains do not establish shared state.
- **Call shape.** Veto402 [hashes five transaction fields](api/model.ts). Its [payout contract](contracts/CappedPayout.sol) accepts pay() only from its immutable treasury and forwards to one recipient. A proxy cannot simply replace that caller. AgentKey signs additional nonce, deadline, session and policy fields and does not verify Veto402 clearance.
- **Asset semantics.** AgentKey meters gross native value. Token approvals, swaps, NFTs and gas require separate accounting. A zero-value token call can still transfer assets. The existing fixed-supplier route cannot represent arbitrary wallet requests.
- **Trust boundary.** A voluntary off-chain scan can be bypassed by another authorized submitter. If a vault must require clearance, enforce that requirement at the execution boundary and independently review the design before funding it.

## Missing or incomplete across the combined system

1. **Shared intent and lifecycle.** Define a versioned operation with a unique ID, route, chain, sender, target, decoded recipient, calldata, asset, amount, expiry and policy versions. Persist the digest and lifecycle before handing off. A repeated digest alone cannot distinguish two intentional identical purchases.
2. **Agent and service discovery.** Bind agent identities to owners and permissions. Verify merchant endpoints, quotes, supported networks and service terms before purchase.
3. **Cross-service coordination.** Add durable idempotency, exclusive executor claims, shared reservation accounting, revocation propagation and reconciliation after crashes or chain reorganizations. Veto402 already handles parts of this inside its own database.
4. **Delivery and disputes.** Link a payment to a signed order, evidence of delivery, acceptance, refunds and dispute handling. A successful EVM receipt proves contract execution, not compute delivery.
5. **Production operations.** Separate signer custody from web processes, coordinate relayers, test recovery and key rotation, monitor gas reserves and provider outages, and define privacy retention and incident response. Review contract and service boundaries independently.

## First integration test

Start with a read-only adapter and a single test treasury. Translate one supported supplier intent into the [payload schema](api/model.ts), verify the configured recipient and call preflight. Assert that changed recipients, stale policies, wrong networks and unsupported token calls stop before payment. Then use controlled fixtures for paid checks and simulate a restart after broadcast. Verify one fee reservation, at most one payout submission, a recoverable pending state and separate final receipts. Keep the other two executors disabled for this test.
