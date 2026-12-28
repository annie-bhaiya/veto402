export type Provider = {
  request(input:{method:string;params?:unknown[]}):Promise<unknown>;
  on?(event:string, handler:()=>void):void;
  removeListener?(event:string,handler:()=>void):void;
};
export const chainId='0x14a34';
export async function identity(provider:Provider) {
  const accounts=await provider.request({method:'eth_accounts'}) as string[];
  const chain=String(await provider.request({method:'eth_chainId'})).toLowerCase();
  return {address:accounts[0]?.toLowerCase()??'',chain};
}
export async function submit(provider:Provider,from:string,to:string,fields:{value:string}|{data:string},expected:string=chainId) {
  const tx={from,to,...fields,chainId:expected};
  async function check(){
    const current=await identity(provider);
    if(current.address!==from || current.chain!==expected) throw Error('Account or network changed. Review the transaction again.');
  }
  await check();
  await provider.request({method:'eth_call',params:[tx,'latest']});
  await check();
  const hash=String(await provider.request({method:'eth_sendTransaction',params:[tx]}));
  if(!/^0x[0-9a-f]{64}$/i.test(hash)) throw Error('No valid transaction hash returned. Check wallet activity before retrying.');
  return hash;
}
