import { readFileSync } from 'node:fs';
import solc from 'solc';
import {
  BasicFactory, basicFactorySendGasLimit, getOfficialBasicMint, getOfficialAddress,
  explainError,
  SecureOwnable, RuntimeRBAC, GuardConfigActionType, RoleConfigActionType,
  guardConfigBatchExecutionParams, roleConfigBatchExecutionParams, TxAction,
  encodeRegisterFunction, encodeAddTargetToWhitelist, encodeCreateRole, encodeAddWallet, encodeAddFunctionToRole,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GS, GUARD_CONTROLLER_OPERATION_TYPES,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RS, RUNTIME_RBAC_OPERATION_TYPES,
} from '@bloxchain/sdk';
import { keccak256, toBytes, type Address, type Abi, type Hex } from 'viem';
import {treasuryChain,requiredRpc} from '../api/networks.js';
import { required, settings } from '../api/config.js';
import { address, relaySelector, uint } from '../api/model.js';
import { operationName, roleName, roleHash, treasuryPolicy } from '../api/treasury.js';
import { explorer, getClient, metaData, official, verifiedReceipt, verifyCatalog, wallet } from './chain.js';

const ownerRole = keccak256(toBytes('OWNER_ROLE'));
const submitRoleName = 'VETO_SUBMITTER';
const submitRole = keccak256(toBytes(submitRoleName));
const json = (data: unknown) => console.log(JSON.stringify(data, null, 2));
export function compilePayout() {
  const input = {language:'Solidity', sources:{'CappedPayout.sol':{content:readFileSync('contracts/CappedPayout.sol','utf8')}},
    settings:{evmVersion:'cancun', optimizer:{enabled:true,runs:200},
      outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}};
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (output.errors ?? []).filter((item:{severity:string}) => item.severity === 'error');
  if (errors.length) throw new Error(errors.map((item:{formattedMessage:string}) => item.formattedMessage).join('\n'));
  const contract = output.contracts['CappedPayout.sol'].CappedPayout;
  return {abi:contract.abi as Abi, bytecode:('0x' + contract.evm.bytecode.object) as Hex};
}

