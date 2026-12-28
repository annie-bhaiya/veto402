import {mainnet,sepolia,base,baseSepolia,arbitrum,arbitrumSepolia,optimism,optimismSepolia,
  polygon,polygonAmoy,bsc,bscTestnet,avalanche,avalancheFuji,linea,lineaSepolia,scroll,scrollSepolia,
  unichain,unichainSepolia} from 'viem/chains';

export const treasuryChains=[baseSepolia,sepolia,arbitrumSepolia,optimismSepolia,base,mainnet,arbitrum,optimism] as const;
const walletChains=[...treasuryChains,polygonAmoy,bscTestnet,avalancheFuji,lineaSepolia,scrollSepolia,
  unichainSepolia,polygon,bsc,avalanche,linea,scroll,unichain] as const;
export const networks=walletChains.map(chain=>({
  id:chain.id,hex:'0x'+chain.id.toString(16),name:chain.name,
  testnet:'testnet' in chain&&chain.testnet===true,
  currency:chain.nativeCurrency,explorer:chain.blockExplorers.default.url,
  rpc:chain.rpcUrls.default.http[0]
}));
export type Network=typeof networks[number];
export function networkFor(id:number){
  const net=networks.find(n=>n.id===id);
  if(!net)throw Error('Unsupported wallet network '+id);
  return net;
}
