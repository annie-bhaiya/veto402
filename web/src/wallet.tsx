import {useEffect,useRef,useState} from 'react';
import {formatEther,isAddress,parseEther,zeroAddress} from 'viem';

import {networks,networkFor} from './networks';
import {identity,submit,type Provider} from './transaction';
type Choice = {provider:Provider;info:{uuid:string;name:string;rdns:string}};

const short=(value:string)=>value.slice(0,6)+'…'+value.slice(-4);
function message(error:unknown) {
  if ((error as {code?:number})?.code===4001) return 'Request declined in your wallet.';
  return error instanceof Error ? error.message : 'Wallet request failed. Check your wallet and try again.';
}
export function useWallet(treasuryId=84532,personal=false,sandbox=false){
  const [chosen,choose]=useState<number>();
  const network=networkFor(personal&&chosen&&(!sandbox||networkFor(chosen).testnet)?chosen:treasuryId);
  const {hex:chainId,explorer}=network;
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
          await wallet.request({method:'wallet_addEthereumChain',params:[{chainId,chainName:network.name,
            nativeCurrency:network.currency,rpcUrls:[network.rpc],blockExplorerUrls:[explorer]}]});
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
    {account.address && selected?<><p>{selected.info.name} · {ready?network.name:'Wrong network'}</p><code>{account.address}</code>
      <div className="actions">{!ready&&<button className="primary" disabled={busy} onClick={()=>connect(selected,true)}>Switch to {network.name}</button>}
      <button className="quiet" disabled={busy} onClick={disconnect}>Disconnect from app</button></div></>:
      <><p>Choose a browser wallet to use {network.currency.symbol} on {network.name}. Connecting requests your account address only.</p>
      {options.map(c=><button key={c.info.uuid} className="quiet choice" disabled={busy} onClick={()=>connect(c)}>{c.info.name} →</button>)}
      {!options.length&&<p className="notice">No wallet detected. Open this site in a wallet browser or install an Ethereum wallet extension and reload.</p>}</>}
    {busy&&<p role="status">Continue in your wallet…</p>}
    {error&&<p className="notice error" role="alert">{error}</p>}
  </dialog>;
  return {...account,sandbox,provider,ready,open,modal,network,choose,treasuryId,label:account.address?short(account.address):'Connect wallet'};
}
export type Wallet=ReturnType<typeof useWallet>;