async function main() {
  const client = getClient();
  if (process.argv[2] === 'catalog') { json(await verifyCatalog(client)); return; }
  const rpc = requiredRpc();
  const config = settings();
  const agent = address.parse(required('TREASURY_AGENT'));
  const submitter = address.parse(required('TREASURY_SUBMITTER'));
  const recipient = address.parse(required('TREASURY_RECIPIENT'));
  const recovery = address.parse(required('TREASURY_RECOVERY'));
  const cap = BigInt(uint.parse(required('TREASURY_CAP_WEI')));
  const owner = wallet('EVM_OWNER_KEY', rpc);
  const broadcaster = wallet('EVM_BROADCASTER_KEY', rpc);
  if (new Set([agent, submitter, recovery, owner.account.address.toLowerCase(), broadcaster.account.address.toLowerCase()]).size !== 5) {
    throw new Error('Owner, configuration broadcaster, recovery, agent, and submitter must be distinct');
  }
  if (cap === 0n) throw new Error('Treasury cap must be positive');
  const timelock = BigInt(process.env.TREASURY_TIMELOCK_SECONDS || '86400');
  if (timelock < 86400n || timelock > 7776000n) throw new Error('BasicAccount timelock must be one to ninety days');
  await verifyCatalog(client);
  const {factory:factoryAddress} = getOfficialBasicMint(official);
  const factory = new BasicFactory(client, owner, factoryAddress, treasuryChain, basicFactorySendGasLimit(official));
  let treasury = config.treasury;
  let target = config.target;
  if (!treasury) {
    const minted = await factory.cloneBlox({initialOwner:owner.account.address,
      recovery, broadcaster:broadcaster.account.address, timeLockPeriodSec:timelock}, {from:owner.account.address});
    console.log('Factory transaction:', explorer(minted.hash));
    treasury = address.parse(factory.cloneAddressFromReceipt(await minted.wait()));
    console.log('TREASURY_ACCOUNT=' + treasury);
  }
  if (!(await factory.isClone(treasury))) throw new Error('Treasury does not originate from the pinned factory');
  const ownable = new SecureOwnable(client, owner, treasury, treasuryChain, owner.account.address);
  if ((await ownable.owner()).toLowerCase() !== owner.account.address.toLowerCase()) throw new Error('Mint owner differs from configured signer');
  if (!target) {
    const hash = await owner.deployContract({...compilePayout(),args:[treasury,recipient,cap]});
    console.log('Relay deployment:',explorer(hash));
    target = address.parse((await verifiedReceipt(client, hash)).contractAddress);
    console.log('TREASURY_TARGET=' + target);
  }
  const guard = getOfficialAddress(official, 'GuardControllerDefinitions');
  const rbac = getOfficialAddress(official, 'RuntimeRBACDefinitions');
  const state = new RuntimeRBAC(client, owner, treasury, treasuryChain, owner.account.address);
  async function configure(functionName:string, handler:Hex, selector:Hex, operation:Hex, params:Hex, gas:bigint) {
    const data = await metaData({client, signer:owner, treasury:treasury!, target:treasury!, value:0n,
      gas, selector, params, operation, handler, functionName});
    try { await client.call({account:broadcaster.account.address,to:treasury!,data,gas:7000000n}); }
    catch (error) {
      const detail = explainError(error);
      throw new Error(functionName + ': ' + JSON.stringify(detail, (_key,value) => typeof value === 'bigint' ? String(value) : value));
    }
    const hash = await broadcaster.sendTransaction({to:treasury!,data,gas:7000000n});
    console.log(functionName, explorer(hash));
    await verifiedReceipt(client, hash, treasury);
  }
  const actions = [
    TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL,
    TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
  ];
  const guardActions = [];
  if (!(await state.getSupportedFunctions()).includes(relaySelector)) {
    guardActions.push({actionType:GuardConfigActionType.REGISTER_FUNCTION,
      data:encodeRegisterFunction(client,guard,'pay()',operationName,actions)});
  }
  const allowed = await client.readContract({address:treasury,account:owner.account.address,
    abi:(await import('../api/treasury.js')).accountAbi,functionName:'getFunctionWhitelistTargets',args:[relaySelector]}).catch(error => {
      if (guardActions.length) return [];
      throw error;
    }) as Address[];
  if (allowed.some(item => item.toLowerCase() !== target)) throw new Error('The payout selector already permits a different target');
  if (!allowed.some(item => item.toLowerCase() === target)) guardActions.push({
    actionType:GuardConfigActionType.ADD_TARGET_TO_WHITELIST,data:encodeAddTargetToWhitelist(client,guard,relaySelector,target),
  });
  if (guardActions.length) await configure('guardConfigBatchRequestAndApprove', GS.GUARD_CONFIG_BATCH_META_SELECTOR,
    GS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
    guardConfigBatchExecutionParams(client,guard,guardActions),1500000n);

  const supportedRoles = await state.getSupportedRoles();
  const roleActions = [];
  const add = (role: Hex, selector: Hex, grants: TxAction[]) => ({
    actionType:RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
    data:encodeAddFunctionToRole(client, rbac, role, {functionSelector:selector,
      grantedActionsBitmap:grants.reduce<number>((bitmap, action) => bitmap | 1 << action, 0),handlerForSelectors:[selector]}),
  });
  if (!supportedRoles.includes(roleHash)) roleActions.push(
    {actionType:RoleConfigActionType.CREATE_ROLE,data:encodeCreateRole(client,rbac,roleName,1n)},
    {actionType:RoleConfigActionType.ADD_WALLET,data:encodeAddWallet(client,rbac,roleHash,agent)},
    add(roleHash,relaySelector,[TxAction.EXECUTE_TIME_DELAY_REQUEST,TxAction.SIGN_META_REQUEST_AND_APPROVE]),
    add(roleHash,GS.EXECUTE_WITH_TIMELOCK_SELECTOR,[TxAction.EXECUTE_TIME_DELAY_REQUEST]),
    add(roleHash,GS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,[TxAction.SIGN_META_REQUEST_AND_APPROVE]),
  );
  if (!supportedRoles.includes(submitRole)) roleActions.push(
    {actionType:RoleConfigActionType.CREATE_ROLE,data:encodeCreateRole(client,rbac,submitRoleName,1n)},
    {actionType:RoleConfigActionType.ADD_WALLET,data:encodeAddWallet(client,rbac,submitRole,submitter)},
    add(submitRole,relaySelector,[TxAction.EXECUTE_META_REQUEST_AND_APPROVE]),
    add(submitRole,GS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,[TxAction.EXECUTE_META_REQUEST_AND_APPROVE]),
  );
  const ownerGrants = await state.getActiveRolePermissions(ownerRole);
  if (!ownerGrants.some(item => item.functionSelector === relaySelector)) roleActions.push(
    add(ownerRole,relaySelector,[TxAction.EXECUTE_TIME_DELAY_APPROVE,TxAction.EXECUTE_TIME_DELAY_CANCEL]),
  );
  if (roleActions.length) await configure('roleConfigBatchRequestAndApprove', RS.ROLE_CONFIG_BATCH_META_SELECTOR,
    RS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH,
    roleConfigBatchExecutionParams(client,rbac,roleActions),5000000n);
  const policy = await treasuryPolicy({...config,rpc,treasury,target,agent,owner:address.parse(owner.account.address)});
  if (!policy?.agentAuthorized || policy.cap !== cap.toString() || policy.recipient.toLowerCase() !== recipient ||
    !(await state.hasRole(submitRole,submitter))) throw new Error('Deployment verification failed');
  json({treasury,target,agent,submitter,owner:owner.account.address,cap:cap.toString(),policy});
}
if (process.argv[1]?.endsWith('deploy.js')) await main();
