import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';
import {createSessionToken} from '../lib/security.mjs';
import {memoryFixtures,retainedOrder} from './business-memory-fixtures.mjs';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'runvara-improvements-'));
const file=path.join(dir,'state.json'), secret=randomBytes(32).toString('hex');
const store=createStore({NODE_ENV:'test',SAAS_STATE_FILE:file});
createImprovementQueue({store});
const tenants=['fixture-packsmart','fixture-second'], tokens=[], violations=[];
const event=(status,n)=>({status,at:new Date(Date.UTC(2026,11,1,12,n)).toISOString()});
let child,browser,base;
async function start(){
  child=fork(new URL('./improvement-server-fixture.mjs',import.meta.url),[file,secret],{stdio:['ignore','ignore','inherit','ipc']});
  child.on('message',m=>{if(m.providerCall)violations.push('provider');});
  const [message]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>{throw Error('Startup failed');})]);
  base='http://127.0.0.1:'+message.port;
}
async function stop(){const exited=once(child,'exit');child.send('stop');await exited;child=null;}
async function open(index){
  const ctx=await browser.newContext();
  await ctx.addCookies([{name:'packsmart_session',value:tokens[index],url:base,httpOnly:true,sameSite:'Strict'}]);
  const page=await ctx.newPage();
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==base||(req.method()!=='GET'&&!['/api/improvements/review','/api/improvements/approve','/api/improvements/dismiss'].includes(url.pathname))){
      violations.push(req.method()+' '+url.pathname);return route.abort();
    }
    return route.continue();
  });
  await page.goto(base,{waitUntil:'networkidle'});
  return page;
}
const list=page=>page.evaluate(async()=>{const res=await fetch('/api/improvements');if(!res.ok)throw Error('Queue '+res.status);return res.json();});
try{
  for(const [i,id] of tenants.entries()){
    const s=seedWorkspaceState({},{workspaceId:id,email:id+'@example.test',passwordHash:'fixture-only'});
    const history=i?[event('FAILED',1),event('IN PROGRESS',2)]:[event('COMPLETED',1),event('IN PROGRESS',2),event('IN PROGRESS',2),event('COMPLETED',3),event('IN PROGRESS',4)];
    s.workRecords=[{id:'same-dispatch-job',workspaceId:id,source:'dispatch',status:'IN PROGRESS',history,title:'private-customer@example.test'}];
    const f=memoryFixtures(id,Date.now());
    s.businessMemory={schema:'runvara-business-memory/v1',entries:[f.rule,f.promise,f.label,f.paid,f.test]};
    s.orders=[retainedOrder('paid-order')];
    await store.save(id,s);
    tokens.push(createSessionToken({workspaceId:id,userId:s.users[0].id,email:s.users[0].email,role:'owner',sessionVersion:1},secret));
  }
  const committed = await store.readAll();
  assert.equal(committed[tenants[0]].improvementFindings.length,1);
  assert.deepEqual(committed[tenants[1]].improvementFindings,[]);
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,headless:true,args:['--no-sandbox']});
  await start();
  const primary=await open(0), other=await open(1);
  // Existing dashboard bootstrap materializes the daily brief on first visit.
  // Snapshot both signed-in workspaces immediately before any improvement interaction.
  const before=await store.readAll();
  const memory=page=>page.evaluate(async()=>(await (await fetch('/api/bootstrap')).json()).dashboard.businessMemory);
  const initialMemory=await memory(primary);
  assert.equal(initialMemory.marketing.observedPaid,1);
  assert.equal(initialMemory.completed.length,0);
  await primary.locator('#pulse-business-memory').waitFor({state:'visible'});
  const queue=await list(primary);assert.equal(queue.items.length,1);
  assert.doesNotMatch(JSON.stringify(queue),/private-customer/);
  assert.equal((await list(other)).items.length,0);
  const decide=(page,operation,item)=>page.evaluate(async({operation,id,version})=>{
    const {csrf}=await (await fetch('/api/bootstrap')).json();
    return (await fetch('/api/improvements/'+operation,{method:'POST',headers:{'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify({id,version})})).status;
  },{operation,id:item.id,version:item.version});
  assert.ok([403,404,409].includes(await decide(other,'review',queue.items[0])));
  await primary.locator('[data-improvement-action="open"]').click();
  const post=primary.waitForResponse(r=>r.url()===base+'/api/improvements/review');
  await primary.locator('[data-improvement-action="review"]').click();
  assert.equal((await post).status(),200);
  assert.equal((await list(primary)).items[0].status,'reviewed');
  assert.deepEqual(await memory(primary),initialMemory);
  await primary.locator('[data-improvement-action="approve"]').click();
  await primary.locator('[data-improvement-action="copy"]').waitFor({state:'visible'});
  await stop();await start();
  const recovered=await open(0);
  assert.equal((await list(recovered)).items[0].status,'approved');
  assert.deepEqual(await memory(recovered),initialMemory);
  const after=await store.readAll();
  function businessState({_revision,improvementReviewAudit,...state}){return state;}
  for(const id of tenants)assert.deepEqual(businessState(after[id]),businessState(before[id]),id);
  assert.deepEqual(violations,[]);
  const updated=await store.get(tenants[0]);
  updated.workRecords[0].history.push(event('COMPLETED',5),event('IN PROGRESS',6));
  await store.save(tenants[0],updated);
  const revised=(await list(recovered)).items[0];
  assert.notEqual(revised.version,queue.items[0].version);
  assert.notEqual(revised.status,'approved');
  assert.ok([404,409].includes(await decide(recovered,'approve',queue.items[0])));
  console.log('PASS: one grouped dispatch brief, owner review retained across restart, retry-only workspace empty, original job and business records preserved.');
}finally{
  await browser?.close();if(child)await stop();await fs.rm(dir,{recursive:true,force:true});
}
