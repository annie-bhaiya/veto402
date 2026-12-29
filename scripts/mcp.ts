import {selected} from '../api/networks.js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {Veto402,VetoError} from '../sdk/src/index.js';
import {required} from '../api/config.js';

const paid=process.env.VETO_MCP_PAID==='true';
const execution=process.env.VETO_MCP_EXECUTION==='true';
const client=new Veto402({chainId:selected.info.id,network:selected.network,allowMainnet:selected.live,baseUrl:required('VETO_BASE_URL'),apiKey:required('VETO_API_KEY'),
  payer:paid?{account:required('PAYER_HEDERA_ACCOUNT'),privateKey:required('PAYER_HEDERA_KEY'),
    broker:required('BROKER_HEDERA_ACCOUNT'),maxTinybars:required('MAX_SCAN_FEE_TINYBARS')}:undefined});
const server=new McpServer({name:'veto402',version:'0.3.0'});
const scanId=z.string().regex(/^[\w-]{32}$/);
const value=z.string().regex(/^[1-9][0-9]{0,77}$/).describe('ETH amount in wei as a decimal string');
const read={readOnlyHint:true,destructiveHint:false};
const write={readOnlyHint:false,destructiveHint:true,idempotentHint:true};
async function respond(fn:()=>Promise<unknown>){
  try{return {content:[{type:'text' as const,text:JSON.stringify(await fn())}]};}
  catch(e){
    const text=e instanceof VetoError?JSON.stringify({status:e.status,error:e.message,scanId:e.scanId}):
      'Request failed. Check treasury configuration, connectivity and credentials. Reuse the same request ID on retries.';
    return {isError:true,content:[{type:'text' as const,text}]};
  }
}
async function payout(amount:string){
  const {account,target,chainId,calldata}=await client.me();
  if(!account||!target)throw new VetoError('Treasury or payout relay unavailable.',409);
  return {account,target,chainId,calldata,value:amount};
}
server.registerTool('get_spending_limits',{description:'Read agent identity, fixed recipient, wei limits, budget used and scan fee.',inputSchema:{},annotations:read},
  ()=>respond(()=>client.me()));
server.registerTool('check_transaction',{description:'Free '+selected.info.name+' preflight for the configured supplier. Does not authorize a transfer.',inputSchema:{value},annotations:read},
  ({value})=>respond(async()=>client.preflight(await payout(value))));
server.registerTool('get_payment_status',{description:'Read the scan verdict, audit, execution queue and receipts for this agent.',inputSchema:{scanId},annotations:read},
  ({scanId})=>respond(()=>client.getScan(scanId)));
if(paid)server.registerTool('purchase_scan',{description:'Spend Hedera '+selected.fee+' HBAR on one check. Reuse the proposal UUID on retries. This does not submit the payout.',
  inputSchema:{value,proposalId:z.uuid(),confirmed:z.literal(true).describe('Obtain explicit approval for the displayed HBAR fee before purchase')},annotations:write},
  ({value,proposalId})=>respond(async()=>client.scan(await payout(value),proposalId)));
if(execution)server.registerTool('request_execution',{description:'Queue a '+selected.info.name+' treasury payment or timelocked owner review for an audited scan. Verify its amount, recipient and digest first. This may move ETH.',
  inputSchema:{scanId,confirmed:z.literal(true).describe('Obtain explicit approval for this exact ETH amount, recipient, network and digest'),digest:z.string().regex(/^0x[0-9a-f]{64}$/)},annotations:write},
  ({scanId,digest})=>respond(()=>client.requestExecution(scanId,digest)));
await server.connect(new StdioServerTransport());
