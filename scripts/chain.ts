import {
  assertInnerSuccess, BasicFactory, basicFactorySendGasLimit, getOfficialBasicMint, getOfficialAddress,
  resolveOfficialNetwork, GuardController, MetaTransactionSigner, TxAction, type OfficialAddressesFile,
} from '@bloxchain/sdk';
import catalog from '@bloxchain/contracts/official-deployed-addresses.json' with {type:'json'};
import { createWalletClient, encodeFunctionData, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { required } from '../api/config.js';
import { accountAbi, assertChain, chainClient, type ChainClient } from '../api/treasury.js';
import { basescan, chainId } from '../api/model.js';

export const official = resolveOfficialNetwork(catalog as OfficialAddressesFile, chainId);
export async function verifyCatalog(client: ChainClient) {
  await assertChain(client);
  const {factory, implementation} = getOfficialBasicMint(official);
  const addresses = Object.keys(official.contracts).filter(name => official.contracts[name].address)
    .map(name => [name, getOfficialAddress(official, name)] as const);
  const checked = await Promise.all(addresses.map(async ([name, address]) => {
    const code = await client.getCode({address});
    if (!code || code === '0x') throw new Error(name + ' has no deployed bytecode at ' + address);
    return {name, address, bytes:(code.length - 2) / 2, url:basescan + '/address/' + address};
  }));
  const wrapper = new BasicFactory(client, undefined, factory, baseSepolia, basicFactorySendGasLimit(official));
  if ((await wrapper.implementation()).toLowerCase() !== implementation.toLowerCase()) throw new Error('Factory implementation differs from the catalog');
  return checked;
}
export function wallet(name: string, url: string) {
  const key = required(name);
  if (!/^0x[0-9a-f]{64}$/i.test(key)) throw new Error('Invalid signer key in ' + name);
  const account = privateKeyToAccount(key as Hex);
  return createWalletClient({account, chain:baseSepolia, transport:http(url, {timeout:10000,retryCount:0})});
}
export type Signer = ReturnType<typeof wallet>;

export async function metaData(options: {
  client: ChainClient; signer: Signer; treasury: Address; target: Address; value: bigint; gas: bigint;
  selector: Hex; params: Hex; operation: Hex; handler: Hex; functionName: string; duration?: bigint;
}) {
  const {client, signer, treasury, target, value, gas, selector, params, operation, handler, functionName} = options;
  const sender = signer.account.address;
  const guard = new GuardController(client, signer, treasury, baseSepolia, sender);
  const meta = await guard.createMetaTxParams(treasury, handler, TxAction.SIGN_META_REQUEST_AND_APPROVE,
    options.duration ?? 180n, 0n, sender);
  const unsigned = await guard.generateUnsignedMetaTransactionForNew(sender, target, value, gas, operation, selector, params, meta);
  const signed = await new MetaTransactionSigner(client, signer, treasury, baseSepolia).signMetaTransactionWithWallet(unsigned);
  return encodeFunctionData({abi:accountAbi,functionName,args:[signed]});
}
export async function verifiedReceipt(client: ChainClient, hash: Hex, treasury?: Address) {
  const receipt = await client.waitForTransactionReceipt({hash, timeout:75000, checkReplacement:false});
  if (receipt.status !== 'success') throw new Error('Reverted ' + basescan + '/tx/' + hash);
  if (treasury) assertInnerSuccess(receipt, {address:treasury});
  return receipt;
}
export const explorer = (hash: Hex) => basescan + '/tx/' + hash;
export const getClient = () => chainClient(process.env.BASE_SEPOLIA_RPC_URL || undefined);
