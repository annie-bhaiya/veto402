# Owner decisions and external evidence

This is the handoff for the 50 numbered checks in [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md). No external publishing, customer enrollment, real signing, secret rotation, billing or live deployment was performed. Collect proof in a private release record. Never put private keys, passwords, session tokens, raw backups or one-time codes in a ticket.

## Before inviting the first developer

| Checks | What needs an owner | Evidence to retain |
|---|---|---|
| 01–05, 19 | Choose the official domain and staging origin, DNS/TLS provider, incident and confidential security contacts, service status location, support hours and repository administrators. Confirm which Azure deployment should be replaced. Approve branch protection, CI permissions, tagged releases, artifact retention and rollback. | DNS and TLS verification, reviewed revision, successful hosted workflow, route and browser checks on both origins, previous release ID |
| 06–10 | Provision distinct Supabase projects. Set exact approved callback origins, SMTP and sender records. Enable TOTP, recovery and abuse controls. Choose a verified owner ID, isolation boundary, trusted administrators and break-glass procedure. | External sign-up, resend, reset, session renewal, TOTP, logout, recovery, access removal and last-owner drill with two consenting accounts |
| 08, 20–24, 31–32 | Approve one installation per organization, assign the real data owner and choose a durable local disk and backup vault. Establish which existing account owns each database. Review all old links and rotate legacy credentials. | Inventory of installation IDs, database profiles, origins, storage and keys. Restore report and two independent customer acceptance sessions |
| 12–15 | Secure a distinct product and npm identity. Approve the software license, maintainers, scope, support matrix, release signing and package channel. Do not tell customers to install the current bare npm name. | Registry ownership evidence, reviewed package metadata, authenticated checksum and independent clean install |
| 14–19, 25–30 | Recruit an outside developer and operators using supported wallets and accessibility tools. Approve the single-supplier limitation, feedback channel, documented service levels and personal-wallet history retention. | Recorded onboarding time, usability findings, device and assistive-technology matrix, accepted fixes and explicit pilot scope |

## Before paid testnet service

| Checks | What needs an owner | Evidence to retain |
|---|---|---|
| 11, 17, 33–36, 38–41 | Select RPC, mirror, facilitator, HCS topic and upstream provider. Supply distinct funded **testnet** identities through the secret manager. Agree on daily fee and payout budgets, a deployment host, worker owner and credential custody. | Provider availability and pricing, fresh quotes, audit receipts, sponsor balances, queue and restart logs, fault-injection results |
| 35–40 | Approve an isolated funded rehearsal covering automatic, delayed, rejected and blocked transactions. Approve fee economics, credits, disputes, refund authority, data freshness and provider contracts. | Full ledger reconciliation from both customer and supplier perspectives, proof of no duplicate payout, actual gas and rollup costs, unresolved-payment register |
| 27, 32–35, 46, 49 | Name on-call and incident leads. Choose alert channels, thresholds, retention, backup schedule and recovery objectives. Rehearse a lost worker, signer rotation, incident pause, restore and rollback. | Timed restore and alert delivery, recorded stop/resume authorization and known-good images |

## Before handling real assets

| Checks | What needs an owner | Evidence to retain |
|---|---|---|
| 42–46 | Select one launch pair and controlled supplier. Commission independent reviews of contracts, deployment, API, signing and operations. Agree on independent signer custody, allowlist changes, exposure limits and emergency authority. | Verified addresses, bytecode, roles and caps, independent report, resolved findings, recovery and timelock drills |
| 47–48 | Obtain jurisdiction-specific professional advice. Approve customer terms, fees, refunds, privacy, public-chain disclosures, data deletion and incident reporting. | Signed legal and compliance decision, published notices, retention schedule and approved contracts |
| 49–50 | Approve a capped real-money canary only after all previous gates pass. Name engineering, operations, finance and business signatories and define abort criteria. | Dated approval, actual balance reconciliation and decision on further limits |

## Release record template

| Check | Owner | Environment | Build ID | Date | Evidence link | Result and risk | Approver |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

The checklist also identifies unfinished engineering work. An external decision alone never closes a technical test.
