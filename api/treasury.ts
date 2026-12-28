import {selected} from './networks.js';
import { ABIS, readInnerOutcomes, TxStatus, TxAction, GUARD_CONTROLLER_FUNCTION_SELECTORS as GS } from '@bloxchain/sdk';
import { BaseError, ContractFunctionRevertedError, createPublicClient, decodeFunctionData, http, keccak256, parseAbi,
  parseEventLogs, toBytes, TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hex, type TransactionReceipt } from 'viem';
import type { Settings } from './config.js';
import { basescan, chainId, describe, relaySelector, type ParticleCheck, type Payload, type Result, type Simulation, type Verdict } from './model.js';

export const accountAbi = ABIS.BasicAccount;
export const roleName = 'VETO_AGENT';
export const roleHash = keccak256(toBytes(roleName));
const submitterRole = keccak256(toBytes('VETO_SUBMITTER'));
const ownerRole = keccak256(toBytes('OWNER_ROLE'));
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
const guardError = parseAbi(['error TargetNotWhitelisted(address target, bytes4 functionSelector)']);
export function payoutEvent(receipt: TransactionReceipt, payload: Pick<Payload,'target'|'value'>) {
  return parseEventLogs({abi:relayAbi, logs:receipt.logs.filter(log => log.address.toLowerCase() === payload.target),eventName:'Paid'})
    .find(log => log.args.amount === BigInt(payload.value));
}
export const chainClient = (url?: string) => createPublicClient({
  transport:http(url ?? selected.info.rpc, {timeout:6000, retryCount:0}),
});
export type ChainClient = ReturnType<typeof chainClient>;
export async function assertChain(client: ChainClient) {
  if (await client.getChainId() !== chainId) throw new Error('RPC does not match '+selected.info.name);
}
export const parts = (payload: Payload) => ({
  selector:(payload.calldata.length >= 10 ? payload.calldata.slice(0, 10) : '0x00000000') as Hex,
  params:('0x' + payload.calldata.slice(10)) as Hex,
});
export function delayArgs(payload: Payload) {
  const {selector, params} = parts(payload);
  return [payload.target, BigInt(payload.value), selector, params, innerGas, operation] as const;
}

type Permission = {functionSelector:Hex;grantedActionsBitmap:number};
const grant = (permissions:Permission[], action:number, selector:Hex) =>
  [relaySelector, selector].every(required => permissions.some(item =>
    item.functionSelector === required && (item.grantedActionsBitmap & 1 << action) !== 0));

