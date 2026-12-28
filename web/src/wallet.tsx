import {useEffect,useRef,useState} from 'react';
import {formatEther,isAddress,parseEther,zeroAddress} from 'viem';

type Provider = {
  request(input:{method:string;params?:unknown[]}):Promise<unknown>;
  on?(event:string, handler:()=>void):void;
  removeListener?(event:string,handler:()=>void):void;
};
type Choice = {provider:Provider;info:{uuid:string;name:string;rdns:string}};
export const chainId='0x14a34';
const explorer='https://sepolia.basescan.org';
const short=(value:string)=>value.slice(0,6)+'…'+value.slice(-4);
function message(error:unknown) {
  if ((error as {code?:number})?.code===4001) return 'Request declined in your wallet.';
  return error instanceof Error ? error.message : 'Wallet request failed. Check your wallet and try again.';
}
async function identity(provider:Provider) {
  const accounts=await provider.request({method:'eth_accounts'}) as string[];
  const chain=String(await provider.request({method:'eth_chainId'})).toLowerCase();
  return {address:accounts[0]?.toLowerCase()??'',chain};
}
export async function submit(provider:Provider,from:string,to:string,fields:{value:string}|{data:string}) {
  const tx={from,to,...fields,chainId};
  async function check(){
    const current=await identity(provider);
    if(current.address!==from || current.chain!==chainId) throw Error('Account or network changed. Review the transaction again.');
  }
  await check();
  await provider.request({method:'eth_call',params:[tx,'latest']});
  await check();
  const hash=String(await provider.request({method:'eth_sendTransaction',params:[tx]}));
  if(!/^0x[0-9a-f]{64}$/i.test(hash)) throw Error('No valid transaction hash returned. Check wallet activity before retrying.');
  return hash;
}
export function useWallet(){
  const [choices,setChoices]=useState<Choice[]>([]);
  const [selected,select]=useState<Choice>();
  const [account,setAccount]=useState({address:'',chain:''});
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const provider=selected?.provider;
  const ready=!!account.address && account.chain===chainId;
  useEffect(()=>{
    function announce(event:Event){
      const wallet=(event as CustomEvent<Choice>).detail;
      if(!wallet?.info?.uuid || typeof wallet.provider?.request!=='function') return;
      setChoices(list=>list.some(item=>item.info.uuid===wallet.info.uuid)?list:[...list,wallet]);
    }
    window.addEventListener('eip6963:announceProvider',announce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const fallback=(window as Window & {ethereum?:Provider}).ethereum;
    if(fallback) setChoices(list=>list.length?list:[{info:{name:'Browser wallet',uuid:'default',rdns:'default'},provider:fallback}]);
    return ()=>window.removeEventListener('eip6963:announceProvider',announce);
  },[]);
  const options=choices.length>1?choices.filter(c=>c.info.uuid!=='default'):choices;
  useEffect(()=>{
    const saved=sessionStorage.getItem('veto.wallet');
    if(saved && !selected) select(choices.find(c=>c.info.rdns===saved));
  },[choices,selected]);
  function disconnect(){
    sessionStorage.removeItem('veto.wallet');
    select(undefined);setAccount({address:'',chain:''});setError('');
  }
  useEffect(()=>{
    if(!provider)return;
    let version=0;
    async function sync(){
      const id=++version;
      setAccount({address:'',chain:''});
      try {
        const next=await identity(provider!);
        if(id===version) next.address?setAccount(next):disconnect();
      } catch(e){if(id===version){disconnect();setError(message(e));}}
    }
    void sync();
    provider.on?.('chainChanged',sync);provider.on?.('accountsChanged',sync);provider.on?.('disconnect',disconnect);
    return ()=>{
      version++;
      provider.removeListener?.('chainChanged',sync);provider.removeListener?.('accountsChanged',sync);provider.removeListener?.('disconnect',disconnect);
    };
  },[provider]);
  async function connect(choice:Choice,switchChain=false){
    setBusy(true);setError('');
    const wallet=choice.provider;
    try {
      if(switchChain){
        try {await wallet.request({method:'wallet_switchEthereumChain',params:[{chainId}]});}
        catch(e){
          if((e as {code:number}).code!==4902)throw e;
          await wallet.request({method:'wallet_addEthereumChain',params:[{chainId,chainName:'Base Sepolia',
            nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},rpcUrls:['https://sepolia.base.org'],blockExplorerUrls:[explorer]}]});
          if((await identity(wallet)).chain!==chainId)await wallet.request({method:'wallet_switchEthereumChain',params:[{chainId}]});
        }
      } else await wallet.request({method:'eth_requestAccounts'});
      const next=await identity(wallet);
      if(!next.address)throw Error('Select an account in your wallet.');
      sessionStorage.setItem('veto.wallet',choice.info.rdns);
      select(choice);setAccount(next);
      if(next.chain===chainId)dialog.current?.close();
    }catch(e){setError(message(e));}
    finally{setBusy(false);}
  }
  const open=()=>{setError('');window.dispatchEvent(new Event('eip6963:requestProvider'));dialog.current?.showModal();};
  const modal=<dialog className="panel wallet-dialog" ref={dialog} aria-labelledby="wallet-heading">
    <div className="panel-head"><h2 id="wallet-heading">{account.address?'Connected wallet':'Connect wallet'}</h2>
      <button className="quiet" onClick={()=>dialog.current?.close()} aria-label="Close">×</button></div>
    {account.address && selected?<><p>{selected.info.name} · {ready?'Base Sepolia':'Wrong network'}</p><code>{account.address}</code>
      <div className="actions">{!ready&&<button className="primary" disabled={busy} onClick={()=>connect(selected,true)}>Switch to Base Sepolia</button>}
      <button className="quiet" disabled={busy} onClick={disconnect}>Disconnect from app</button></div></>:
      <><p>Choose a browser wallet to use test ETH on Base Sepolia. Connecting requests your account address only.</p>
      {options.map(c=><button key={c.info.uuid} className="quiet choice" disabled={busy} onClick={()=>connect(c)}>{c.info.name} →</button>)}
      {!options.length&&<p className="notice">No wallet detected. Open this site in a wallet browser or install an Ethereum wallet extension and reload.</p>}</>}
    {busy&&<p role="status">Continue in your wallet…</p>}
    {error&&<p className="notice error" role="alert">{error}</p>}
  </dialog>;
  return {...account,provider,ready,open,modal,label:account.address?short(account.address):'Connect wallet'};
}
export type Wallet=ReturnType<typeof useWallet>;

