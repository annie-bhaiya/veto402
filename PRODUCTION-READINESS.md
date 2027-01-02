# veto402 production readiness

**Review date** 29 December 2026 · **Repository baseline** `c948667` · **Decision** Hold public onboarding and real-money automation.

The smallest credible release is an invited developer sandbox for one organization per isolated deployment. Start with free simulations on Base Sepolia and Hedera Testnet. Explicitly disable personal mainnet sends, paid checks and execution in this tier. Introduce paid testnet checks, shared team hosting and live funds as separate release decisions. The work below assumes a hosted developer product. A self-hosted release can substitute documented installation, upgrade and operating procedures for managed infrastructure.

## Implementation update · 29 December 2026

**18 local passes and 32 owner gates.** A check mark covers the isolated, single-organization pilot only. An unchecked item can include implemented code and tests. Its remaining release criteria depend on external infrastructure, review, account access, credentials, real users or an owner decision. These counts do not measure percentage readiness. Live financial use remains on hold.

Read [the pilot guide](PILOT.md) for operation and [the owner action register](OWNER-ACTIONS.md) for required decisions and evidence. The original criteria are preserved below each stage. See [the changelog](CHANGELOG.md) for migration notes.

| Local verification | Result |
|---|---|
| Build and regression | Node 24, TypeScript, web/API and SDK builds. See tests/workspace.test.ts for workspace, budget, review, assurance and receipt cases |
| Browser | Edge, Firefox and WebKit at 390 and 1280 px. Synthetic session, real in-memory app routes, invitation, developer key and three SDK fixture outcomes. No outside accounts used |
| Containers | Both Docker images built. Health, deep links, auth configuration, version headers and developer contract passed through Nginx before and after API restart. QA containers stopped |
| Release | Packed SDK installed into a temporary consumer. SHA-256 checksum generated. SBOM generated after aligning the ws override. A transitive crypto-js deprecation warning remains |
| State | Temporary SQLite snapshot encrypted, restored to a fresh path and checked. Existing local preview snapshot saved before migration. One local operator retained as owner. One legacy key now has read and simulation access |
| Benchmark | On this machine with 10,000 synthetic rows and 20 agents in memory, p95 policy lookup took 0.67 ms and review-batch selection took 1.54 ms over 100 runs. This excludes RPC and durable disk I/O |

## Original audit evidence and limits