export async function particlePreflight(config: Settings, payload: Payload) {
  const checks: ParticleCheck[] = [];
  const value = BigInt(payload.value);
  const review = config.reviewAbove !== undefined && value > BigInt(config.reviewAbove);
  const record = (label: string, passed: boolean, good: string, bad: string) =>
    checks.push({label, status:passed ? 'passed' : 'blocked', detail:passed ? good : bad});
  const result = (simulation: Simulation) => ({
    route:(simulation === 'passed' ? (review ? 'review' : 'automatic') : 'blocked') as 'automatic'|'review'|'blocked',
    checks,simulation,
  });
  record('Payout request',payload.account === config.treasury && payload.calldata === relaySelector && value > 0n,
    'The request uses the configured treasury and payout selector.','The request does not match the treasury, payout selector or positive value requirement.');
  if (checks[0].status === 'blocked') return result('skipped');
  if (!config.rpc || !config.agent || !config.target || !config.cap) {
    checks.push({label:'Treasury network access',status:'unavailable',detail:'Treasury policy or RPC settings are incomplete.'});
    return result('unavailable');
  }
  const wallet = review ? config.owner : config.submitter;
  const client = chainClient(config.rpc);
  let checkpoint = 'Treasury network policy reads';
  try {
    await assertChain(client);
    const blockNumber = await client.getBlockNumber();
    const asAgent = {address:payload.account,abi:accountAbi,account:config.agent,blockNumber} as const;
    const relay = {address:config.target,abi:relayAbi,blockNumber} as const;
    const [allowed, cap, treasury, recipient] = await Promise.all([
      client.readContract({...asAgent,functionName:'getFunctionWhitelistTargets',args:[relaySelector]}) as Promise<Address[]>,
      client.readContract({...relay,functionName:'cap'}),
      client.readContract({...relay,functionName:'treasury'}),
      client.readContract({...relay,functionName:'recipient'}),
    ]);
    record('GuardController allowlist',payload.target === config.target && allowed.some(item=>item.toLowerCase() === payload.target),
      'GuardController allows this payout target.','GuardController policy excludes the requested payout target.');
    record('Payout limit and recipient',treasury.toLowerCase() === payload.account && cap === BigInt(config.cap) && value <= cap &&
      (!config.recipient || config.recipient === recipient.toLowerCase()),
    'The payout is within the deployed wei cap and the relay is bound to the treasury.',
    'The deployed cap, treasury or recipient differs from the requested policy.');
    if (checks.some(check=>check.status === 'blocked')) return result('skipped');

    checkpoint = 'RuntimeRBAC permissions';
    const executionHandler = GS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR;
    const counterpartRole = review ? ownerRole : submitterRole;
    const [agentMember, agentGrants, counterpartMember, counterpartGrants] = await Promise.all([
      client.readContract({...asAgent,functionName:'hasRole',args:[roleHash,config.agent]}) as Promise<boolean>,
      client.readContract({...asAgent,functionName:'getActiveRolePermissions',args:[roleHash]}) as Promise<Permission[]>,
      wallet ? client.readContract({...asAgent,functionName:'hasRole',args:[counterpartRole,wallet]}) as Promise<boolean> : false,
      client.readContract({...asAgent,functionName:'getActiveRolePermissions',args:[counterpartRole]}) as Promise<Permission[]>,
    ]);
    record('RuntimeRBAC agent',agentMember && (review
      ? grant(agentGrants,TxAction.EXECUTE_TIME_DELAY_REQUEST,GS.EXECUTE_WITH_TIMELOCK_SELECTOR)
      : grant(agentGrants,TxAction.SIGN_META_REQUEST_AND_APPROVE,executionHandler)),
    review ? 'The agent may queue a timelocked request.' : 'The restricted agent may sign the payout.',
    'The agent lacks the permissions for this route.');
    record(review ? 'SecureOwnable reviewer' : 'RuntimeRBAC submitter',counterpartMember && (review
      ? grant(counterpartGrants,TxAction.EXECUTE_TIME_DELAY_APPROVE,GS.APPROVE_TIMELOCK_EXECUTION_SELECTOR)
      : grant(counterpartGrants,TxAction.EXECUTE_META_REQUEST_AND_APPROVE,executionHandler)),
    review ? 'The owner has permission to approve after release.' : 'The restricted submitter may broadcast the signed payout.',
    'The configured reviewer or submitter lacks the permissions for this route.');
    if (checks.some(check=>check.status === 'blocked')) return result('skipped');

    checkpoint = 'Treasury funds and payout simulation';
    const balance = await client.getBalance({address:payload.account,blockNumber});
    record('Treasury funds',balance >= value,'The treasury can cover the requested value.','The treasury balance is below the payout amount.');
    if (balance < value) return result('skipped');
    await Promise.all([
      ...(review ? [client.simulateContract({...asAgent,functionName:'executeWithTimeLock',args:delayArgs(payload)})] : []),
      client.simulateContract({...relay,functionName:'pay',value,account:payload.account}),
    ]);
    record('Payout simulation',true,review
      ? 'The review request and treasury-to-recipient call passed read-only simulation.'
      : 'The treasury-to-recipient call passed read-only simulation. The worker checks the signed transaction before broadcast.','');
    return result('passed');
  } catch (error) {
    const reverted = checkpoint === 'Treasury funds and payout simulation' && error instanceof Error && /revert/i.test(error.message);
    checks.push({label:checkpoint,status:reverted?'blocked':'unavailable',
      detail:reverted ? 'The contract reverted in read-only simulation.' : 'The Treasury network RPC could not verify this step.'});
    return result(reverted ? 'reverted' : 'unavailable');
  }
}