export function WalletPage({wallet,treasury}:{wallet:Wallet;treasury?:string|null}){
  const {address,provider,ready}=wallet;
  const [mode,setMode]=useState('Send');
  const [balance,setBalance]=useState<bigint>();
  const [reload,refresh]=useState(0);
  const [balanceError,setBalanceError]=useState('');
  const [recipient,setRecipient]=useState('');
  const [amount,setAmount]=useState('');
  const [review,setReview]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copy,setCopy]=useState('');
  const [hash,setHash]=useState(()=>sessionStorage.getItem('veto.lastTransfer')??'');
  const [status,setStatus]=useState('');
  const funding=mode==='Fund treasury';
  const to=funding?treasury??'':recipient.trim();
  useEffect(()=>{
    setReview(false);setCopy('');setError('');setBalance(undefined);setBalanceError('');
    if(!ready||!provider)return;
    let active=true;
    provider.request({method:'eth_getBalance',params:[address,'latest']}).then(result=>{
      if(active)setBalance(BigInt(String(result)));
    }).catch(e=>{if(active)setBalanceError(message(e));});
    return ()=>{active=false;};
  },[address,provider,ready,reload]);
  useEffect(()=>{
    if(!hash||!ready||!provider)return;
    let active=true,timer=0,attempt=0;
    const poll=async()=>{
      try{
        const receipt=await provider.request({method:'eth_getTransactionReceipt',params:[hash]}) as {status:string}|null;
        if(!active)return;
        if(receipt){
          setStatus(receipt.status==='0x1'?'Confirmed':'Reverted');refresh(n=>n+1);return;
        }
      }catch{/* Retry temporary RPC errors. */}
      if(!active)return;
      if(++attempt>=40){setStatus('Check explorer for status');return;}
      setStatus('Pending');timer=window.setTimeout(poll,3000);
    };
    void poll();
    return ()=>{active=false;clearTimeout(timer);};
  },[hash,ready,provider]);
  async function transfer(){
    setError('');
    if(!provider||!ready)return;
    if(!isAddress(to)||to.toLowerCase()===zeroAddress||to.toLowerCase()===address){
      setError('Enter a valid recipient other than your own or the zero address.');return;
    }
    if(!/^\d{1,60}(\.\d{1,18})?$/.test(amount)||parseEther(amount)<=0n){
      setError('Enter a positive ETH amount with up to 18 decimal places.');return;
    }
    const value=parseEther(amount);
    if(balance===undefined||value>=balance){setError('Leave enough test ETH in your wallet for gas.');return;}
    if(!review){setReview(true);return;}
    setBusy(true);
    try{
      const result=await submit(provider,address,to,{value:'0x'+value.toString(16)});
      setStatus('Pending');setHash(result);sessionStorage.setItem('veto.lastTransfer',result);
      setRecipient('');setAmount('');setReview(false);
    }catch(e){setError(message(e));setReview(false);}
    finally{setBusy(false);}
  }
  return <>
    <header className="page-title"><div><h1>Wallet</h1><p>Send and receive test ETH on Base Sepolia.</p></div>
      <a className="quiet" href="/scan">Check a team payment →</a></header>
    <div className="scan-grid wallet-grid">
      <aside className="side-flow">
        <section className="panel quote wallet-balance">
          <div className="panel-head"><h2>Wallet balance</h2><span className="chain-chip"><i/> Base Sepolia</span></div>
          <p className="amount">{ready&&balance!==undefined?formatEther(balance):'—'} <span>ETH</span></p>
          {address?<code>{address}</code>:<p>Connect a browser wallet to see your balance and sign transfers.</p>}
          {balanceError&&<p role="alert">{balanceError}</p>}
          <div className="actions"><button className="primary" onClick={wallet.open}>{ready?'Manage wallet':address?'Switch network':'Connect wallet'}</button>
            {ready&&<><button className="quiet" onClick={()=>refresh(n=>n+1)}>Refresh</button>
            <a className="quiet" target="_blank" rel="noreferrer" href={explorer+'/address/'+address}>History ↗</a></>}</div>
        </section>
        {hash&&<section className="panel" role="status"><h3>Last transfer · {ready?status:'Base Sepolia'}</h3>
          <p><a href={explorer+'/tx/'+hash} target="_blank" rel="noreferrer">View {short(hash)} on BaseScan ↗</a></p></section>}
      </aside>
      <section className="panel">
        <div className="actions wallet-modes">{['Send','Receive','Fund treasury'].map(name=>
          <button key={name} className="quiet" aria-pressed={name===mode} disabled={busy} onClick={()=>{setMode(name);setReview(false);setError('');setCopy('');}}>{name}</button>)}</div>
        {mode==='Receive'?<>
          <h2>Receive test ETH</h2><p>Share your address with the sender. Use Base Sepolia only.</p>
          {ready?<><code>{address}</code><div className="actions"><button className="primary" onClick={async()=>{
            try{await navigator.clipboard.writeText(address);setCopy('Copied');}catch{setCopy('Select the address above to copy it manually.');}
          }}>{copy||'Copy address'}</button></div></>:<button className="primary" onClick={wallet.open}>{wallet.address?'Switch network':'Connect to receive'}</button>}
        </>:<>
          <h2>{review?'Review transfer':funding?'Fund the team account':'Send test ETH'}</h2>
          <p>{funding?'Deposit test ETH into the governed account. The treasury controls these funds after deposit.':'This transfer goes directly from your wallet and skips team payment checks.'}</p>
          {funding&&!treasury?<p className="notice">No treasury configured. Check the API connection and treasury settings.</p>:
          <form className="scan-form" onSubmit={event=>{event.preventDefault();if(!busy)void transfer();}}>
            {review&&<label>From<code>{address}</code></label>}
            {review||funding?<label>{funding?'Team account':'To'}<code>{to}</code></label>:
              <label>Recipient address<input placeholder="0x…" autoComplete="off" value={recipient} onChange={e=>setRecipient(e.target.value)}/></label>}
            {review?<p><strong>{amount} ETH</strong> plus network fees on Base Sepolia. Verify the details in your wallet.</p>:
              <label>Amount in ETH<input inputMode="decimal" placeholder="0.00" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
            {error&&<div role="alert" className="form-error">{error}</div>}
            {ready?<div className="actions"><button className="primary" disabled={busy||balance===undefined||status==='Pending'}>{busy?'Waiting for wallet…':review?'Confirm in wallet':'Review transfer →'}</button>
              {review&&<button type="button" className="quiet" disabled={busy} onClick={()=>setReview(false)}>Edit</button>}</div>:
              <button className="primary" type="button" onClick={wallet.open}>{address?'Switch network':'Connect to continue'}</button>}
          </form>}
        </>}
      </section>
    </div>
  </>;
}
