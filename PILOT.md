# Operating an isolated veto402 pilot

## Start with example funds

Use Node 24 and run `npm ci` then `npm run sandbox`. Each invocation creates a fresh database and owner code under a new directory inside data. No prior database is deleted. Open [the sandbox](http://127.0.0.1:5183/dashboard). This local sandbox still uses Supabase for user accounts. The application prints the owner file path to the terminal. Only the intended first owner should open the file. Link once, then invite other verified users from Team. Never send the owner code to a teammate. Add the exact callback origin to the approved Supabase redirect list before email testing.

Register an agent, keep the fixture policy, and create a read and simulation key. Set VETO_API_KEY in the server environment. Run `npm run build:sdk` then `node scripts/example.mjs` and `node scripts/example-http.mjs`. Expect 1 wei to pass automatically, 5,001 to need review and 10,001 to be blocked. Simulation is marked skipped because these are deterministic fixtures. No network evidence is created. Check the key's last use in Developers. Revoke it, repeat the request and expect HTTP 401. A new sandbox run resets the workspace without deleting earlier records.

For live testnet reads against the configured treasury use `npm run dev:api` plus `npm run dev:web` on ports 8080 and 5173. Use `npm run dashboard:local` for the combined server on 5182. The app on 5173 needs the API process to stay running. The email callback listener on port 3000 is for local development only. Avoid simultaneous local modes sharing that port.

## Release and installation

Use the signed-off repository revision as the source of both images. Keep the SDK private until the project owns a confirmed package scope. The public npm name refers to another product. Run `npm run test:release` after the API build. It packs the SDK, imports it in a new temporary project and tests encrypted snapshot recovery. Share the archive only through an approved channel. Compare its SHA-256 with a separately authenticated digest before installing the exact local file. The generated archive and checksum are in dist/release. Do not use a bare registry install.

The draft SDK support policy covers Node 24 and the latest pilot build. Before 1.0, incompatible changes require a minor version increment, migration notes and a staged consumer test. Compatible fixes increment the patch version. Announce planned breaking changes at least 30 days before retirement, except urgent safety fixes. This is a proposed policy pending approval. No package license has been granted by this document.

Run `npm run typecheck`, `npm test`, `npm run build`, `npm run build:sdk`, `npm run test:release`, `npx playwright install chromium` and `npm run test:browser`. The browser suite uses temporary state and synthetic authentication. Run `node scripts/benchmark.mjs` for an in-memory baseline. CI also checks containers, generates an SBOM and checks artifacts for selected secret patterns. Configure protected branches, reviews and release approvals separately.

## One organization per installation

Use one origin, Compose project, local durable filesystem, workspace name, operator secret, separate auth project, network pair and treasury per organization and environment. Switch environments by opening their separate origins. Never share a state volume between customers, run concurrent workers, mount WAL on network storage or scale this installation across hosts. One pending transaction per database is intentional. A shared database service and tenant-aware authorization are prerequisites for a different hosting model.

Set the following in a deployment-specific environment. Keep all secret files outside source control.

| Variable | Pilot value |
|---|---|
| VETO_STAGE | production enables the restrictive external pilot checks |
| VETO_WORKSPACE | Stable unique identifier for one organization and environment |
| VETO_BUILD_ID | Reviewed commit ID, identical for the web release and API |
| VETO_OWNER_ID | Verified Supabase subject of the intended first owner |
| SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY | Matching project origin and publishable key. Never use a service-role key |
| OPERATOR_TOKEN_FILE | Mounted owner bootstrap secret of at least 32 random bytes |
| VETO_SANDBOX | true for external pilots. Disable worker and omit broker and clearance keys |
| VETO_CHAIN_ID and VETO_HEDERA_NETWORK | 84532 and testnet |
| VETO_MFA | true in staging. Required automatically for production |
| VETO_PROXY_HOPS | 1 only behind the supplied private API proxy which overwrites the forwarded client address |
| VETO_DAILY_TINYBARS and VETO_WORKSPACE_DAILY_WEI | Explicit positive integer limits for a separately approved funded test installation |

Supply actual testnet RPC, treasury and fixed supplier settings for simulations on deployed contracts. Production stage deliberately rejects live networks and funded automation. Do not bypass this gate to launch payments. Stage containers with `docker compose --env-file <approved-env> -p <unique-project> up --build -d --wait` after replacing placeholders. Terminate TLS at the approved ingress. Expose only the web service. Keep API access same-origin. Check both CSP paths, redirects and cache behavior at the ingress. Run `node scripts/smoke.mjs https://<origin>`. A 200 health response alone cannot establish sign-in or payment capability.

### Identity and permissions

Configure email confirmation, custom SMTP and sender authentication. Limit allowed redirects to the dashboard on approved origins. Enable authenticator MFA and recovery controls. Test with two external inboxes, including expired confirmation, resend, reset, wrong code, recovery, logout and session renewal. `scripts/bootstrap-check.mjs` tests password authentication and free SDK preflight on a designated HTTPS sandbox. Supply VETO_STAGING_ORIGIN, SUPABASE_URL, VETO_SYNTHETIC_EMAIL, VETO_SYNTHETIC_PASSWORD and a simulation-only VETO_API_KEY via a secret manager. It cannot validate inbox delivery or substitute for a real second factor.

| Role | Permitted operations |
|---|---|
| Owner | Membership, transfer of ownership, revocation and all administrative changes |
| Admin | Policies, agents, keys including paid scopes, review assignments and audit history |
| Developer | Agents, simulation and standard key issuance. Can revoke keys and pause agents |
| Operator | Simulation and review assignment |
| Approver | Review assignment and coordination, wallet review intent |
| Auditor | Read-only access including administrative history |

Every linked member can read workspace metadata and payment history. Only owners and approvers may initiate wallet reviews in the dashboard. Review intent is logged before the wallet opens and is separate from final on-chain evidence. Only the authorized on-chain owner wallet can sign review actions. Application roles never grant wallet authority. The role model assumes trusted members within one organization. Owner invitations are bearer codes valid once for 24 hours. Send privately and revoke unused codes. Verify member IDs before changes. Ownership transfer demotes the previous owner to admin and cancels pending invitations. Rotate the bootstrap secret after a transfer. Update the deployment's owner recovery record. Remove departed users, terminate their Supabase sessions and rotate any agent credentials they knew. Removing a user alone cannot revoke a separately held agent key.

In production and live network configurations, raising a payment limit, daily budget or review threshold or enabling automation creates a 24-hour proposal. A different owner or administrator must approve the exact revision in Policies. Set VETO_DUAL_APPROVAL=true to rehearse this in staging. Reductions remain immediately available.

### Migrations and recovery

1. Stop new submissions, fees and worker activity. Keep a copy of the exact previous application images. Record the deployment identity and profile. Validate ownership of any existing database before opening it with the new release.
2. Set VETO_BACKUP_KEY_FILE to a restricted file containing a separate 32-byte random key encoded as 64 hex characters. Run `node scripts/backup.mjs backup path/to/source.sqlite path/to/new.snapshot`. Use encrypted temporary storage and sufficient memory for the snapshot. Store the key separately from the encrypted backup.
3. Restore to an unused path with `node scripts/backup.mjs restore path/to/new.snapshot path/to/new.sqlite`. Restore checks authentication and integrity, rejects unknown workspace schemas and refuses overwrites or stale SQLite sidecars. Set VETO_WORKSPACE to enforce the destination identity. A restored installation starts with all three emergency stops active and the old heartbeat cleared. Restore only with a release that honors database stops. Backups without an installation record need an isolated migration first. Verify the workspace, profile, members and transaction counts. Test with a copy before changing the active state path.
4. The first startup records workspace schema v1. Existing agent keys are restricted to read and simulate until rotated. A single valid local-preview operator may retain ownership. For other installations, approve the owner subject first, bootstrap that owner and re-invite members. Review effective access before reopening service.
5. Roll back using the retained images and a separately verified compatible database. Reconcile every receipt, signer nonce, pending review and post-backup payment before resuming. Never switch a live worker onto a stale copy. A restored snapshot is evidence, not permission to resend.

## Payment handling and support

Read [the developer API contract](web/public/openapi.json) and [automation guide](AUTOMATION.md). Use HTTPS, decimal strings for ETH wei and HBAR tinybars, and one server credential per agent and environment. The default fee reservation per paid key is 100 times the configured check price per rolling day. Unresolved reservations count toward the limit. Explicit daily limits use tinybars. Record the proposal, immutable request payload, key identity and random idempotency key durably before calling scan. Store the returned scan reference immediately. Keep the original key active through execution or restart the approval process under a new key.

A paid check funds a WETH market observation, policy evaluation, read-only simulation and audit evidence. The provider must return nonempty assessment or answer text with confirmed payment. The decision uses availability of that evidence, not sentiment, market direction or a fraud prediction. No source freshness guarantee is established. Require a provider freshness agreement before charging. Separate the HBAR fee from ETH payout and EVM gas. The supplied relay has one immutable supplier and cap. Adding a destination requires a new reviewed deployment.

| Response or state | Developer action |
|---|---|
| 400, 401, 403, 404 | Correct input, refresh credentials, check permission or verify ownership. Avoid retry loops |
| 402 | Inspect the exact network, asset, payee and maximum amount before allowing x402 settlement |
| 409 | Re-read policy, budget, credential status and original payload. Never generate a new paid request simply to clear a conflict |
| 429 | Respect Retry-After. Shared pilot caps include 64 concurrent requests and 3,600 requests per minute |
| Timeout or 503 | Preserve the original identity. Query the known scan or retry with the same request key after bounded backoff. Contact support with X-Request-ID |
| 202 | Poll GET /scans/{id}. The SDK checks every 1.5 seconds for up to 60 seconds by default. Pass an AbortSignal as the third waitForVerdict argument to cancel local polling |
| Cleared or review | Confirm the digest and published audit before requesting execution. Clearance expires after 120 seconds. Read the queue status separately |
| Included or unresolved | Wait for finalized evidence. Investigate a possible replacement or dropped transaction by original hash and nonce. Keep the budget reserved. Never auto-resubmit a new payout |

After 12 unresolved background settlement passes the reconciler defers the record. Read GET /operator/deferred, investigate provider and mirror receipts, then use an owner or admin session for POST /operator/deferred/{id}/resume with a JSON reason of 3–180 characters. The action logs the actor and preserves the original transaction. A polling timeout never cancels a transaction. For repeated transport failures use 2, 4 and 8 second waits, then defer to an operator. Do not poll every open dashboard tab continuously. No webhook contract is offered in the pilot. A review assignment is an operational reminder. It does not alter a contract timelock.

### Monitoring, incident response and reconciliation

- Run the route smoke check after every release and on a schedule. The authenticated GET /operator/status reports counters, queue age, worker heartbeat, overdue reconciliation and pause state. Run `node scripts/monitor.mjs https://<origin>` with a short-lived VETO_MONITOR_SESSION from an auditor. The monitor also reads review alerts for available or overdue reviews, expiring clearances and payment failures. Route nonzero exits to the approved incident channel. This requires a scheduler and a session issuer. Optional VETO_MIN_TREASURY_WEI and VETO_MIN_BROKER_TINYBARS enable minimum balance checks using EVM_RPC_URL and HEDERA_MIRROR_URL. Run every 30 seconds to observe the final minute of a clearance. The monitor reads category totals across the queue, including alerts outside the eight visible rows. Deduplicate alerts in your paging system.
- Proposed pilot targets are 99.5% monthly availability, 15-minute incident acknowledgment during staffed hours, hourly snapshots and a four-hour restore objective. Measure actual recovery before promising these targets. Alert at 90 seconds of eligible queue age, two minutes without a worker heartbeat or any overdue reconciliation. Dashboard alerts refresh every minute while visible.
- For a separately approved testnet rehearsal, mount distinct clearance, agent and submitter files under the worker-only secret path. Run one worker using the worker Compose profile, only on the host holding the database. The broker needs its own copy of the same clearance secret. Never mount owner or recovery keys in these services.
- To halt an incident, stop the worker and block new scan requests at ingress. Set VETO_PAUSE_FEES, VETO_PAUSE_SIGNING and VETO_PAUSE_BROADCAST to true and recreate affected processes. Environment flags take effect on startup. In-flight signed transactions and on-chain approvals can still complete. Keep receipt reconciliation running, preserve evidence and have the authorized wallet holder review open requests.
- Export filtered Activity pages as JSON. Reconcile per agent and scan against the payer, broker, provider, HCS, treasury and supplier ledgers. Check HBAR receipts, network fees, margin, ETH recipient and gas. Execution gas reflects gasUsed times effectiveGasPrice. Verify additional rollup costs separately. Mark unknown costs pending. Require independent finance approval for any refund or credit.
- Public evidence includes transaction references, amounts, fee data, digests and verdicts. Avoid personal data in public records. Never include keys, session tokens, owner codes or full scan references in issue reports. Browser wallet history retains 25 hashes per address and chain until cleared. Administrative history is append-only within the app. Host administrators can still access the database. External retention and deletion policy requires owner approval.

For non-sensitive integration problems use the [repository issue tracker](https://github.com/annie-bhaiya/veto402/issues) once enabled. Send private incidents through an owner-approved confidential channel. The public support mailbox, service status URL and contractual support hours are pending.

## Emergency stop drill (46)

A linked workspace owner with recent verification can send PUT /api/operator/team/pauses with a JSON body such as
`{"action":"fees","paused":true,"reason":"Provider outage drill"}`.
Repeat for signing and broadcast. Check the effective flags in GET /api/operator/status. Each changed flag creates an audit event. The API and worker must use the same SQLite file and release. A stop survives restart. Removing a database stop cannot lift an environment or sandbox restriction.

The fee stop suspends new charges and economic reconciliation. Signing stops new treasury preparation. Broadcast stops sending stored transactions. Stop both treasury actions during an incident. An operation already handed to a provider can complete. Existing on-chain reviews remain under wallet control. Receipt tracking continues. Review queued requests, outstanding hashes, external receipts and signer nonces before requesting a resume with paused set to false. Never resubmit through a different signer.