export async function evaluate(config: Settings, payload: Payload, providerAvailable: boolean):
  Promise<Pick<Result, 'verdict'|'simulation'|'reasons'|'action'|'particle'>> {
  const {simulation,...particle} = await particlePreflight(config,payload);
  const reasons = particle.checks.filter(check=>check.status !== 'passed').map(check=>check.detail);
  let verdict: Verdict = 'blocked';
  if (!providerAvailable) reasons.push('The required paid market observation or its payment could not be confirmed.');
  if (simulation === 'passed' && providerAvailable) {
    verdict = particle.route === 'review' ? 'review' : 'cleared';
    reasons.push(verdict === 'review' ? 'Native value exceeds the broker’s review threshold.' : 'ParticleCS permissions and payout simulation passed, and the paid market observation was received.');
  }
  return {verdict, simulation, reasons, particle, action:describe(payload.calldata)};
}

export async function demoPayoutProof(config:Settings,kind:'allowed'|'rejected',hash:Hex) {
  const target = kind === 'allowed' ? config.target : config.deniedTarget;
  if (!config.rpc || !config.treasury || !config.submitter || !config.agent || !target) return null;
  const client = chainClient(config.rpc);
  await assertChain(client);
  let receipt, transaction;
  try {
    [receipt,transaction] = await Promise.all([
      client.getTransactionReceipt({hash}),client.getTransaction({hash}),
    ]);
  } catch(error) {
    if (error instanceof TransactionNotFoundError || error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  }
  if (receipt.status !== (kind === 'allowed' ? 'success' : 'reverted') || receipt.to?.toLowerCase() !== config.treasury ||
      receipt.blockHash !== transaction.blockHash ||
      transaction.from.toLowerCase() !== config.submitter || transaction.value !== 0n) return null;
  let decoded;
  try { decoded = decodeFunctionData({abi:accountAbi,data:transaction.input}); }
  catch { return null; }
  if (decoded.functionName !== 'requestAndApproveExecution') return null;
  const [meta] = decoded.args as readonly [{
    params:{signer:Address}; txRecord:{params:{requester:Address;target:Address;value:bigint;executionSelector:Hex;executionParams:Hex}};
  }];
  const call = meta.txRecord.params;
  if (meta.params.signer.toLowerCase() !== config.agent || call.requester.toLowerCase() !== config.agent ||
      call.target.toLowerCase() !== target || call.value <= 0n ||
      call.executionSelector !== relaySelector || call.executionParams !== '0x') return null;
  const evidence = {kind,hash,link:basescan+'/tx/'+hash,block:receipt.blockNumber.toString(),account:config.treasury,
    agent:config.agent,submitter:config.submitter,target,requestedWei:call.value.toString()};
  if (kind === 'allowed') {
    const paid = payoutEvent(receipt,{target,value:evidence.requestedWei});
    if (!paid || (config.recipient && paid.args.recipient.toLowerCase() !== config.recipient) ||
        !readInnerOutcomes(receipt,{address:config.treasury}).some(outcome=>outcome.status === TxStatus.COMPLETED)) return null;
    return {...evidence,receivedWei:evidence.requestedWei,recipient:paid.args.recipient,reason:'Paid'};
  }
  // A revert alone can indicate a bad signature or an expired request. Replay the same call
  // against the parent block and require the target-specific GuardController error.
  try {
    await client.simulateContract({address:config.treasury,abi:[...accountAbi,...guardError],
      functionName:'requestAndApproveExecution',args:decoded.args,account:transaction.from,
      gas:transaction.gas,blockNumber:receipt.blockNumber-1n});
  } catch (error) {
    const reverted = error instanceof BaseError && error.walk(cause=>cause instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName === 'TargetNotWhitelisted') {
      const [denied,selector] = reverted.data.args as [Address,Hex];
      if (denied.toLowerCase() === target && selector === relaySelector) {
        return {...evidence,receivedWei:'0',recipient:target,reason:'TargetNotWhitelisted'};
      }
    }
  }
  return null;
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
    args:[ownerRole]}) as Permission[];
  const canApprove = grant(permission,TxAction.EXECUTE_TIME_DELAY_APPROVE,GS.APPROVE_TIMELOCK_EXECUTION_SELECTOR);
  const canReject = grant(permission,TxAction.EXECUTE_TIME_DELAY_CANCEL,GS.CANCEL_TIMELOCK_EXECUTION_SELECTOR);
  return {address, owner, agent:config.agent, role:roleName, agentAuthorized:member, cap:cap.toString(),
    target:config.target, recipient, allowedTargets, timeLockSeconds:timeLock.toString(), pending, canApprove, canReject};
}
