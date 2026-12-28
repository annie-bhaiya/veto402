# Network setup

Open **Dashboard → Wallet** to choose a network, connect and approve the switch. Verify the network with the recipient before sending. Wallet supports native coins only. It does not bridge assets. The network picker affects personal transfers only.

| Network | Mainnet ID | Testnet | Testnet ID | Governed treasury |
|---|---:|---|---:|---|
| Ethereum | 1 | Sepolia | 11155111 | ETH |
| Base | 8453 | Base Sepolia | 84532 | ETH |
| Arbitrum One | 42161 | Arbitrum Sepolia | 421614 | ETH |
| OP Mainnet | 10 | OP Sepolia | 11155420 | ETH |
| Polygon | 137 | Amoy | 80002 | Wallet only |
| BNB Smart Chain | 56 | BSC Testnet | 97 | Wallet only |
| Avalanche C-Chain | 43114 | Fuji | 43113 | Wallet only |
| Linea | 59144 | Linea Sepolia | 59141 | Wallet only |
| Scroll | 534352 | Scroll Sepolia | 534351 | Wallet only |
| Unichain | 130 | Unichain Sepolia | 1301 | Wallet only |

## Configure a treasury

Each deployment uses one EVM chain for governed payouts and one Hedera network for HBAR fees and HCS audit records. The defaults are Base Sepolia and Hedera Testnet. The recorded demo only runs on the default pair.

1. Create a separate deployment for the new pair. Use a dedicated database and credentials. Keep the existing state and worker on their original networks. For Compose use a separate project name and web port to isolate the volume and endpoint.
2. Choose a treasury row above. For example, to use Arbitrum Sepolia, set these values in the API and worker environment. Replace the placeholder with your provider's RPC URL.

```dotenv
VETO_CHAIN_ID=421614
EVM_RPC_URL=https://your-rpc.example
VETO_HEDERA_NETWORK=testnet
VETO_ALLOW_MAINNET=false
STATE_PATH=data/arbitrum-sepolia-testnet.sqlite
```

3. Run `npm run build` and `npm run deploy -- catalog` to check the RPC chain ID and Bloxchain deployments. Configure a matching governed account, payout relay and all TREASURY_* values from that chain. Never reuse addresses on the assumption that the same contracts exist. Confirm owner, supplier, submitter and caps in Treasury. Fund the signing accounts for gas on that chain.
4. For paid checks, configure the matching Hedera broker, payer, HCS topic, mirror and compatible x402 facilitator and upstream provider. Confirm the provider supports the selected chain's WETH market. Mainnet HBAR requires an explicit HTTPS BLOCKY402_URL for a supporting facilitator. Validate the actual quote and network before authorizing a fee.
5. Check `/api/config` on the web deployment. Register the agent, set limits and create a key there. Copy the network-specific SDK snippet under Developers. Export VETO_CHAIN_ID and VETO_HEDERA_NETWORK to MCP and payer CLI processes. Server-side SDK clients must pin the same chainId and network. Run a free simulation before enabling paid checks or automated submission.

For either mainnet, intentionally set `VETO_ALLOW_MAINNET=true` on relevant processes and `allowMainnet: true` on SDK clients. Use a new veto_live_ key. A live EVM treasury can spend real ETH even with testnet HBAR. A live Hedera payer can spend real HBAR even when checking a test payout. Keep automation disabled until the deployment, policy and signing setup have been verified. Personal wallet mainnet transfers have their own confirmation independent of server settings.
