import {chromium,firefox,webkit} from 'playwright';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import express from 'express';
process.env.VETO_SANDBOX='true';
const {buildApp}=await import('../dist/api/app.js');
import {ScanStore} from '../dist/api/store.js';
import {settings} from '../dist/api/config.js';
import {Veto402} from '../sdk/dist/index.js';

const store=new ScanStore(':memory:');
const operator=randomBytes(32).toString('hex');
const serverApp=express();
process.env.VETO_FIXTURES='true';
const config=settings();
const {app}=buildApp({...config,operator},store,async token=>token==='test.browser.session'?'local-user':null);
serverApp.use('/api',app);
serverApp.use(express.static('web/dist'));
serverApp.get(/.*/,(_,res)=>res.sendFile('index.html',{root:'web/dist'}));
const server=serverApp.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
let browser;
try{
  const engine=process.env.BROWSER_ENGINE||'chromium';
  browser=await ({chromium,firefox,webkit})[engine].launch({channel:engine==='chromium'?process.env.BROWSER_CHANNEL:undefined});
  for(const width of [390,1280]){
    const p=await browser.newPage({viewport:{width,height:880},reducedMotion:width===390?'reduce':'no-preference'});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(7000);
    await p.route('**/auth/v1/**',r=>r.fulfill({json:{access_token:'test.browser.session',refresh_token:'example',expires_in:3600,user:{id:'local-user',email:'developer@example.com'}}}));
    const go=async path=>{
      await p.goto(url+path);
      await p.waitForSelector('h1');
      await p.evaluate(()=>document.fonts.ready);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),path+' overflow '+width);
    };
    await go('/demo');
    for(let i=0;i<3;i++){
      await p.locator('.workflow-scenarios button').nth(i).click();
      for(let n=0;n<(i===1?5:4);n++)await p.click('.workflow-stage>.primary');
      assert.equal(await p.innerText('.workflow-result strong'),i===2?'Payment blocked':'Supplier paid');
      await p.click('.workflow-stage>.primary');
    }
    await go('/dashboard');
    await p.fill('input[name=email]','developer@example.com');
    await p.fill('input[name=password]','example-only');
    await p.click('form .solid');
    if(width===390){
      await p.fill('[name=code]',operator);await p.click('form .solid');
      await p.click('.workspace .mobile-menu');await p.keyboard.press('Escape');
      await p.waitForSelector('.rail',{state:'hidden'});
    }
    await p.waitForSelector('.stats');
    await go('/dashboard/team');
    if(process.env.VETO_SCREENSHOTS)await p.screenshot({path:process.env.VETO_SCREENSHOTS+'/team'+width+'.png'});
    await p.click('.team form button.primary');
    await p.waitForSelector('.team .notice code');
    await go('/dashboard/agents');
    await p.fill('.agent-form input','Pilot '+width);
    const created=p.waitForResponse(r=>r.url().endsWith('/operator/agents')&&r.status()===201);
    await p.click('.agent-form button.primary');
    const agent=await (await created).json();
    await go('/dashboard/developers?agent='+agent.id);
    await p.fill('.agent-form input','SDK');
    const issued=p.waitForResponse(r=>r.url().endsWith('/keys')&&r.status()===201);
    await p.click('.agent-form button.primary');
    const key=await (await issued).json();
    const sdk=new Veto402({baseUrl:url+'/api',apiKey:key.secret});
    const {account,target,chainId,calldata}=await sdk.me();
    for(const [value,route] of [['1','automatic'],['5001','review'],['10001','blocked']]){
      assert.equal((await sdk.preflight({account,target,chainId,calldata,value})).route,route);
    }
    await go('/dashboard/activity');
    await p.waitForSelector('.history-filters');
    await go('/dashboard/wallet');
    assert.equal(await p.locator('option[value="1"]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Browser and SDK fixture passed',width);
    await p.close();
  }
}finally{await browser?.close();server.close();store.close();}
