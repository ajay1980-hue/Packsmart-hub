import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createSessionToken} from '../lib/security.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures,retainedOrder} from './business-memory-fixtures.mjs';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'memory-browser-'));
const file=path.join(dir,'state.json'),secret=randomBytes(32).toString('hex'),now=Date.now();
const env={NODE_ENV:'test',SAAS_STATE_FILE:file};
const store=createStore(env),memory=createLocalBusinessMemory({store,env,schedulerEnabled:false,agentOpsEnabled:false});
const states=[],sessions=[],fixtures=[];
for(const w of ['sample-packsmart','sample-second']){
 const s=seedWorkspaceState({}, {workspaceId:w,name:w+' · SAMPLE DATA',email:w+'@example.test',passwordHash:'fixture-only'});
 s.orders=[retainedOrder('same-source-order',{financialStatus:w==='sample-second'?'REFUNDED':'PAID',customerEmail:'private-customer@example.test'})];
 await store.save(w,s);states.push(s);
 const session={workspaceId:w,userId:s.users[0].id,sessionVersion:1};sessions.push(session);
 const f=memoryFixtures(w,now);fixtures.push(f);
 for(const r of f.initial)await memory.append(session,w==='sample-second'&&r.kind==='promise'?{...r,value:{...r.value,orderRef:'SECOND-PARCEL',owner:'Second-owner'}}:r,now);
 await memory.captureRetainedOrders(session,now);
}
let child,browser,base;
const provider=[],external=[],writes=[],pageErrors=[];
async function start(){
 child=fork(fileURLToPath(new URL('./business-memory-server-fixture.mjs',import.meta.url)),[file,secret],{stdio:['ignore','pipe','pipe','ipc']});
 child.on('message',m=>{if(m.providerCall)provider.push(m);});
 const message=await Promise.race([once(child,'message'),once(child,'exit').then(([code])=>{throw new Error('Fixture startup exit '+code);}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Fixture startup timeout')),15000);timer.unref();})]);
 assert.ok(message[0].port);base='http://127.0.0.1:'+message[0].port;
}
async function stop(){const done=once(child,'exit');child.send('stop');await done;child=null;}
async function open(index,width=1280,role='owner'){
 const ctx=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'});
 if(index!==null){const session=sessions[index],s=states[index];
  const token=createSessionToken({...session,email:s.users[0].email,role},secret);
  await ctx.addCookies([{name:'packsmart_session',value:token,url:base,httpOnly:true,sameSite:'Strict'}]);}
 const page=await ctx.newPage();page.on('pageerror',e=>pageErrors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==base){external.push(url.origin);return route.abort();}
  if(req.method()!=='GET'){writes.push(url.pathname);return route.abort();}
  // The second tenant attempts to request the first tenant using an untrusted header.
  if(index===1&&url.pathname==='/api/bootstrap')return route.continue({headers:{...req.headers(),'x-workspace-id':'sample-packsmart'}});
  return route.continue();
 });
 await page.goto(base,{waitUntil:'networkidle'});return {ctx,page,card:page.locator('#pulse-business-memory')};
}
const evidenceDir=process.env.RUNVARA_DASHBOARD_EVIDENCE_DIR;
try{
 await start();
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
 for(const width of [390,1440]){
  const {ctx,page,card}=await open(0,width);
  try{
   await card.waitFor({state:'visible'});
   const text=await card.textContent();
   assert.match(text,/1 verified paid orders · 1 test orders excluded · 1 attribution unknown/);
   assert.match(text,/campaign link does not prove it caused a sale/);
   assert.match(text,/Verify the payment capture and test-order flag/);
   assert.match(text,/FULFILLED is not a matching carrier scan/);
   assert.doesNotMatch(text,/private-customer|matching refund and payment receipts/);
   assert.match(text,/dispatch-one.*Proposed.*Paid label ready; handover remains unverified/s);
   assert.match(text,/Dispatch-owner/);assert.match(text,/Due date needs setting/);
   assert.match(text,/VIRTUAL-TEST.*current verified stock count/s);
   assert.match(text,/STALE-TEST.*stale/s);
   assert.doesNotMatch(await card.locator('ol').textContent(),/GM-TEST|Supplier follow-up is due/);
   await card.locator(':scope > details > summary').click();
   assert.match(await card.locator(':scope > details').textContent(),/GM-TEST:warehouse · stock · corrected/);
   assert.match(await card.locator(':scope > details').textContent(),/Reorder threshold: 100 each/);
   assert.match(await card.locator(':scope > details').textContent(),/Reorder threshold: 20 each/);
   assert.equal(await card.locator('button,input,select').count(),0,'no approval or execution controls in read-only projection');
   const snapshot=await page.evaluate(async()=>await(await fetch('/api/bootstrap')).json());
   assert.ok(snapshot.dashboard.businessMemory.actions.every(a=>a.executionAllowed===false));
   assert.ok(await card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1),'fits viewport');
   await card.locator(':scope > details > summary').click();
   if(evidenceDir){
    await fs.mkdir(evidenceDir,{recursive:true});
    const capture=path.join(evidenceDir,`business-memory-${width}.png`);
    if(width<600){
     // Capture the real viewport: clipping a card taller than the screen moves
     // fixed/sticky navigation into the middle of a misleading long image.
     await card.evaluate(node=>{
      document.activeElement?.blur();
      const header=document.querySelector('.topbar').getBoundingClientRect().height;
      window.scrollTo(0,scrollY+node.getBoundingClientRect().top-header-16);
     });
     await page.screenshot({path:capture});
    }else await card.screenshot({path:capture});
   }
  }finally{await ctx.close();}
 }
 const second=await open(1);
 try{
  await second.card.waitFor({state:'visible'});
  const snapshot=await second.page.evaluate(async()=>await(await fetch('/api/bootstrap')).json());
  const list=snapshot.dashboard.businessMemory.actions;
  assert.equal(list.find(a=>a.subject==='dispatch-one').owner,'Second-owner');
  assert.equal(list.find(a=>a.subject==='dispatch-one').code,'check_label','mismatched label must be checked before replacement postage');
  assert.doesNotMatch(await second.card.textContent(),/Dispatch-owner/);
  assert.match(await second.card.textContent(),/matching refund and payment receipts/);
  assert.doesNotMatch(await second.card.textContent(),/Verify the payment capture and test-order flag|private-customer/);
 }finally{await second.ctx.close();}
 const anonymous=await open(null);
 try{assert.equal(await anonymous.card.isVisible(),false);assert.equal(await anonymous.page.evaluate(async()=> (await fetch('/api/bootstrap')).status),401);}finally{await anonymous.ctx.close();}
 // Actual server process termination, retained FileStore, new server process.
 const before=await memory.read(sessions[0],Date.now()),a=before.actions.find(x=>x.subject==='dispatch-one');
 assert.equal(await memory.acknowledge(sessions[0],a,Date.now()),true);
 const retainedAction=before.actions.find(x=>x.code==='check_retained_order');
 await memory.acknowledge(sessions[0],retainedAction,Date.now());
 await stop();await start();
 const restarted=await open(0);
 try{
  await restarted.card.waitFor({state:'visible'});
  assert.match(await restarted.card.locator('[data-action-id="'+a.actionId+'"]').textContent(),/No repeat prompt/);
  assert.match(await restarted.card.textContent(),/1 verified paid orders/);
  assert.equal(await memory.captureRetainedOrders(sessions[0],Date.now()),false);
  assert.match(await restarted.card.locator('[data-action-id="'+retainedAction.actionId+'"]').textContent(),/No repeat prompt/);
  const changed=await store.get(sessions[0].workspaceId);
  changed.orders[0].financialStatus='PARTIALLY_REFUNDED';changed.orders[0].currentTotal='50';
  changed.orders.push(structuredClone(changed.orders[0]));await store.save(sessions[0].workspaceId,changed);
  assert.equal(await memory.captureRetainedOrders(sessions[0],Date.now()),1);
  await restarted.page.reload({waitUntil:'networkidle'});
  const retainedCard=restarted.card.locator('[data-action-id="'+retainedAction.actionId+'"]');
  assert.equal(await retainedCard.count(),1);assert.match(await retainedCard.textContent(),/matching refund and payment receipts/);
  assert.match(await retainedCard.textContent(),/Review pending/);
  assert.match(await restarted.card.textContent(),/1 verified paid orders/);
  await memory.append(sessions[0],fixtures[0].scan,Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.equal(await restarted.card.locator('[data-action-id="'+a.actionId+'"]').count(),0);
  assert.match(await restarted.card.textContent(),/Completed on verified evidence.*dispatch-one/s);
  const corrected={...fixtures[0].rule,id:'shipping-rule-expired',sourceRef:'expired-rule-proof',observedAt:now+1,receivedAt:now+1,expiresAt:now+2,supersedes:fixtures[0].rule.id};
  await memory.append(sessions[0],corrected,Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.match(await restarted.card.locator('ol').textContent(),/Check rule evidence: stale/);
  await memory.append(sessions[0],{...corrected,id:'shipping-rule-conflict',sourceRef:'competing-rule-proof',expiresAt:null},Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.match(await restarted.card.locator('ol').textContent(),/Check rule evidence: conflict/);
  const linked={...fixtures[0].click,id:'verified-link',sourceKind:'verified_order_action_receipt',supersedes:fixtures[0].click.id,observedAt:now+3,receivedAt:now+3};
  await memory.append(sessions[0],linked,Date.now());
  assert.equal(await memory.append(sessions[0],fixtures[0].paid,Date.now()),false);
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.match(await restarted.card.textContent(),/1 verified paid orders · 1 test orders excluded · 0 attribution unknown · 1 action-linked, not causal/);
 }finally{await restarted.ctx.close();}
 const unchanged=await memory.read(sessions[1],Date.now());assert.equal(unchanged.completed.length,0);assert.equal(unchanged.marketing.unknownAttribution,1);
 // Demotion is checked using retained identity, not a forged cookie role.
 const staffState=await store.get(sessions[1].workspaceId);staffState.users[0].role='staff';await store.save(sessions[1].workspaceId,staffState);
 const staff=await open(1);
 try{assert.equal(await staff.card.isVisible(),false);}finally{await staff.ctx.close();}
 assert.deepEqual(provider,[]);assert.deepEqual(external,[]);assert.deepEqual(writes,[]);assert.deepEqual(pageErrors,[]);
 console.log('PASS: signed-in Command Centre, two synthetic workspaces; paid-order/test/attribution rules; retained-order capture, refund review, duplicate observations, customer-data exclusion and restart acknowledgement; corrected/stale/conflicting rules; duplicate events; actual process restart; prompt dedupe; current-label-only completion; owner isolation and read-only approval boundary. 0 provider calls, 0 external browser requests, 0 browser mutations.');
}finally{
 if(browser)await browser.close();if(child)await stop();await fs.rm(dir,{recursive:true,force:true});
}
