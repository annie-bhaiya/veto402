import type {Chain} from 'viem';
import {treasuryChains,networkFor} from '../web/src/networks.js';

export function deployment(env:NodeJS.ProcessEnv){
  const id=Number(env.VETO_CHAIN_ID||84532);
  const chain=treasuryChains.find(c=>c.id===id);
  if(!chain)throw Error('Unsupported treasury chain. Choose '+treasuryChains.map(c=>c.id).join(', '));
  const fee=env.VETO_HEDERA_NETWORK||'testnet';
  if(fee!=='mainnet'&&fee!=='testnet')throw Error('VETO_HEDERA_NETWORK must be mainnet or testnet');
  const info={...networkFor(id),id:chain.id};
  const live=!info.testnet||fee==='mainnet';
  if(live&&env.VETO_ALLOW_MAINNET!=='true')throw Error('Mainnet requires explicit VETO_ALLOW_MAINNET=true');
  return {info,chain:chain as Chain,fee,live,network:fee==='mainnet'?'hedera:mainnet' as const:'hedera:testnet' as const,
    rpc:env.EVM_RPC_URL||(id===84532?env.BASE_SEPOLIA_RPC_URL:undefined)||undefined,
    profile:id+'/'+fee};
}
export const selected=deployment(process.env);
export const treasuryChain=selected.chain;
export function requiredRpc(){
  if(!selected.rpc)throw Error('Configure EVM_RPC_URL for '+selected.info.name);
  return selected.rpc;
}
