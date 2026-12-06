# Bloxchain builder feedback

veto402 uses a governed BasicAccount on Base Sepolia. The agent signs a payout request, a distinct submitter sends it, and GuardController restricts the payout destination. RuntimeRBAC gives each signer the permissions for its part of the workflow. Larger requests use the owner’s delayed approval path.

## What worked

- The published factory catalog and SDK made it possible to create a governed account and verify that it came from the official factory.
- Separate roles for signing and submitting made the trust boundary visible. The signer can propose the payment, while the submitter can relay the signed request with its own wallet.

## What could be easier

- Include one complete example that grants the signing role, grants the submission role, configures the target allowlist, and submits one allowed and one blocked payout.
- Document how to distinguish a successful outer transaction from a failed inner action. A receipt-reading example that pairs `readInnerOutcomes` with the target contract’s event would help.
- Show how to recover the precise GuardController error from a mined revert. The outer receipt reports failure, while replaying the call against historical state exposes the allowlist error.
