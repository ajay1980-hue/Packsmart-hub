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
const provider=[],external=[],writes=[],memoryPosts=[],pageErrors=[];
const ownerPaths=new Set(['/api/business-memory/acknowledge','/api/business-memory/correct-rule']);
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
  if(req.method()!=='GET'){
   if(req.method()==='POST'&&ownerPaths.has(url.pathname)){memoryPosts.push({index,path:url.pathname});return route.continue();}
   writes.push({method:req.method(),path:url.pathname});return route.abort();
  }
  // The second tenant attempts to request the first tenant using an untrusted header.
  if(index===1&&url.pathname==='/api/bootstrap')return route.continue({headers:{...req.headers(),'x-workspace-id':'sample-packsmart'}});
  return route.continue();
 });
 await page.goto(base,{waitUntil:'networkidle'});return {ctx,page,card:page.locator('#pulse-business-memory')};
}
async function snapshot(page){return page.evaluate(async()=>await(await fetch('/api/bootstrap')).json());}
async function post(page,endpoint,body,{csrf=true}={}){
 return page.evaluate(async({endpoint,body,csrf})=>{
  const b=await(await fetch('/api/bootstrap')).json();
  const response=await fetch('/api/business-memory/'+endpoint,{method:'POST',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':b.csrf}:{})},body:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
 },{endpoint,body,csrf});
}
async function correctThroughUi(view,rule,owner,code='review_shipping'){
 const form=view.card.locator('[data-memory-rule-id="'+rule.id+'"]');
 if(!(await form.isVisible()))await view.card.getByText('Correct an owner rule',{exact:true}).click();
 await form.locator('[name=owner]').fill(owner);await form.locator('[name=code]').selectOption(code);
 const pending=view.page.waitForResponse(r=>r.url()===base+'/api/business-memory/correct-rule'&&r.request().method()==='POST');
 await form.locator('[data-memory-correct-rule]').click();const response=await pending;
 return {status:response.status(),body:await response.json()};
}
async function acknowledgeThroughUi(view,action){
 const pending=view.page.waitForResponse(r=>r.url()===base+'/api/business-memory/acknowledge'&&r.request().method()==='POST');
 await view.card.locator('[data-action-id="'+action.actionId+'"] [data-memory-acknowledge]').click();
 const response=await pending;return {status:response.status(),body:await response.json()};
}
function requestAction(a){return {actionId:a.actionId,version:a.version,urgency:a.urgency};}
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
   await card.getByText('Decision and evidence history',{exact:true}).click();
   assert.match(await card.locator(':scope > details').filter({hasText:'Decision and evidence history'}).textContent(),/GM-TEST:warehouse · stock · corrected/);
   assert.match(await card.locator(':scope > details').filter({hasText:'Decision and evidence history'}).textContent(),/Reorder threshold: 100 each/);
   assert.match(await card.locator(':scope > details').filter({hasText:'Decision and evidence history'}).textContent(),/Reorder threshold: 20 each/);
   assert.ok(await card.locator('[data-memory-acknowledge]').count()>0,'bounded local review controls are present');
   assert.equal(await card.locator('button:not([data-memory-acknowledge]):not([data-memory-correct-rule])').count(),0,'no approval or execution controls');
   assert.equal(await card.locator('[data-memory-rule-id]').count(),1,'only the current owner rule is editable');
   const snapshot=await page.evaluate(async()=>await(await fetch('/api/bootstrap')).json());
   assert.ok(snapshot.dashboard.businessMemory.actions.every(a=>a.executionAllowed===false));
   assert.ok(await card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1),'fits viewport');
   await card.getByText('Decision and evidence history',{exact:true}).click();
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
 // Actual owner interactions in two signed-in workspaces. A stale tab cannot
 // overwrite a correction, and a review never approves or closes an action.
 const primary=await open(0),staleTab=await open(0),secondOwner=await open(1);
 let a,retainedAction,correctedRule;
 try{
  await Promise.all([primary.card.waitFor({state:'visible'}),staleTab.card.waitFor({state:'visible'}),secondOwner.card.waitFor({state:'visible'})]);
  const before=(await snapshot(primary.page)).dashboard.businessMemory;
  const firstRule=before.ownerControls.rules[0];
  const initialEntries=(await store.get(sessions[0].workspaceId)).businessMemory.entries.length;
  const csrfDenied=await post(primary.page,'correct-rule',{ruleId:firstRule.id,version:firstRule.version,value:{...firstRule.value,owner:'No-csrf-owner'}},{csrf:false});
  assert.equal(csrfDenied.status,403);assert.equal((await store.get(sessions[0].workspaceId)).businessMemory.entries.length,initialEntries);
  const foreign=await post(secondOwner.page,'correct-rule',{ruleId:firstRule.id,version:firstRule.version,value:{...firstRule.value,owner:'Foreign-owner'}});
  assert.equal(foreign.status,409,'an exact rule version from another workspace is rejected');
  const correction=await correctThroughUi(primary,firstRule,'Reviewed-owner','review_pricing');
  assert.equal(correction.status,200);assert.equal(correction.body.changed,true);
  correctedRule=correction.body.businessMemory.ownerControls.rules[0];
  assert.notEqual(correctedRule.id,firstRule.id);assert.equal(correctedRule.value.owner,'Reviewed-owner');
  assert.equal(correction.body.externalWrites,false);
  const superseded=correction.body.businessMemory.history.find(r=>r.id===firstRule.id);
  assert.equal(superseded.status,'corrected');
  const history=correction.body.businessMemory.history.find(r=>r.id===correctedRule.id);
  assert.equal(history.audit.actorUserId,sessions[0].userId);assert.equal(history.audit.operation,'correct_rule');
  assert.equal(history.audit.targetVersion,firstRule.version);
  const staleCorrection=await correctThroughUi(staleTab,firstRule,'Stale-tab-owner');
  assert.equal(staleCorrection.status,409);assert.equal(staleCorrection.body.code,'MEMORY_CORRECTION_CONFLICT');
  assert.equal((await memory.read(sessions[0],Date.now())).ownerControls.rules[0].value.owner,'Reviewed-owner');
  const secondRule=(await snapshot(secondOwner.page)).dashboard.businessMemory.ownerControls.rules[0];
  const secondCorrection=await correctThroughUi(secondOwner,secondRule,'Second-reviewed-owner','review_process');
  assert.equal(secondCorrection.status,200);assert.equal(secondCorrection.body.changed,true);
  assert.equal(secondCorrection.body.businessMemory.ownerControls.rules[0].value.owner,'Second-reviewed-owner');
  assert.equal((await memory.read(sessions[0],Date.now())).ownerControls.rules[0].value.owner,'Reviewed-owner');
  await primary.page.reload({waitUntil:'networkidle'});
  a=before.actions.find(x=>x.subject==='dispatch-one');
  const acknowledged=await acknowledgeThroughUi(primary,a);
  assert.equal(acknowledged.status,200);assert.equal(acknowledged.body.changed,true);
  assert.ok(acknowledged.body.businessMemory.actions.some(x=>x.actionId===a.actionId&&!x.promptDue&&!x.executionAllowed));
  assert.equal(acknowledged.body.businessMemory.completed.length,0,'review does not close dispatch');
  const replay=await post(primary.page,'acknowledge',requestAction(a));
  assert.equal(replay.status,200);assert.equal(replay.body.changed,false);
  const secondAction=secondCorrection.body.businessMemory.actions.find(x=>x.subject==='dispatch-one');
  await secondOwner.page.reload({waitUntil:'networkidle'});
  const secondAck=await acknowledgeThroughUi(secondOwner,secondAction);
  assert.equal(secondAck.status,200);assert.equal(secondAck.body.changed,true);
  assert.equal(secondAck.body.businessMemory.completed.length,0);
  retainedAction=before.actions.find(x=>x.code==='check_retained_order');
  const raced=await Promise.all([post(primary.page,'acknowledge',requestAction(retainedAction)),post(primary.page,'acknowledge',requestAction(retainedAction))]);
  assert.deepEqual(raced.map(r=>r.status),[200,200]);assert.equal(raced.filter(r=>r.body.changed).length,1,'racing duplicate reviews append once');
  const saved=await store.get(sessions[0].workspaceId);
  const reviews=saved.businessMemory.entries.filter(r=>r.kind==='prompt'&&r.value.actionId===retainedAction.actionId);
  assert.equal(reviews.length,1);assert.equal(reviews[0].audit.actorUserId,sessions[0].userId);
  assert.equal(reviews[0].audit.operation,'acknowledge');assert.equal(reviews[0].audit.targetVersion,retainedAction.version);
  assert.ok((await memory.read(sessions[0],Date.now())).actions.every(x=>x.executionAllowed===false));
 }finally{await Promise.all([primary.ctx.close(),staleTab.ctx.close(),secondOwner.ctx.close()]);}
 // Actual server process termination, retained FileStore, new server process.
 await stop();await start();
 const restarted=await open(0);
 try{
  await restarted.card.waitFor({state:'visible'});
  assert.match(await restarted.card.locator('[data-action-id="'+a.actionId+'"]').textContent(),/No repeat prompt/);
  assert.match(await restarted.card.textContent(),/1 verified paid orders/);
  assert.equal((await snapshot(restarted.page)).dashboard.businessMemory.ownerControls.rules[0].value.owner,'Reviewed-owner');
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
  const staleReview=await post(restarted.page,'acknowledge',requestAction(retainedAction));
  assert.equal(staleReview.status,200);assert.equal(staleReview.body.changed,false);
  assert.equal(staleReview.body.businessMemory.actions.find(x=>x.actionId===retainedAction.actionId).promptDue,true,'old evidence cannot acknowledge the changed source');
  assert.match(await restarted.card.textContent(),/1 verified paid orders/);
  await memory.append(sessions[0],fixtures[0].scan,Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.equal(await restarted.card.locator('[data-action-id="'+a.actionId+'"]').count(),0);
  assert.match(await restarted.card.textContent(),/Completed on verified evidence.*dispatch-one/s);
  const expiredAt=Date.now()-1;
  const corrected={...fixtures[0].rule,id:'shipping-rule-expired',sourceRef:'expired-rule-proof',observedAt:expiredAt-1,receivedAt:expiredAt-1,expiresAt:expiredAt,supersedes:correctedRule.id};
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
 const secondRestarted=await open(1);
 try{
  await secondRestarted.card.waitFor({state:'visible'});
  const secondRecovered=(await snapshot(secondRestarted.page)).dashboard.businessMemory;
  assert.equal(secondRecovered.ownerControls.rules[0].value.owner,'Second-reviewed-owner');
  const secondDispatch=secondRecovered.actions.find(x=>x.subject==='dispatch-one');
  assert.equal(secondDispatch.promptDue,false);assert.equal(secondRecovered.completed.length,0);
  assert.match(await secondRestarted.card.locator('[data-action-id="'+secondDispatch.actionId+'"]').textContent(),/No repeat prompt/);
  assert.doesNotMatch(await secondRestarted.card.textContent(),/Reviewed-owner|Stale-tab-owner|Foreign-owner/);
 }finally{await secondRestarted.ctx.close();}
 const unchanged=await memory.read(sessions[1],Date.now());assert.equal(unchanged.completed.length,0);assert.equal(unchanged.marketing.unknownAttribution,1);assert.equal(unchanged.ownerControls.rules[0].value.owner,'Second-reviewed-owner');
 // Demotion is checked using retained identity, not a forged cookie role.
 const staffState=await store.get(sessions[1].workspaceId);staffState.users[0].role='staff';await store.save(sessions[1].workspaceId,staffState);
 const staff=await open(1);
 try{assert.equal(await staff.card.isVisible(),false);const denied=await post(staff.page,'acknowledge',requestAction(a));assert.equal(denied.status,403);}finally{await staff.ctx.close();}
 assert.deepEqual(provider,[]);assert.deepEqual(external,[]);assert.deepEqual(writes,[]);assert.deepEqual(pageErrors,[]);
 assert.ok(memoryPosts.some(p=>p.index===0&&p.path.endsWith('/correct-rule'))&&memoryPosts.some(p=>p.index===1&&p.path.endsWith('/correct-rule')));
 assert.ok(memoryPosts.some(p=>p.index===0&&p.path.endsWith('/acknowledge'))&&memoryPosts.some(p=>p.index===1&&p.path.endsWith('/acknowledge')));
 console.log('PASS: signed-in Command Centre, two synthetic workspaces; paid-order/test/attribution rules; retained-order capture, refund review, duplicate observations, customer-data exclusion and restart acknowledgement; corrected/stale/conflicting rules; duplicate events; actual process restart; prompt dedupe; current-label-only completion; signed-in owner corrections and acknowledgements with actor audit; stale-tab/foreign-version/CSRF rejection; duplicate review race; corrected rules and acknowledgements survive restart; owner isolation and separate approval boundary. 0 provider calls, 0 external browser requests, 0 non-memory browser mutations. Only the two bounded local memory endpoints were allowed.');
}finally{
 if(browser)await browser.close();if(child)await stop();await fs.rm(dir,{recursive:true,force:true});
}