| Check | Observed result | Implication |
|---|---|---|
| [README-linked Azure host](https://veto402-agenticmarkets.azurewebsites.net/demo) | After retry, GET / and /demo returned 200. /dashboard, /docs and /api/auth/config returned 404. /api/health and /api/ready returned 200. /api/config returned Hedera Testnet, acceptsPayments false and no chainId. | The published URL does not expose the current product contract. Confirm which deployment should be canonical. HTTP results alone do not establish the reason. |
| Local preview | The dashboard reached sign-in and all three demo routes loaded with the local API. The example also completed all three scenarios during an API outage. | No verified new customer, live transfer or production session was used. |
| Node 24.18.0 | All 14 tests passed. Typecheck, web build, API build, SDK build and package dry run passed. | Coverage includes policy, payment claims, recovery, network guards and wallet checks. At the original baseline browser checks were manual. Docker was unavailable for container validation during the initial audit. See the new results above. |
| Package distribution | Local SDK is 0.3.0. Public [npm metadata](https://registry.npmjs.org/@veto402%2fsdk/0.1.10) identifies 0.1.10 with [a Stellar/Soroban project](https://github.com/MuhamadHamzah/Veto402). Local docs use a tarball. | Resolve product and package identity before asking anyone to install by name. Registry ownership and naming rights remain unverified. |
| Operating model | One configured network pair, treasury and fixed supplier per deployment. Linked users share operator privileges. The wallet network picker is separate from treasury configuration. | Multiple agents do not establish independent customer workspaces. |

Unchecked items are release criteria or verification requests. External controls may already exist. This was a code, documentation, build and public availability review. Private cloud settings, provider contracts, disaster recovery, signing infrastructure, legal obligations and independent assessments need separate evidence.

## A · Before inviting outside developers

### A1 · Release engineering and availability — platform

- [ ] **01 · Owner gate** — Choose a canonical domain, ownership contacts, support mailbox and separate staging and production origins. Update README, dashboard links, SDK examples, callback URLs and provider allowlists together.

  Confirm domains, contact addresses, DNS, provider access and callback allowlists.

- [ ] **02 · Owner gate** — Deploy web and API from the same reviewed revision. Test deep links, browser refresh, API prefix rewriting, TLS, static asset cache invalidation, CSP, CORS where needed, and proxy timeouts. Check the SPA and JSON response schemas, including auth configuration, after every deployment.

  Both Docker images built and passed route and configuration checks before and after API restart. Public release, TLS and CDN behavior require approved infrastructure.

- [ ] **03 · Owner gate** — Add a build ID and supported API version. Run synthetic sign-in and free preflight against staging and monitor the public routes independently. Keep liveness lightweight. Report database, auth, RPC, payment provider, mirror, topic and worker capability separately. Today readiness only performs a SQLite read (`api/app.ts`, `api/store.ts`).

  Build ID, API v1 headers, operator metrics and scripts/bootstrap-check.mjs are present. `/ready` reports database, auth, RPC, facilitator, provider, payment, mirror, audit-topic configuration and worker heartbeat freshness separately; database availability remains the readiness gate and `/health` remains lightweight. Configure synthetic staging identity and external monitoring, and verify provider and mirror reachability from the deployed environment.

- [x] **04 · Local pass** — Handle missing and slow services with bounded timeouts, actionable retries, support IDs and a visible degraded state. Keep protected actions closed when settings are unknown. Document local frontend plus API startup, ports, callback origin and the difference between local preview and a funded broker.

  Session outages now remain retryable. API requests have support IDs, auth has timeouts and payment actions stay closed when settings are missing. Demo and auth recovery tests pass.

- [ ] **05 · Owner gate** — Require CI for clean installation, type checks, tests, SDK packaging, both container builds, Compose health, browser workflows and upgrade/rollback smoke tests. `.github/workflows/check.yml` covers these local checks. Protect release branches, review dependency changes, inventory licenses, scan build artifacts for secrets, record provenance and retain the last known good release.

  GitHub Actions checks include browser and SDK verification, container restart, SBOM generation and secret pattern checks. Configure repository controls, signing and retention, and record a successful hosted run before release.


### A2 · Identity and customer boundaries — identity and backend

- [ ] **06 · Owner gate** — Separate Supabase projects or equivalent isolation for development, staging and production. Parameterize the project URL and publishable key in `api/auth.ts` and synchronize both CSP configurations in `api/main.ts` and `web/nginx.conf`. Keep privileged credentials server-side.

  Supabase origin and publishable key are configurable, including container and combined-server CSP. Provision and validate separate projects.

- [ ] **07 · Owner gate** — Verify sign-up from an external email domain, confirmation, resend, sign-in, password reset, expired links, session renewal, logout and recovery. Configure production SMTP, sender authentication, approved redirects, rate limits and abuse controls. See [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp) and the [production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).

  Resend, password reset, recovery and enrollment UI added. External delivery, SMTP, real account recovery and session renewal await inbox and provider access.

- [ ] **08 · Owner gate** — For a pilot, isolate every organization's database, secrets, operator links, treasury, worker, origin and network. Restrict enrollment and document individual offboarding. Do not issue a deployment-wide operator code to unrelated customers. For shared hosting complete B1 first.

  Dedicated database and deployment identity guard, local offboarding, single-use invitations and restricted pilot mode added. Provision isolated infrastructure per customer.

- [ ] **09 · Owner gate** — Enforce MFA and recent verification for privileged changes. Test account recovery, operator removal and emergency loss of the final administrator. Keep application membership distinct from on-chain owner authority.

  TOTP, 15-minute step-up checks and owner protection covered with synthetic claims. Real enrollment and recovery drill still required.

- [x] **10 · Local pass** — Verify server-side access rules for every user, agent key and scan type. Explicitly decide whether anonymous scans and lookup by reference are a supported product. Define returned fields, retention and sharing rules. Keep sensitive references out of analytics, logs and referrers.

  Isolated database tests cover overlapping labels and IDs, unrelated keys, revoked users and scan visibility. External pilot requires authenticated scans. Public test deployments retain reference lookup.

- [x] **11 · Local pass** — Set budgets and rate limits per identity, organization, API key and source for enrollment, operator linking, public simulations, receipt checks, scanning and polling. Cap concurrency and upstream spend. Return useful 429 responses and retry guidance. See [OWASP API Security](https://owasp.org/API-Security/editions/2023/en/0x11-t10/).

  Per-process workspace, IP, member, key and agent quotas, concurrency cap, retry hints and fee ceilings added. Verify edge proxy settings and tune limits in staging.


### A3 · Developer distribution and first success — SDK and developer experience

- [ ] **12 · Owner gate** — Confirm a name and package scope under team control. Until then distribute only a verified, versioned archive with checksum and exact install instructions. Update every import, snippet, README, generated example and MCP guide together. Test the installed artifact in a clean consumer project outside this monorepo.

  SDK marked private. Archive, checksum and clean installation verified. Registry ownership and final name require approval.

- [ ] **13 · Owner gate** — Set package license, repository, maintainers, support policy, supported Node versions, semver, release notes, deprecation policy and signed release tags. Use [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) when publishing through npm. Verify the registry artifact after release.

  Repository metadata, private packaging, proposed version policy and changelog added. Decide license and maintainers before signed registry distribution.

- [x] **14 · Local pass** — Offer a resettable sandbox with sample supplier, funded test infrastructure or clear faucet guidance, and test-only credentials. Provide a free path to create an agent, issue a key, read policy, simulate allowed/review/blocked requests and see the reasons without a wallet.

  npm run sandbox starts a fresh test-only workspace. Browser suite verifies key creation and three policy outcomes without real transfers. Supabase still handles sign-in.

- [x] **15 · Local pass** — Publish a versioned API contract and executable examples for SDK, raw HTTP and MCP. Specify auth, headers, chain IDs, units, error codes, timeouts, 402 settlement, idempotency scope, status transitions, receipt fields, retry behavior and migration policy. Test documentation snippets in CI.

  OpenAPI 3.1 developer contract at /openapi.json, HTTP and SDK scripts, MCP stdio tests and operating guide added. External publication follows hosting approval.

- [x] **16 · Local pass** — Define cancellation, polling limits, retryable errors and request IDs. Persist the original idempotency key and scan reference through process restarts. Test lost responses after payment and after submission. Never infer that a timeout means funds did not move.

  SDK cancellation, 60-second polling, request ID and retry metadata and recovery instructions added. Existing persisted idempotency and repeat-queue tests pass.

- [x] **17 · Local pass** — Give keys separate read, simulate, buy-check and request-execution permissions, expiration, rotation overlap, last-use history, revocation and spend caps. Today enabling automation applies to all active keys of an agent. Explain the original-key requirement for a queued scan (`api/agents.ts`).

  Read, simulate, buy and execute scopes, per-key daily fee caps, expiration, last use, overlap and revocation implemented. Legacy keys migrate to read and simulate.

- [x] **18 · Local pass** — Make MCP read-only by default in examples. Preserve explicit paid and execution opt-ins. Show network, recipient, amount, maximum fee, scan identity and digest before authorizing side effects. Keep signing keys out of model context and tool output. Test duplicate calls and declined approvals.

  Read-only MCP default plus separate opt-ins and confirmation inputs. Stdio tests exercise a declined execution, repeated approved calls and a single queue identity. The host must obtain real human consent.

- [ ] **19 · Owner gate** — Publish an issue tracker, security contact, service status, quickstart troubleshooting, testnet limitations, data practices and support expectations. Test the full first-run journey with a developer unfamiliar with the product.

  Operating guide covers diagnostics and private escalation. Confirm support contacts, issue hosting and status page.


**Exit test** — From a clean machine and outside email address, a pilot developer installs the correct artifact, signs in, completes all three free outcomes, revokes the key and verifies loss of access. Repeat after a deployment and an API outage.

## B · Before hosting multiple teams

### B1 · Workspaces, roles and auditability — product and backend

- [x] **20 · Local pass** — Implement organizations, workspaces, membership, expiring invitations, acceptance, removal, ownership transfer, last-owner protection and environment switching. Replace shared-code enrollment. `api/auth.ts` currently records user ID and proof. `api/agents.ts` lists all agents and key metadata for a linked operator.

  One organization per origin. Team supports single-use invitations, six roles, member changes, offboarding and ownership transfer. Switch installations by origin.

- [x] **21 · Local pass** — Define and enforce a role matrix for organization owner, administrator, developer, payment operator, approver and read-only auditor. Decide who may change limits, enable automation, create keys, approve payouts, see costs and export records. Separate policy authoring from approval where required.

  Role checks run server-side. Only a distinct privileged member can approve a proposed limit increase under dual control. Wallet ownership remains an independent check.

- [x] **22 · Local pass** — Scope agents, names, keys, policies, scans, budgets, idempotency, receipts, jobs, reviews, notifications, exports and billing to a workspace and environment. Bind the correct treasury, supplier and network to each. Derive scope from authenticated membership or key. Include background workers and support tooling.

  Dedicated installation boundary covers records, keys, events, assignments and queues. Billing and shared-database hosting are outside the isolated pilot.

- [ ] **23 · Owner gate** — Migrate existing data into an explicit workspace with verified ownership. Test two organizations with overlapping agent names and request IDs, removed members, stale sessions and key rotation. Require isolation tests for reads, writes, queues and exports.

  One preexisting local link verified and migrated. Two isolated in-memory installations passed access tests. Confirm ownership before any hosted migration.

- [ ] **24 · Owner gate** — Record actor, workspace, timestamp, change, reason, previous/new values and correlation ID for administrative actions. Include invites, key lifecycle, policy revisions, automation, review actions and emergency pauses. Protect audit history from modification and redact secrets. On-chain payment evidence covers only part of this history.

  Append-only SQLite events, actor history, policy diffs, membership reasons, key lifecycle and wallet intent logging implemented. Approve independent archive and retention. Wallet intent alone is not settlement evidence.


### B2 · Team operations and UX — product and frontend

- [x] **25 · Local pass** — Show workspace, active environment, governed network, supplier and connected wallet consistently. Clearly distinguish personal wallet sends from governed payments. Gate or remove real mainnet actions in sandbox mode. Wallet selection alone does not switch the treasury.

  Workspace, sandbox, chain, supplier, connected wallet and transfer warnings added. Sandbox excludes personal mainnets and disables execution.

- [x] **26 · Local pass** — Replace the latest-100 activity calculation with authoritative outstanding-review counts. Add cursor pagination, search, date/agent/status filters, export and direct links. Test an outstanding review older than 100 scans (`web/src/dashboard.tsx`, `api/store.ts`).

  All outstanding reviews counted independently of latest activity. Cursor pages, search, dates, agent and status filters, JSON page export and older-than-100 regression tested.

- [ ] **27 · Owner gate** — Add assignment, reminders, escalation and notifications for pending reviews, released timelocks, expiring clearances, failed payments, low funds and policy changes. Document what happens to existing reviews after access is revoked.

  Dashboard warnings, review assignment and overdue follow-ups implemented. The monitor detects policy changes, overdue reviews, review availability, expiring clearances, payment failures and configurable low balances. Configure scheduling, thresholds and delivery channels.

- [x] **28 · Local pass** — Support safe ETH/wei and HBAR/tinybar entry, exact confirmation amounts, human-readable units, fees, recipient, transaction status and explorer links. Keep a recoverable receipt history beyond a browser tab. Test wrong wallet, wrong network, cancellation and interrupted sessions.

  Exact integer unit previews, per-chain receipt history, clear-history control and gas displays implemented. Transaction tests cover wallet and network changes.

- [ ] **29 · Owner gate** — Validate responsive layouts, keyboard navigation, focus return, screen readers, reduced motion, zoom, contrast, loading, empty and error states across supported browsers and wallets. Automate the most consequential journeys.

  Edge, Firefox and WebKit checks passed at 390 and 1280 pixels with keyboard and reduced-motion paths. Complete human assistive technology, browser zoom and physical-wallet verification.

- [x] **30 · Local pass** — Choose whether multiple suppliers or treasuries belong in the first release. If required, add verified destination enrollment, change approval, per-destination limits and a contract migration process. Otherwise publish the fixed-supplier restriction prominently.

  First release stays with one fixed supplier per isolated installation. Documented in PILOT.md.


**Exit test** — Two independently administered organizations complete onboarding and offboarding. Neither can see or affect the other's agents, jobs, budgets, receipts or audit exports. A removed member loses access without disrupting other users.

## C · Before paid checks or unattended execution, starting on testnet

### C1 · Persistence and worker reliability — platform and payments

- [ ] **31 · Owner gate** — Choose a durable state architecture. Current SQLite uses WAL and a database-wide unique index allowing one pending execution. Keep the API and worker on one host with durable local storage for a bounded pilot, or migrate to a transactional service such as managed PostgreSQL before multi-host scaling. Verify the actual Azure mount and replica count. [SQLite WAL](https://sqlite.org/wal.html) requires same-host coordination. [Azure App Service storage](https://learn.microsoft.com/en-us/azure/app-service/configure-custom-container?pivots=container-linux) can be shared across instances.

  Single-host WAL architecture and single pending transaction retained for bounded pilot. Verify actual disk durability, replica count and recovery plan.

- [ ] **32 · Owner gate** — Add versioned migrations, integrity checks, encrypted backups, restore tests, retention and recovery targets. During restoration, reconcile external receipts and signer nonces before resuming the queue. Prove restart and rollback preserve idempotency and budget reservations.

  Workspace schema v1, additive migration, encrypted snapshot and integrity-checked restore verified. Approve vault, schedule, retention, RPO and restore rehearsal.

- [ ] **33 · Owner gate** — Deploy a supervised worker with isolated signing credentials, heartbeat, graceful shutdown, restart policy and alerting. Compose provides API, web and tools. Confirm a separately managed worker exists or add one. Prevent multiple independent submitters from racing the same signer.

  Supervised Compose worker profile with isolated key mounts, heartbeat and restart added. No funded worker was started.

- [x] **34 · Local pass** — Bound reconciliation batches, index common queries and benchmark policy evaluation against long histories. Add backoff, retry limits, stuck-job escalation and audited manual resolution. Replace silent reconciliation catches in `api/main.ts` and `scripts/treasury.ts` with actionable telemetry.

  Indexed policy lookups, bounded reconciliation batches, backoff, deferred settlement records after 12 passes, audited operator resumption and a repeatable 10,000-row benchmark.

- [ ] **35 · Owner gate** — Measure queue latency against the 120-second clearance lifetime in `api/broker.ts`. Handle expiry, worker downtime and a stuck pending transaction without duplicate payouts or silent recharging. Preserve per-signer ordering if concurrency is increased.

  Expiry beyond 120 seconds, pause and resume, duplicate enqueue, retries and retained reservations tested with fixtures. Funded queue latency and stuck-nonce drills require an approved test environment.


### C2 · Settlement and economics — payments and finance

- [ ] **36 · Owner gate** — Verify facilitator, provider, mirror, HCS topic permissions, chain RPC, supported market, funded accounts, fee ceilings and fallback policies for each offered pair. Configuration presence alone cannot prove settlement. Verify that upstream data actually supports the product claims.

  Provide approved facilitator, funded accounts, RPC, topic, mirror and market provider. No third-party charges were initiated.

- [x] **37 · Local pass** — Document exactly what a paid check buys. Current evaluation uses availability of the paid observation alongside simulation (`api/treasury.ts`). Specify data freshness, validity and what decision it affects. Avoid implying broader fraud detection.

  Guide and web docs describe the observation, separate charges and the absence of a freshness guarantee or text-based fraud score.

- [ ] **38 · Owner gate** — Reconcile incoming HBAR, provider charges, network fees, published audit, margin, treasury ETH and gas by customer and scan. Define pricing, receipts, minimum margin, fee changes, failed-check refunds or credits, disputes and customer support authority.

  HBAR margin and receipt links supplemented with finalized execution and review gas. Finance must reconcile actual network surcharges and approve fees, credits and disputes.

- [ ] **39 · Owner gate** — Test delayed mirror data, provider outage after charge, duplicate delivery, HCS failure, restart during each external write, expired quotes, network mismatch, policy change and key revocation. Verify one economic charge and at most one intended payout per accepted request.

  Covered provider failures, persistent claims, duplicate calls, expiry, policy revisions and revocation locally. Complete the failure matrix at external write boundaries with a funded testnet harness.

- [ ] **40 · Owner gate** — Distinguish queued, signed, submitted, included, finalized, reverted, replaced, dropped and unresolved states. Define network-specific finality and reorganization handling. Current reconciliation consumes transaction receipts (`api/execution.ts`). Test delayed approvals, rejection, cancellation and budget release.

  Finalized canonical blocks, reorg handling, receipt stages and conservative nonce classification added. Missing transactions keep their reservations. Validate finality and replacement evidence on the chosen funded network.

- [x] **41 · Local pass** — Publish reliable status delivery. Polling with documented retry limits can serve a pilot. If offering webhooks, add authenticated delivery, event IDs, replay protection, retries, delivery logs and a recovery endpoint.

  Polling is the pilot channel. Bounded waits, caller cancellation, status lookup and rate-limit recovery documented. No webhook promise.


**Exit test** — Run a funded testnet scenario for automatic payment, delayed approval, rejection and block. Repeat with service interruptions. Reconcile every receipt and balance, prove no duplicate charge or payout and demonstrate recovery to an operator.

## D · Before live funds

- [ ] **42 · Owner gate** — Limit launch to one verified network pair. Independently validate chain IDs, factory provenance, deployed bytecode, roles, supplier, payout cap, spending limits, timelock, recovery authority and explorer records. Do not infer governed support from wallet support. Keep all other combinations disabled until independently verified.

  External pilot restricted to Base Sepolia and Hedera Testnet. Verify deployment provenance and every role before any live network approval.

- [ ] **43 · Owner gate** — Obtain independent review of `contracts/CappedPayout.sol`, Bloxchain configuration, worker, payment authorization and end-to-end controls. Test contract invariants, role changes and emergency procedures. Document which limits are on-chain and which rely on the API and worker.

  Independent contract, API, worker, custody and operational assessment required.

- [ ] **44 · Owner gate** — Define custody and key ownership. Separate owner, recovery, agent, broadcaster, payer, broker and clearance credentials. The worker currently loads agent and submitter keys in one process. Use managed signing or equivalent isolation, least privilege, approved rotation and tested recovery. Keep owner authority outside automation.

  Separated worker mounts and operator runbook added. Select custody, implement independent signing infrastructure and rehearse key loss.

- [ ] **45 · Owner gate** — Set per-payment, agent, treasury, organization, fee and daily exposure limits. Include pending reviews and concurrent submissions. Require independent approval for limit increases and supplier changes. Start with low limits and manual approval.

  Workspace, per-agent, per-key and per-payment controls plus second-person approvals implemented. Owner must approve actual limits and signer authority.

- [ ] **46 · Owner gate** — Provide emergency stops for new fees, signing and broadcasting. Document their effect on already submitted transactions and outstanding on-chain reviews. Rehearse signer loss, suspicious activity, provider outage and rollback before enabling funds.

  Separate startup stops for fees, signing and broadcast, pause regression and incident instructions added. Live incident rehearsal requires assigned operators.

- [ ] **47 · Owner gate** — Review privacy and public-chain disclosures. `api/broker.ts` publishes derived identifiers, transaction and cost evidence. Minimize linkable data, establish retention and deletion rules, and explain what cannot be removed from public networks.

  Public evidence fields, local history controls and privacy considerations documented. Approve formal retention and deletion policy.

- [ ] **48 · Owner gate** — Obtain jurisdiction-specific professional review of custody, payment services, sanctions and customer screening, tax, data protection, supplier contracts and incident reporting. Record which obligations apply to the chosen operating model. Publish terms, privacy notice, fee/refund rules and risk disclosures before collecting funds.

  Professional jurisdiction review and published legal agreements need external decisions.

- [ ] **49 · Owner gate** — Set uptime and recovery objectives, support hours and on-call ownership. Instrument request latency, settlement lag, provider errors, queue age, worker heartbeat, stale approvals, balance thresholds, reconciliation differences and failed callbacks. Test alerts and publish incident communications procedures.

  Proposed objectives, operator metrics, smoke scripts and monitor exit codes added. Provide paging integration, incident staffing and approved thresholds.

- [ ] **50 · Owner gate** — Run an approved, tightly capped canary after all preceding gates pass. Verify actual recipient balances and costs, then require named engineering, operations and business sign-off before increasing limits or enabling unattended execution.

  No live canary or release authorization. Only proceed after all prior gates have evidence.


## Later or customer-dependent

Enterprise SSO and SCIM, custom roles, audit streaming, regional data controls, compliance reports, additional language SDKs, hosted MCP, additional networks and self-service billing should follow customer requirements. For a commercial hosted plan, define quotas, invoices, cancellations, support tiers and data export before selling it. These features need not delay an isolated free pilot.

## Release record

For each applicable item record an owner, environment, build ID, evidence link, date, decision and remaining risk. Review the following unknowns first with the deployment owner: intended production domain, Azure release revision and storage, Supabase email configuration, registry ownership, worker location, current backups, alert coverage and independent audit status.
