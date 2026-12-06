# veto402 for ETHGlobal Agentic Markets

## Project description

veto402 lets an operations agent pay suppliers under rules its team controls. The customer’s agent can buy a payment check with HBAR over x402 on Hedera Testnet. The broker pays for market data, evaluates the proposed Base Sepolia transaction, and writes the check and cost evidence to Hedera Consensus Service. A separate agent signs the payout and a restricted submitter sends it. Bloxchain’s governed account enforces who can act and where the money can go. Larger payouts require an owner’s approval after a waiting period.

## What judges can verify

| ETHGlobal criterion | What to show |
| --- | --- |
| Technicality | The broker binds its clearance to the exact payout. The worker verifies it before submitting, and the on-chain account independently enforces the signer permissions and payment destination. Open the [architecture and setup](README.md#architecture) and the [recording guide](README.md#record-the-qualification-video). |
| Originality | The payment check is an input another agent can buy. The broker pays its own data supplier, while a separately governed account controls whether the customer’s bill is paid. |
| Practicality | Start with a recurring infrastructure bill. Use the review example to show how a larger payment waits for the account owner. The public Base Sepolia examples are direct treasury submissions. The paid Hedera scan is a separate workflow. |
| Usability | [Compare the on-chain outcomes](http://localhost:8088/demo?view=judge) with one click. The screen links both transactions, explains who authorized them, and can request a live unpaid x402 quote. |
| Memorable moment | Change just the payout destination. The approved supplier gets 123 wei, and the unfamiliar address gets zero. |

## Partner evidence

- **ParticleCS.** The public Base Sepolia treasury was created by the official Bloxchain factory. The two transactions use the same treasury, agent, submitter and payout amount. The approved action produced a `Paid` event. The other transaction reverted, and historical replay verifies `TargetNotWhitelisted`. [Approved receipt](https://sepolia.basescan.org/tx/0x0ed19bdf038d3f4eeccfcd811b36be0c273c71400b4141d5d26d63080fdeda1b) · [Rejected receipt](https://sepolia.basescan.org/tx/0x7265528a95ec06a86e1b08cfaff54cfdff4a9882393bce7109bdfb97c9b261ad) · [Builder feedback](FEEDBACK.md).
- **Hedera.** The app can request a live HBAR quote and links to the funded broker account and audit topic. The walkthrough’s revenue and margin are examples. The Most Profitable Agent track requires a settled payment from a counterparty other than the builder, together with a verified expense and ledger. Add those HashScan receipts before claiming external revenue or qualification for that prize. [Official partner requirements](https://ethglobal.com/events/agenticmarkets/prizes).

## Recording and submission

- Open the [recording walkthrough](http://localhost:8088/demo?view=on-chain). Use the timed rundown in the [README](README.md#record-the-qualification-video). Record 2–4 minutes at 720p or higher with your own narration.
- Use the [public repository](https://github.com/annie-bhaiya/veto402) and verify it includes the demo changes and [FEEDBACK.md](FEEDBACK.md) before submitting. Submit the [Bloxchain Builder Feedback Form](https://forms.gle/DKkTisEkeEeh7nay7) and record its completion in the submission only after it is sent.
- Confirm the selected track in the Hacker Dashboard. Keep the commit history, disclose pre-existing work if applicable, and add the team’s account of who built and directed the project.

The deadline listed by ETHGlobal is **6 December 2026 at 12:00 p.m. EST (10:30 p.m. IST)**. [Official submission and judging guide](https://ethglobal.com/events/agenticmarkets/info/details).

## AI tool disclosure draft

Codex assisted with the Bloxchain integration and verification in `api/treasury.ts` and `scripts/`, the frontend in `web/src/`, and project documentation. The builder directed the product workflow and demo revisions, configured and funded the testnet accounts, and supplied the submission requirements. Confirm other team contributions and any other AI use before submitting this disclosure.
