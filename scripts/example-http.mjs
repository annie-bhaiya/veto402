const base=process.env.VETO_BASE_URL??'http://127.0.0.1:5183/api';
const url=new URL(base);
if(url.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(url.hostname))throw Error('Use HTTPS');
async function request(path,payload){
  const response=await fetch(base+path,{method:payload?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{authorization:'Bearer '+process.env.VETO_API_KEY,'content-type':'application/json'},body:JSON.stringify(payload)});
  if(!response.ok)throw Error('HTTP '+response.status+' · '+response.headers.get('x-request-id'));
  return response.json();
}
const {chainId,account,target,calldata}=await request('/developer/me');
console.log(await request('/developer/preflight',{chainId,account,target,calldata,value:'1'}));