export function WalletPage({wallet,treasury}:{wallet:Wallet;treasury?:string|null}){
  const {address,provider,ready,network}=wallet;
  const {name,explorer,currency,testnet}=network;
  const unit=currency.symbol;
  const asset=testnet?'test '+unit:unit;
  const storageKey='veto.transfer.'+network.id+'.'+address;
  const [confirmed,confirm]=useState(false);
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
  const [history,save]=useState<string[]>(()=>{
    try{return JSON.parse(localStorage.getItem(storageKey)??'[]').filter((h:unknown)=>typeof h==='string'&&/^0x[0-9a-f]{64}$/i.test(h));}catch{return [];}
  });
  const [hash,setHash]=useState(()=>history[0]??sessionStorage.getItem(storageKey)??'');
  const [status,setStatus]=useState('');
  const funding=mode==='Fund treasury';
  const to=funding?treasury??'':recipient.trim();
  useEffect(()=>{
    confirm(false);setReview(false);setCopy('');setError('');setBalance(undefined);setBalanceError('');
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
    if(wallet.sandbox&&!testnet){setError('Choose a test network in this sandbox.');return;}
    setError('');
    if(!provider||!ready||(funding&&network.id!==wallet.treasuryId))return;
    if(!isAddress(to)||to.toLowerCase()===zeroAddress||to.toLowerCase()===address){
      setError('Enter a valid recipient other than your own or the zero address.');return;
    }
    if(!/^\d{1,60}(\.\d{1,18})?$/.test(amount)||parseEther(amount)<=0n){
      setError('Enter a positive '+unit+' amount with up to 18 decimal places.');return;
    }
    const value=parseEther(amount);
    if(balance===undefined||value>=balance){setError('Leave enough '+asset+' in your wallet for gas.');return;}
    if(!review){confirm(false);setReview(true);return;}
    if(!testnet&&!confirmed)return;
    setBusy(true);
    try{
      const result=await submit(provider,address,to,{value:'0x'+value.toString(16)},network.hex);
      setStatus('Pending');setHash(result);
      const updated=[result,...history].slice(0,25);save(updated);
      try{localStorage.setItem(storageKey,JSON.stringify(updated));}catch{/* The submitted hash remains visible. */}
      setRecipient('');setAmount('');setReview(false);
    }catch(e){setError(message(e));setReview(false);}
    finally{setBusy(false);}
  }
  return <>
    <header className="page-title"><div><h1>Wallet</h1><p>Send or receive native assets on one network at a time. Switching networks does not bridge funds or change your team treasury.</p></div>
      <a className="quiet" href="/dashboard/scan">Check a team payment →</a></header>
    <div className="network-picker">
      <label>Wallet network
        <select disabled={busy} value={network.id} onChange={event=>wallet.choose(Number(event.target.value))}>
          {(wallet.sandbox?[true]:[true,false]).map(test=><optgroup key={String(test)} label={test?'Testnets':'Mainnets · real funds'}>
            {networks.filter(n=>n.testnet===test).map(n=><option key={n.id} value={n.id}>{n.name} · {n.currency.symbol}</option>)}
          </optgroup>)}
        </select>
      </label>
      <p>{testnet?'Testnet · test funds only':'Mainnet · real funds and network fees'}<br/><small>Chain ID {network.id} · Treasury stays on {networkFor(wallet.treasuryId).name}</small></p>
    </div>
    {!testnet&&<p className="notice error">You selected {name} mainnet. Transfers spend real {unit}. Check the recipient supports this network.</p>}
    <div className="scan-grid wallet-grid">
      <aside className="side-flow">
        <section className="panel quote wallet-balance">
          <div className="panel-head"><h2>Wallet balance</h2><span className="chain-chip"><i/> {name}</span></div>
          <p className="amount">{ready&&balance!==undefined?formatEther(balance):'—'} <span>{unit}</span></p>
          {address?<code>{address}</code>:<p>Connect a browser wallet to see your balance and sign transfers.</p>}
          {balanceError&&<p role="alert">{balanceError}</p>}
          <div className="actions"><button className="primary" onClick={wallet.open}>{ready?'Manage wallet':address?'Switch network':'Connect wallet'}</button>
            {ready&&<><button className="quiet" onClick={()=>refresh(n=>n+1)}>Refresh</button>
            <a className="quiet" target="_blank" rel="noreferrer" href={explorer+'/address/'+address}>History ↗</a></>}</div>
        </section>
        {!!history.length&&<details className="panel"><summary>Transfers saved on this device</summary>
          {history.map(h=><p key={h}><a href={explorer+'/tx/'+h} target="_blank" rel="noreferrer">{short(h)}</a></p>)}
          <button className="quiet" onClick={()=>{localStorage.removeItem(storageKey);sessionStorage.removeItem(storageKey);save([]);setHash('')}}>Clear local history</button>
        </details>}
        {hash&&<section className="panel" role="status"><h3>Last transfer · {ready?status:name}</h3>
          <p><a href={explorer+'/tx/'+hash} target="_blank" rel="noreferrer">View {short(hash)} on {name} explorer ↗</a></p></section>}
      </aside>
      <section className="panel">
        <div className="actions wallet-modes">{['Send','Receive','Fund treasury'].map(name=>
          <button key={name} className="quiet" aria-pressed={name===mode} disabled={busy} onClick={()=>{setMode(name);setReview(false);setError('');setCopy('');}}>{name}</button>)}</div>
        {mode==='Receive'?<>
          <h2>Receive {asset}</h2><p>Share your address with the sender. Use {name} only.</p>
          {ready?<><code>{address}</code><div className="actions"><button className="primary" onClick={async()=>{
            try{await navigator.clipboard.writeText(address);setCopy('Copied');}catch{setCopy('Select the address above to copy it manually.');}
          }}>{copy||'Copy address'}</button></div></>:<button className="primary" onClick={wallet.open}>{wallet.address?'Switch network':'Connect to receive'}</button>}
        </>:<>
          <h2>{review?'Review transfer':funding?'Fund the team account':'Send '+asset}</h2>
          <p>{funding?'Deposit '+asset+' into the governed account. The treasury controls these funds after deposit.':'This transfer goes directly from your wallet and skips team payment checks.'}</p>
          {funding&&network.id!==wallet.treasuryId?<p className="notice">Treasury deposits require {networkFor(wallet.treasuryId).name}. <button className="quiet" onClick={()=>wallet.choose(wallet.treasuryId)}>Select treasury network</button></p>:funding&&!treasury?<p className="notice">No treasury configured. Ask your administrator for the team account. <a href="/docs#policies">Treasury setup</a></p>:
          <form className="scan-form" onSubmit={event=>{event.preventDefault();if(!busy)void transfer();}}>
            {review&&<label>From<code>{address}</code></label>}
            {review||funding?<label>{funding?'Team account':'To'}<code>{to}</code></label>:
              <label>Recipient address<small>Ask the recipient for their {name} address. Compare the full address before confirming.</small><input placeholder="0x…" autoComplete="off" value={recipient} onChange={e=>setRecipient(e.target.value)}/></label>}
            {review?<p><strong>{amount} {unit}</strong> plus network fees on {name}. Verify the details in your wallet.</p>:
              <label>Amount in {unit}<small>Leave some {asset} for the network fee. <a href="/docs#wallet">Network guide</a></small><input inputMode="decimal" placeholder="0.00" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
            {review&&!testnet&&<label className="automation-toggle"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>confirm(e.target.checked)}/>I understand this sends real {unit} on {name}.</label>}
            {error&&<div role="alert" className="form-error">{error}</div>}
            {ready?<div className="actions"><button className="primary" disabled={busy||balance===undefined||status==='Pending'||(review&&!testnet&&!confirmed)}>{busy?'Waiting for wallet…':review?'Confirm in wallet':'Review transfer →'}</button>
              {review&&<button type="button" className="quiet" disabled={busy} onClick={()=>setReview(false)}>Edit</button>}</div>:
              <button className="primary" type="button" onClick={wallet.open}>{address?'Switch network':'Connect to continue'}</button>}
          </form>}
        </>}
      </section>
    </div>
  </>;
}
