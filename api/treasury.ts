import { ABIS, TxStatus, TxAction, GUARD_CONTROLLER_FUNCTION_SELECTORS as GS } from '@bloxchain/sdk';
import { createPublicClient, http, keccak256, parseAbi, toBytes, type Address, type Hex } from 'viem';
import type { Settings } from './config.js';
import { chainId, describe, relaySelector, type Payload, type Simulation, type Verdict } from './model.js';

export const accountAbi = ABIS.BasicAccount;
export const roleName = 'VETO_AGENT';
export const roleHash = keccak256(toBytes(roleName));
export const operationName = 'VETO_CAPPED_PAYOUT';
export const operation = keccak256(toBytes(operationName));
export const innerGas = 120000n;
export const relayAbi = parseAbi([
  'function pay() payable',
  'function treasury() view returns (address)',
  'function cap() view returns (uint256)',
  'function recipient() view returns (address)',
  'event Paid(address indexed recipient, uint256 amount)',
]);
export const chainClient = (url?: string) => createPublicClient({
  transport:http(url ?? 'https://sepolia.base.org', {timeout:6000, retryCount:0}),
});
export type ChainClient = ReturnType<typeof chainClient>;
export async function assertChain(client: ChainClient) {
  if (await client.getChainId() !== chainId) throw new Error('RPC is not Base Sepolia');
}
export const parts = (payload: Payload) => ({
  selector:(payload.calldata.length >= 10 ? payload.calldata.slice(0, 10) : '0x00000000') as Hex,
  params:('0x' + payload.calldata.slice(10)) as Hex,
});
export function delayArgs(payload: Payload) {
  const {selector, params} = parts(payload);
  return [payload.target, BigInt(payload.value), selector, params, innerGas, operation] as const;
}

export async function evaluate(config: Settings, payload: Payload, providerAvailable: boolean) {
  const reasons: string[] = [];
  let simulation: Simulation = 'skipped';
  let verdict: Verdict = 'blocked';
  const value = BigInt(payload.value);
  if (payload.account !== config.treasury || payload.target !== config.target) reasons.push('The account or target is outside the configured treasury policy.');
  if (payload.calldata !== relaySelector) reasons.push('This selector is outside the configured payout policy.');
  if (!config.cap || value === 0n || value > BigInt(config.cap)) reasons.push('Native value is zero or outside the configured wei cap.');
  if (reasons.length === 0) {
    if (!config.rpc || !config.agent) {
      simulation = 'unavailable';
      reasons.push('The restricted caller or Base Sepolia RPC is unavailable.');
    } else {
      const client = chainClient(config.rpc);
      try {
        await assertChain(client);
        const [onChainCap, treasury] = await Promise.all([
          client.readContract({address:payload.target, abi:relayAbi, functionName:'cap'}),
          client.readContract({address:payload.target, abi:relayAbi, functionName:'treasury'}),
        ]);
        if (onChainCap !== BigInt(config.cap!) || treasury.toLowerCase() !== payload.account) {
          throw new Error('Configured policy differs from relay');
        }
        await client.simulateContract({address:payload.account, abi:accountAbi,
          functionName:'executeWithTimeLock', args:delayArgs(payload), account:config.agent});
        await client.simulateContract({address:payload.target, abi:relayAbi,
          functionName:'pay', value, account:payload.account});
        simulation = 'passed';
      } catch (error) {
        const reverted = error instanceof Error && (error.message.includes('revert') || error.name === 'ContractFunctionExecutionError' && error.message.includes('returned no data'));
        simulation = reverted ? 'reverted' : 'unavailable';
        reasons.push(reverted ? 'The governed request or payout reverted in simulation.' : 'Base Sepolia simulation or policy verification is unavailable.');
      }
    }
  }
  if (!providerAvailable) reasons.push('The required paid market observation or its payment could not be confirmed.');
  if (simulation === 'passed' && providerAvailable) {
    verdict = config.reviewAbove && value > BigInt(config.reviewAbove) ? 'review' : 'cleared';
    reasons.push(verdict === 'review' ? 'Native value exceeds the broker’s review threshold.' : 'The guarded request and payout simulated successfully, and the paid market observation was received.');
  }
  return {verdict, simulation, reasons, action:describe(payload.calldata)};
}

export async function treasuryPolicy(config: Settings) {
  if (!config.rpc || !config.treasury || !config.target || !config.agent || !config.owner) return null;
  const client = chainClient(config.rpc);
  const address = config.treasury;
  await assertChain(client);
  const asAgent = {address, abi:accountAbi, account:config.agent} as const;
  const asOwner = {address, abi:accountAbi, account:config.owner} as const;
  const [owner, member, cap, relayTreasury, recipient, remaining, timeLock] = await Promise.all([
    client.readContract({...asAgent, functionName:'owner'}) as Promise<Address>,
    client.readContract({...asAgent, functionName:'hasRole', args:[roleHash, config.agent]}) as Promise<boolean>,
    client.readContract({address:config.target, abi:relayAbi, functionName:'cap'}),
    client.readContract({address:config.target, abi:relayAbi, functionName:'treasury'}),
    client.readContract({address:config.target, abi:relayAbi, functionName:'recipient'}),
    client.readContract({...asAgent, functionName:'getPendingTransactions'}) as Promise<bigint[]>,
    client.readContract({...asAgent, functionName:'getTimeLockPeriodSec'}) as Promise<bigint>,
  ]);
  if (owner.toLowerCase() !== config.owner || relayTreasury.toLowerCase() !== address) throw new Error('Treasury configuration differs from deployed policy');
  const pending = await Promise.all(remaining.slice(0, 30).map(async id => {
    const item = await client.readContract({...asOwner, functionName:'getTransaction', args:[id]}) as {
      releaseTime:bigint; status:number; params:{target:Address; value:bigint; executionSelector:Hex};
    };
    return { id:id.toString(), target:item.params.target, value:item.params.value.toString(),
      selector:item.params.executionSelector, releaseAt:item.releaseTime.toString(), pending:item.status === TxStatus.PENDING };
  }));
  // Query the selector allowlist directly from the account.
  const allowedTargets = await client.readContract({...asAgent, functionName:'getFunctionWhitelistTargets', args:[relaySelector]}) as Address[];
  const permission = await client.readContract({...asOwner, functionName:'getActiveRolePermissions',
    args:[keccak256(toBytes('OWNER_ROLE'))]}) as {functionSelector:Hex;grantedActionsBitmap:number}[];
  const can = (selector:Hex, action:number) =>
    permission.some(item => item.functionSelector === selector && (item.grantedActionsBitmap & 1 << action) !== 0);
  const canApprove = can(relaySelector,TxAction.EXECUTE_TIME_DELAY_APPROVE) && can(GS.APPROVE_TIMELOCK_EXECUTION_SELECTOR,TxAction.EXECUTE_TIME_DELAY_APPROVE);
  const canReject = can(relaySelector,TxAction.EXECUTE_TIME_DELAY_CANCEL) && can(GS.CANCEL_TIMELOCK_EXECUTION_SELECTOR,TxAction.EXECUTE_TIME_DELAY_CANCEL);
  return {address, owner, agent:config.agent, role:roleName, agentAuthorized:member, cap:cap.toString(),
    target:config.target, recipient, allowedTargets, timeLockSeconds:timeLock.toString(), pending, canApprove, canReject};
}
