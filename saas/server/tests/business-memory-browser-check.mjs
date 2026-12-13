import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,fork,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createSessionToken} from '../lib/security.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures,retainedOrder,paymentReceiptFixtures,carrierReceiptFixture} from './business-memory-fixtures.mjs';
import {issueSyntheticPaymentReceiptBatch,inspectSyntheticPaymentReceipts} from '../lib/business-memory-payment-source.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {issueSyntheticMemoryReconciliationReceipt} from '../lib/business-memory-reconciliation-source.mjs';
import {createProtectedStagingReconciliationAdapter} from '../lib/business-memory-reconciliation-staging-adapter.mjs';
import {createMemoryStagingReadService} from '../lib/business-memory-staging-service.mjs';
import {startAuthenticatedPrivateMemoryStaging} from '../lib/business-memory-private-staging-entry.mjs';
import {createStagingFileReaders} from './business-memory-staging-file-readers.mjs';

const repoRoot=fileURLToPath(new URL('../../../',import.meta.url));
const releaseCommit=execFileSync('git',['rev-parse','--verify','HEAD^{commit}'],{cwd:repoRoot,encoding:'utf8'}).trim();
assert.match(releaseCommit,/^[a-f0-9]{40}$/);
if(process.env.RUNVARA_EXPECTED_RELEASE_COMMIT!==undefined){
 assert.equal(releaseCommit,process.env.RUNVARA_EXPECTED_RELEASE_COMMIT,'checkout differs from the candidate selected for acceptance');
}

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'memory-browser-'));
const file=path.join(dir,'state.json'),secret=randomBytes(32).toString('hex'),now=Date.now();
const env={NODE_ENV:'test',SAAS_STATE_FILE:file};
const store=createStore(env),memory=createLocalBusinessMemory({store,env,schedulerEnabled:false,agentOpsEnabled:false});
const states=[],sessions=[],fixtures=[],paymentFixtures=[],paymentReceipts=[];
for(const w of ['sample-packsmart','sample-second']){
 const s=seedWorkspaceState({}, {workspaceId:w,name:w+' · SAMPLE DATA',email:w+'@example.test',passwordHash:'fixture-only'});
 s.orders=[retainedOrder('same-source-order',{financialStatus:w==='sample-second'?'REFUNDED':'PAID',customerEmail:'private-customer@example.test'})];
 await store.save(w,s);states.push(s);
 const session={workspaceId:w,userId:s.users[0].id,sessionVersion:1};sessions.push(session);
 const f=memoryFixtures(w,now);fixtures.push(f);
 for(const r of f.initial.filter(r=>!['payment','handover'].includes(r.kind)))await memory.append(session,w==='sample-second'&&r.kind==='promise'?{...r,value:{...r.value,orderRef:'SECOND-PARCEL',owner:'Second-owner'}}:r,now);
 const payments=paymentReceiptFixtures(w,now);paymentFixtures.push(payments);
 const receipt=issueSyntheticPaymentReceiptBatch(payments.batch());paymentReceipts.push(receipt);
 assert.equal(await memory.captureSyntheticSourceEvidence(session,{payment:receipt},now),3);
 assert.equal(await memory.captureSyntheticSourceEvidence(session,{payment:receipt},now),false,'duplicate synthetic capture does not add another sale');
 await memory.captureRetainedOrders(session,now);
}
let child,browser,base;
const provider=[],external=[],writes=[],memoryPosts=[],pageErrors=[];
const ownerPaths=new Set(['/api/business-memory/acknowledge','/api/business-memory/correct-rule',
 '/api/business-memory/propose-reconciliation','/api/business-memory/review-reconciliation']);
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
async function assertStagingInformation(view,proposalId,qualified){
 const feed=(await snapshot(view.page)).dashboard.businessMemory;
 const proposal=feed.reconciliation.items.find(p=>p.id===proposalId);assert.ok(proposal);
 const item=view.card.locator('[data-memory-reconciliation-id="'+proposalId+'"]');
 const status=item.locator('[data-memory-staging-qualification]');
 assert.equal(await status.count(),1,'each proposal shows an informational qualification status');
 const text=await status.textContent();
 if(qualified){
  assert.equal(proposal.resolutionQualification,'synthetic_protected_staging');
  assert.equal(proposal.resolutionReleaseCommit,releaseCommit);
  assert.match(text,/Recorded: Protected-staging metadata qualified/);
  assert.ok(text.includes('release '+releaseCommit.slice(0,12)));
  assert.match(text,/synthetic, read-only evidence; not production authority/);
 }else{
  assert.equal(proposal.resolutionQualification,undefined);
  assert.match(text,/Protected-staging qualification: unverified/);
  assert.equal(proposal.resolutionReleaseCommit,undefined);
  assert.doesNotMatch(text,/release [a-f0-9]{12}|metadata qualified/);
 }
 assert.equal(await status.locator('button,input,select,a').count(),0,'qualification status is informational only');
 assert.equal(await item.locator('button').count(),0,'resolved or reviewed proposal cannot execute a staging action');
 assert.equal(feed.reconciliation.productionReady,false);assert.equal(feed.reconciliation.executionAllowed,false);
 assert.ok(feed.actions.every(action=>action.executionAllowed===false));
 const serialized=JSON.stringify(feed);
 assert.doesNotMatch(serialized,/providerObjectId|verifierRef|commitPermit|bindingReader|readbackReader|authorityId|sourceIdentity|config-verifier|source-verifier|synthetic-config-authority|synthetic-source-authority|synthetic-config-source|synthetic-source-reader|packsmart-store-metadata|private-customer|accessToken|clientSecret|passwordHash/);
 assert.doesNotMatch(await view.card.textContent(),/config-verifier|source-verifier|packsmart-store-metadata|private-customer/);
 assert.ok(await view.card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1),'qualification information fits390px');
 return text;
}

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
async function proposeThroughUi(view,candidate){
 const pending=view.page.waitForResponse(r=>r.url()===base+'/api/business-memory/propose-reconciliation'&&r.request().method()==='POST');
 await view.card.locator('[data-memory-reconciliation-target="'+candidate.sourceId+'"] [data-memory-prepare-reconciliation]').click();
 const response=await pending;return {status:response.status(),body:await response.json()};
}
async function reviewThroughUi(view,proposal){
 const pending=view.page.waitForResponse(r=>r.url()===base+'/api/business-memory/review-reconciliation'&&r.request().method()==='POST');
 await view.card.locator('[data-memory-reconciliation-id="'+proposal.id+'"] [data-memory-review-reconciliation]').click();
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
   assert.match(text,/Synthetic local rehearsal · recorded evidence only/);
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
   assert.equal(await card.locator('button:not([data-memory-acknowledge]):not([data-memory-correct-rule]):not([data-memory-prepare-reconciliation]):not([data-memory-review-reconciliation])').count(),0,'no approval or execution controls');
   assert.equal(await card.locator('[data-memory-rule-id]').count(),1,'only the current owner rule is editable');
   const snapshot=await page.evaluate(async()=>await(await fetch('/api/bootstrap')).json());
   assert.ok(snapshot.dashboard.businessMemory.actions.every(a=>a.executionAllowed===false));
   assert.deepEqual(snapshot.dashboard.businessMemory.sourceEvidence,{qualification:'synthetic_only',productionReady:false,liveBinding:'unverified'});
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
 let restarted=await open(0);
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
  // A prior acknowledgement covers only its exact evidence. A claimed scan
  // for an unknown current booking must become a visible, actionable check.
  const untouchedSecondMemory=structuredClone((await store.get(sessions[1].workspaceId)).businessMemory);
  const unknownScan={...fixtures[0].scan,id:'unrecognised-booking-scan',sourceRef:'synthetic-unrecognised-booking-proof',supersedes:null,
   value:{...fixtures[0].scan.value,booking:'unrecognised-booking'}};
  assert.equal(await memory.append(sessions[0],unknownScan,Date.now()),true);
  await restarted.page.reload({waitUntil:'networkidle'});
  let dispatchFeed=(await snapshot(restarted.page)).dashboard.businessMemory;
  const blockedDispatch=dispatchFeed.actions.find(action=>action.subject==='dispatch-one'&&action.code==='check_handover');
  assert.ok(blockedDispatch,'conflicting current carrier evidence becomes an owner check');
  assert.equal(blockedDispatch.status,'blocked');assert.equal(blockedDispatch.promptDue,true);assert.equal(blockedDispatch.executionAllowed,false);
  assert.match(blockedDispatch.reason,/check which booking belongs to this dispatch/i);
  for(const proof of [fixtures[0].promise.sourceRef,fixtures[0].labelNew.sourceRef,unknownScan.sourceRef])assert.ok(blockedDispatch.sources.includes(proof));
  const blockedCard=restarted.card.locator('[data-action-id="'+blockedDispatch.actionId+'"]');
  assert.match(await blockedCard.textContent(),/Review pending/);
  const blockedProof=blockedCard.locator('details').filter({hasText:'Supporting evidence'});
  assert.notEqual(await blockedProof.getAttribute('open'),null,'blocked evidence details open by default');
  assert.equal(await blockedProof.locator('small').isVisible(),true,'supporting proof is visible to the owner');
  for(const proof of blockedDispatch.sources)assert.ok((await blockedProof.locator('small').textContent()).includes(proof));
  assert.equal(dispatchFeed.completed.length,0);
  const dispatchReview=await acknowledgeThroughUi(restarted,blockedDispatch);
  assert.equal(dispatchReview.status,200);assert.equal(dispatchReview.body.changed,true);
  assert.equal(await memory.append(sessions[0],unknownScan,Date.now()),false,'exact duplicate carrier event is quiet');
  await restarted.ctx.close();await stop();await start();restarted=await open(0);
  await restarted.card.waitFor({state:'visible'});
  dispatchFeed=(await snapshot(restarted.page)).dashboard.businessMemory;
  const recoveredCheck=dispatchFeed.actions.find(action=>action.actionId===blockedDispatch.actionId);
  assert.equal(recoveredCheck.version,blockedDispatch.version);assert.equal(recoveredCheck.promptDue,false);
  assert.match(await restarted.card.locator('[data-action-id="'+blockedDispatch.actionId+'"]').textContent(),/No repeat prompt/);
  const replacementLabel={...fixtures[0].labelNew,id:'label-current-corrected',sourceRef:'synthetic-current-booking-correction',
   observedAt:now-7000,receivedAt:now-7000,supersedes:fixtures[0].labelNew.id,value:{...fixtures[0].labelNew.value,bookedAt:now-7500}};
  assert.equal(await memory.append(sessions[0],replacementLabel,Date.now()),true);
  await restarted.page.reload({waitUntil:'networkidle'});
  const replacementCheck=(await snapshot(restarted.page)).dashboard.businessMemory.actions.find(action=>action.actionId===blockedDispatch.actionId);
  assert.notEqual(replacementCheck.version,blockedDispatch.version,'replacement booking evidence changes the review version');
  assert.equal(replacementCheck.promptDue,true);assert.ok(replacementCheck.sources.includes(replacementLabel.sourceRef));
  assert.match(await restarted.card.locator('[data-action-id="'+replacementCheck.actionId+'"]').textContent(),/Review pending/);
  assert.deepEqual((await store.get(sessions[1].workspaceId)).businessMemory,untouchedSecondMemory,'dispatch review and replacement are workspace-scoped');
  const carrierContext={subject:'dispatch-one',provider:'parcel2go',account:'synthetic-carrier',trackingRef:'current-tracking'};
  const oldReceipt=createSyntheticMemoryCarrierReceipt(carrierReceiptFixture(sessions[0].workspaceId,now,{old:true,capturedAt:Date.now()}));
  await memory.captureSyntheticSourceEvidence(sessions[0],{carrier:{...carrierContext,receipt:oldReceipt}},Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.equal((await snapshot(restarted.page)).dashboard.businessMemory.completed.length,0,'an old booking scan cannot clear the current dispatch');
  assert.ok((await snapshot(restarted.page)).dashboard.businessMemory.actions.some(x=>x.subject==='dispatch-one'));
  const currentReceiptInput=carrierReceiptFixture(sessions[0].workspaceId,now,{capturedAt:Date.now()});
  currentReceiptInput.booking.bookedAt=replacementLabel.value.bookedAt;
  const currentReceipt=createSyntheticMemoryCarrierReceipt(currentReceiptInput);
  await memory.captureSyntheticSourceEvidence(sessions[0],{carrier:{...carrierContext,receipt:currentReceipt}},Date.now());
  assert.equal(await memory.captureSyntheticSourceEvidence(sessions[0],{carrier:{...carrierContext,receipt:currentReceipt}},Date.now()),false,'duplicate matching carrier receipt is quiet');
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.equal(await restarted.card.locator('[data-action-id="'+a.actionId+'"]').count(),0);
  assert.match(await restarted.card.textContent(),/Completed on verified evidence.*dispatch-one/s);
  const completionFeed=(await snapshot(restarted.page)).dashboard.businessMemory;
  const completedDispatch=completionFeed.completed.find(item=>item.subject==='dispatch-one');
  assert.equal(completionFeed.actions.some(item=>item.subject==='dispatch-one'),false,'matching scan closes the dispatch check');
  assert.equal(completedDispatch.eventObservedAt,currentReceiptInput.events[0].observedAt);
  assert.equal(completedDispatch.sourceObservedAt,currentReceiptInput.capturedAt);
  assert.ok(completedDispatch.eventObservedAt<completedDispatch.sourceObservedAt,'actual scan predates the later receipt read');
  const completedCard=restarted.card.locator('[data-memory-completed]').filter({hasText:'dispatch-one'});
  assert.equal(await completedCard.locator('[data-memory-scan-time]').getAttribute('datetime'),new Date(currentReceiptInput.events[0].observedAt).toISOString());
  assert.equal(await completedCard.locator('[data-memory-receipt-time]').getAttribute('datetime'),new Date(currentReceiptInput.capturedAt).toISOString());
  assert.deepEqual((await store.get(sessions[1].workspaceId)).businessMemory,untouchedSecondMemory,'matching closure does not affect the other workspace');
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
  assert.equal(await memory.captureSyntheticSourceEvidence(sessions[0],{payment:paymentReceipts[0]},Date.now()),false);
  await restarted.page.reload({waitUntil:'networkidle'});
  assert.match(await restarted.card.textContent(),/1 verified paid orders · 1 test orders excluded · 0 attribution unknown · 1 action-linked, not causal/);
  const payments=paymentFixtures[0];
  const refundReceipt=issueSyntheticPaymentReceiptBatch(payments.batch([payments.paid,payments.test,payments.refund],Date.now()));
  await memory.captureSyntheticSourceEvidence(sessions[0],{payment:refundReceipt},Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  const refunded=(await snapshot(restarted.page)).dashboard.businessMemory;
  assert.equal(refunded.marketing.observedPaid,0,'refunded source cannot remain a verified paid order');
  assert.equal(refunded.marketing.testOrdersExcluded,1);
  assert.equal(refunded.marketing.actionLinkedNotCausal,0,'campaign association cannot override refunded payment');
  assert.ok(refunded.actions.some(x=>/payment|refund/.test(x.code+' '+x.reason)),'refund requires checking');
  const conflictingReceipt=issueSyntheticPaymentReceiptBatch(payments.batch([payments.paid,payments.test,payments.refund,{...payments.paid,amountPence:3438}],Date.now()));
  await memory.captureSyntheticSourceEvidence(sessions[0],{payment:conflictingReceipt},Date.now());
  await restarted.page.reload({waitUntil:'networkidle'});
  const conflicted=(await snapshot(restarted.page)).dashboard.businessMemory;
  assert.equal(conflicted.marketing.observedPaid,0,'conflicting source receipts cannot silently revive a paid sale');
  assert.ok(conflicted.actions.some(x=>/payment|source|receipt/.test(x.code+' '+x.reason)),'conflicting receipt source requires checking');


 }finally{await restarted.ctx.close();}
 await stop();await start();
 const sourceRestarted=await open(0);
 try{
  await sourceRestarted.card.waitFor({state:'visible'});
  const recovered=(await snapshot(sourceRestarted.page)).dashboard.businessMemory;
  assert.match(await sourceRestarted.card.textContent(),/Synthetic local rehearsal · recorded evidence only/);
  assert.equal(recovered.marketing.observedPaid,0,'refund/conflict suppression survives an actual second restart');
  assert.ok(recovered.actions.some(x=>/payment|source|receipt/.test(x.code+' '+x.reason)));
  assert.ok(recovered.actions.some(x=>x.code==='check_rule'&&/conflict/.test(x.reason)),'conflicting rules remain unresolved after restart');
  assert.ok(recovered.completed.some(x=>x.subject==='dispatch-one'),'matching receipt closure survives restart');
  assert.ok((await store.get(sessions[0].workspaceId)).businessMemory.entries.some(r=>r.kind==='payment'&&r.value.status==='refunded'),'refund history is retained');
 }finally{await sourceRestarted.ctx.close();}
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
 // Reconciliation is an audited review proposal, never a way to turn missing
 // receipts into facts. Both owners must review the exact retained source version.
 const secondPayments=paymentFixtures[1];
 await memory.captureSyntheticSourceEvidence(sessions[1],{payment:issueSyntheticPaymentReceiptBatch(secondPayments.batch([secondPayments.paid,secondPayments.test,secondPayments.refund],Date.now()))},Date.now());
 const reconciliationPrimary=await open(0,390),reconciliationStale=await open(0),reconciliationSecond=await open(1,390);
 let reviewedPrimary,reviewedSecond,staleProposal;
 const pendingSources=[];
 try{
  await Promise.all([reconciliationPrimary.card.waitFor({state:'visible'}),reconciliationStale.card.waitFor({state:'visible'}),reconciliationSecond.card.waitFor({state:'visible'})]);
  const primaryFeed=(await snapshot(reconciliationPrimary.page)).dashboard.businessMemory;
  const secondFeed=(await snapshot(reconciliationSecond.page)).dashboard.businessMemory;
  assert.equal(primaryFeed.marketing.observedPaid,0);assert.equal(secondFeed.marketing.observedPaid,0);
  const initialCompleted=primaryFeed.completed;
  const source=primaryFeed.reconciliation.candidates.find(c=>c.domain==='payment');assert.ok(source);
  const secondSource=secondFeed.reconciliation.candidates.find(c=>c.domain==='payment');assert.ok(secondSource);
  const denied=await post(reconciliationPrimary.page,'propose-reconciliation',{sourceId:source.sourceId,version:source.version},{csrf:false});
  assert.equal(denied.status,403);
  const foreign=await post(reconciliationSecond.page,'propose-reconciliation',{sourceId:source.sourceId,version:source.version});assert.equal(foreign.status,409);
  const prepared=await proposeThroughUi(reconciliationPrimary,source);
  assert.equal(prepared.status,200);assert.equal(prepared.body.changed,true);assert.equal(prepared.body.externalWrites,false);
  staleProposal=prepared.body.businessMemory.reconciliation.items.find(p=>p.sourceId===source.sourceId&&p.sourceVersion===source.version);assert.ok(staleProposal);
  assert.equal(staleProposal.status,'proposed');assert.equal(staleProposal.canReview,true);
  assert.equal(staleProposal.audit.actorUserId,sessions[0].userId);
  await reconciliationPrimary.page.reload({waitUntil:'networkidle'});
  const primaryDossier=reconciliationPrimary.card.locator('[data-memory-reconciliation-id="'+staleProposal.id+'"] [data-memory-reconciliation-evidence]');
  await primaryDossier.locator('summary').click();
  assert.ok(await primaryDossier.locator('[data-memory-reconciliation-evidence-id]').count()>0,'prepared proposal exposes retained evidence summaries');
  assert.ok(await reconciliationPrimary.card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1),'prepared reconciliation fits390px viewport');
  const duplicate=await post(reconciliationPrimary.page,'propose-reconciliation',{sourceId:source.sourceId,version:source.version});
  assert.equal(duplicate.status,200);assert.equal(duplicate.body.changed,false);
  const foreignReview=await post(reconciliationSecond.page,'review-reconciliation',{proposalId:staleProposal.id,version:staleProposal.version});assert.equal(foreignReview.status,409);
  await reconciliationStale.page.reload({waitUntil:'networkidle'});
  const payments=paymentFixtures[0];
  await memory.captureSyntheticSourceEvidence(sessions[0],{payment:issueSyntheticPaymentReceiptBatch(payments.batch([payments.paid,payments.test,payments.refund,{...payments.paid,amountPence:3437}],Date.now()))},Date.now());
  const staleResult=await reviewThroughUi(reconciliationStale,staleProposal);
  assert.equal(staleResult.status,409);assert.equal(staleResult.body.code,'MEMORY_RECONCILIATION_CONFLICT');
  await reconciliationPrimary.page.reload({waitUntil:'networkidle'});
  const freshSource=(await snapshot(reconciliationPrimary.page)).dashboard.businessMemory.reconciliation.candidates.find(c=>c.domain==='payment');
  assert.notEqual(freshSource.version,source.version);
  const freshPrepared=await proposeThroughUi(reconciliationPrimary,freshSource);
  assert.equal(freshPrepared.status,200);assert.equal(freshPrepared.body.changed,true);
  const freshProposal=freshPrepared.body.businessMemory.reconciliation.items.find(p=>p.sourceId===freshSource.sourceId&&p.sourceVersion===freshSource.version);assert.ok(freshProposal);
  await reconciliationPrimary.page.reload({waitUntil:'networkidle'});
  const reviewed=await reviewThroughUi(reconciliationPrimary,freshProposal);
  assert.equal(reviewed.status,200);assert.equal(reviewed.body.changed,true);
  reviewedPrimary=reviewed.body.businessMemory.reconciliation.items.find(p=>p.id===freshProposal.id);
  assert.equal(reviewedPrimary.status,'reviewed');assert.equal(reviewedPrimary.canReview,false);
  assert.equal(reviewedPrimary.reviewAudit.actorUserId,sessions[0].userId);
  assert.ok(Number.isSafeInteger(reviewedPrimary.reviewedAt));
  assert.equal(reviewed.body.businessMemory.reconciliation.items.find(p=>p.id===staleProposal.id).status,'superseded');
  const duplicateReview=await post(reconciliationPrimary.page,'review-reconciliation',{proposalId:freshProposal.id,version:freshProposal.version});
  assert.equal(duplicateReview.status,200);assert.equal(duplicateReview.body.changed,false);
  assert.equal(reviewed.body.businessMemory.marketing.observedPaid,0);
  assert.deepEqual(reviewed.body.businessMemory.completed,initialCompleted,'reconciliation review cannot create completed work');
  assert.ok(reviewed.body.businessMemory.actions.every(action=>action.executionAllowed===false));
  await reconciliationPrimary.page.reload({waitUntil:'networkidle'});
  assert.ok(await reconciliationPrimary.card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1),'reviewed reconciliation fits390px viewport');
  assert.ok(reviewed.body.businessMemory.actions.some(action=>/payment|source|receipt/.test(action.code+' '+action.reason)),'underlying source blocker stays open after review');
  const preparedSecond=await proposeThroughUi(reconciliationSecond,secondSource);
  assert.equal(preparedSecond.status,200);assert.equal(preparedSecond.body.changed,true);
  const secondProposal=preparedSecond.body.businessMemory.reconciliation.items.find(p=>p.sourceId===secondSource.sourceId&&p.sourceVersion===secondSource.version);assert.ok(secondProposal);
  await reconciliationSecond.page.reload({waitUntil:'networkidle'});
  const secondDossier=reconciliationSecond.card.locator('[data-memory-reconciliation-id="'+secondProposal.id+'"] [data-memory-reconciliation-evidence]');
  await secondDossier.locator('summary').click();
  assert.match(await secondDossier.textContent(),/refunded/,'owner can inspect the retained refund behind the review');
  const secondReview=await reviewThroughUi(reconciliationSecond,secondProposal);
  assert.equal(secondReview.status,200);assert.equal(secondReview.body.changed,true);
  reviewedSecond=secondReview.body.businessMemory.reconciliation.items.find(p=>p.id===secondProposal.id);
  assert.equal(reviewedSecond.status,'reviewed');assert.equal(reviewedSecond.reviewAudit.actorUserId,sessions[1].userId);
  assert.equal(secondReview.body.businessMemory.marketing.observedPaid,0);assert.equal(secondReview.body.businessMemory.completed.length,0);
  await reconciliationSecond.page.reload({waitUntil:'networkidle'});
  assert.ok(await reconciliationSecond.card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1),'secondworkspace reviewed reconciliation fits390px viewport');
  pendingSources.push(freshSource.sourceId,secondSource.sourceId);
 }finally{await Promise.all([reconciliationPrimary.ctx.close(),reconciliationStale.ctx.close(),reconciliationSecond.ctx.close()]);}
 await stop();await start();
 let primaryWebToken;
 for(const index of [0,1]){
  const recoveredView=await open(index);
  try{
   await recoveredView.card.waitFor({state:'visible'});
   const recovered=(await snapshot(recoveredView.page)).dashboard.businessMemory;
   if(index===0){
    primaryWebToken=(await recoveredView.ctx.cookies(base)).find(cookie=>cookie.name==='packsmart_session')?.value;
    assert.ok(primaryWebToken,'the signed-in web owner has a web-session cookie');
   }
   const expected=index===0?reviewedPrimary:reviewedSecond;
   const proposal=recovered.reconciliation.items.find(p=>p.id===expected.id);
   assert.equal(proposal.status,'reviewed');assert.equal(proposal.reviewedAt,expected.reviewedAt);
   assert.equal(proposal.reviewAudit.actorUserId,sessions[index].userId);
   assert.equal(recovered.marketing.observedPaid,0,'reviewed reconciliation does not promote refunded or conflicted payments after restart');
   assert.equal(recovered.completed.length,index===0?1:0);assert.ok(recovered.actions.every(action=>action.executionAllowed===false));
   assert.ok(recovered.reconciliation.candidates.some(c=>c.sourceId===pendingSources[index]),'source remains unresolved after review and restart');
   assert.equal(await recoveredView.card.locator('[data-memory-reconciliation-id="'+proposal.id+'"] [data-memory-review-reconciliation]').count(),0,'reviewed exact version is not prompted twice');
   assert.equal(recovered.reconciliation.items.some(p=>p.id===(index===0?reviewedSecond:reviewedPrimary).id),false,'other tenant proposal is not visible');
  }finally{await recoveredView.ctx.close();}
 }
 // Apply one exact local resolution receipt in the first workspace only. The
 // receipt cannot count the order; the matching fresh source capture must be
 // recorded separately. The second workspace remains reviewed and blocked.
 const currentPrimary=(await memory.read(sessions[0],Date.now())).reconciliation.items.find(p=>p.id===reviewedPrimary.id);
 const stagingSessionSecret=randomBytes(32).toString('hex');
 const stagingTokens=sessions.map((session,index)=>
  createSessionToken({...session,email:states[index].users[0].email,role:'owner'},stagingSessionSecret));
 const resolutionAt=Math.max(Date.now(),currentPrimary.sourceObservedAt+1);
 const resolutionBatch=issueSyntheticPaymentReceiptBatch(paymentFixtures[0].batch([paymentFixtures[0].paid,paymentFixtures[0].test],resolutionAt));
 const resolutionSource=inspectSyntheticPaymentReceipts(sessions[0].workspaceId,resolutionBatch,resolutionAt);
 const resolutionReceipt=issueSyntheticMemoryReconciliationReceipt({schema:'business-memory-synthetic-reconciliation/v1',workspaceId:sessions[0].workspaceId,
  domain:currentPrimary.domain,provider:currentPrimary.provider,account:currentPrimary.account,collection:currentPrimary.collection,
  proposalId:currentPrimary.id,proposalVersion:currentPrimary.version,sourceObservedAt:resolutionSource.sourceObservedAt,
  snapshotDigest:resolutionSource.snapshotDigest,covered:currentPrimary.resolutionCoverage});
 const stagingContext=Object.freeze({environment:'protected_staging',serviceId:'sample-staging-rehearsal',releaseCommit});
 const stagingIdentity={...stagingContext,workspaceId:sessions[0].workspaceId,provider:currentPrimary.provider,
  account:currentPrimary.account,providerObjectId:'packsmart-store-metadata'};
 const bindingPath=path.join(dir,'service-binding.json'),readbackPath=path.join(dir,'payment-readback.json');
 const evidenceDigest=record=>createHash('sha256').update(JSON.stringify(record)).digest('hex');
 const bindingRecord={schema:'business-memory-synthetic-staging-binding/v1',...stagingIdentity,accessMode:'read_only',
  observedAt:resolutionAt-1,expiresAt:resolutionAt+60000,verifierRef:'config-verifier'};
 const readbackRecord={schema:'business-memory-synthetic-staging-readback/v1',...stagingIdentity,
  collection:currentPrimary.collection,sourceObservedAt:resolutionSource.sourceObservedAt,snapshotDigest:resolutionSource.snapshotDigest,
  observedAt:resolutionAt,expiresAt:resolutionAt+60000,verifierRef:'source-verifier'};
 async function writeObservation(destination,record){
  await fs.writeFile(destination,JSON.stringify({...record,evidenceDigest:evidenceDigest(record)}),{mode:0o600});
 }
 await writeObservation(bindingPath,bindingRecord);
 const differentRelease=(releaseCommit[0]==='0'?'1':'0')+releaseCommit.slice(1);
 await writeObservation(readbackPath,{...readbackRecord,releaseCommit:differentRelease});
 const readers=createStagingFileReaders({bindingPath,readbackPath});
 const workspaceId=sessions[0].workspaceId;
 const directory=path.join(dir,'private-staging');
 await fs.mkdir(directory,{mode:0o700});
 const snapshotPath=path.join(directory,'snapshot.json');
 await fs.writeFile(snapshotPath,JSON.stringify({
  schema:'business-memory-private-staging-snapshot/v1',...stagingContext,workspaceId,
  state:await store.get(workspaceId,{exactSnapshot:true})
 }),{mode:0o600,flag:'wx'});
 const privateFiles={'workspace journals':file,'isolated snapshot':snapshotPath,
  'binding observation':bindingPath,'readback observation':readbackPath};
 async function fileDigests(files){
  return Object.fromEntries(await Promise.all(Object.entries(files).map(async ([role,filePath])=>{
   const digest=createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
   return [role,digest];
  })));
 }
 async function assertFilesUnchanged(files,before,operation){
  const after=await fileDigests(files);
  for(const role of Object.keys(files)){
   assert.ok(after[role]===before[role],operation+' changed '+role);
  }
 }
 const beforePrivateStart=await fileDigests(privateFiles);
 const approvedSources={
  binding:{authorityId:'synthetic-binding-authority',sourceIdentity:'synthetic-binding-file',verifierRef:'config-verifier'},
  readback:{authorityId:'synthetic-readback-authority',sourceIdentity:'synthetic-readback-file',verifierRef:'source-verifier'}
 };
 const privateStaging=await startAuthenticatedPrivateMemoryStaging({
  directory,workspaceId,serviceId:stagingContext.serviceId,releaseCommit,clock:()=>resolutionAt,stagingSessionSecret,
  ...createStagingFileReaders({bindingPath,readbackPath,checkAvailability:true}),approvedSources
 });
 const selection={proposalId:currentPrimary.id,version:currentPrimary.version,
  sourceObservedAt:resolutionSource.sourceObservedAt,snapshotDigest:resolutionSource.snapshotDigest};
 const stateBeforeStaging=await fs.readFile(file);
 await assert.rejects(privateStaging.read(stagingTokens[0],selection),{code:'MEMORY_STAGING_ADAPTER_INVALID'});
 await assertFilesUnchanged(privateFiles,beforePrivateStart,'private startup or wrong-release inspection');
 await writeObservation(readbackPath,readbackRecord);
 const beforeInspection=await fileDigests(privateFiles);
 const scopeDenied={code:'MEMORY_SCOPE_DENIED'};
 await assert.rejects(privateStaging.read(undefined,selection),scopeDenied,'a private read needs a signed session');
 await assert.rejects(privateStaging.read(sessions[0],selection),scopeDenied,'plain owner claims cannot authenticate');
 await assert.rejects(privateStaging.read(primaryWebToken,selection),scopeDenied,'web login does not grant private staging access');
 await assert.rejects(privateStaging.read(stagingTokens[1],selection),scopeDenied,'the second staging owner cannot inspect the first workspace');
 const privateResult=await privateStaging.read(stagingTokens[0],selection);
 assert.equal(privateResult.status,'prepared');
 assert.equal(privateResult.inspection.status,'verified');
 assert.equal(privateResult.inspection.domain,'payment');
 assert.equal(privateResult.inspection.releaseCommit,releaseCommit);
 assert.equal(privateResult.productionReady,false);
 assert.equal(privateResult.externalWrites,false);
 assert.equal(Object.hasOwn(privateResult,'qualification'),false);
 assert.equal(Object.hasOwn(privateResult,'commitPermit'),false);
 assert.doesNotMatch(JSON.stringify(privateResult),/passwordHash|private-customer|sourceIdentity|providerObjectId|verifierRef|commitPermit|packsmart-store-metadata|config-verifier|source-verifier/);
 await assertFilesUnchanged(privateFiles,beforeInspection,'private inspection');

 // Pass the same reviewed payment observation through the actual one-shot process.
 const manifest={schema:'business-memory-staging-operator/v1',directory,workspaceId,
  serviceId:stagingContext.serviceId,releaseCommit,approvedSources:{}};
 const packets=[];
 for(const [role,sourcePath] of [['binding',bindingPath],['readback',readbackPath]]){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const identity=approvedSources[role];
  manifest.approvedSources[role]={...identity,publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64')};
  const metadata=JSON.parse(await fs.readFile(sourcePath,'utf8'));
  const payload=Buffer.from(JSON.stringify({schema:'business-memory-staging-attestation/v1',role,...identity,metadata}));
  packets.push(Buffer.concat([sign(null,payload,privateKey),payload]));
 }
 const operatorInputs=[['manifest',JSON.stringify(manifest)],['session-key',stagingSessionSecret],
  ['binding-packet',packets[0]],['readback-packet',packets[1]]];
 const commandFiles={...privateFiles};
 const handles=[];
 try{
  for(const [name,content] of operatorInputs){
   const inputPath=path.join(dir,'cli-'+name);
   await fs.writeFile(inputPath,content,{flag:'wx',mode:0o400});
   handles.push(await fs.open(inputPath,'r'));
   commandFiles[name]=inputPath;
  }
  const beforeCommand=await fileDigests(commandFiles);
  const command=spawnSync(process.execPath,[path.join(repoRoot,'saas/server/scripts/inspect-private-memory-staging.mjs')],{
   cwd:repoRoot,env:{PATH:process.env.PATH,NODE_ENV:'test'},encoding:'utf8',timeout:15000,maxBuffer:32768,
   input:JSON.stringify({token:stagingTokens[0],selection}),stdio:['pipe','pipe','pipe',...handles.map(handle=>handle.fd)]
  });
  assert.ifError(command.error);
  assert.equal(command.status,0,'one-shot inspection should return the reviewed payment');
  assert.equal(command.stderr.length,0,'successful inspection should emit no diagnostics');
  assert.deepEqual(JSON.parse(command.stdout),privateResult,'one-shot inspection must match the private in-process result');
  await assertFilesUnchanged(commandFiles,beforeCommand,'one-shot inspection');
 }finally{
  await Promise.all(handles.map(handle=>handle.close()));
 }

 // The separate local rehearsal explicitly records its own qualification.
 const stagingAdapter=createProtectedStagingReconciliationAdapter({...readers,clock:()=>resolutionAt});
 const stagingService=createMemoryStagingReadService({context:stagingContext,store,adapter:stagingAdapter,clock:()=>resolutionAt});
 const staged=await stagingService.read(sessions[0],selection);
 assert.deepEqual(await fs.readFile(file),stateBeforeStaging,'preparation alone leaves both workspace journals unchanged');
 assert.ok(staged.qualification);assert.ok(staged.commitPermit);
 assert.equal(staged.status,'prepared');assert.equal(staged.productionReady,false);assert.equal(staged.externalWrites,false);
 assert.equal(await memory.recordSyntheticReconciliation(sessions[0],{proposalId:currentPrimary.id,version:currentPrimary.version,
  resolution:resolutionReceipt,qualification:staged.qualification,commitPermit:staged.commitPermit,source:{payment:resolutionBatch}},resolutionAt),true);
 let resolutionView=await memory.read(sessions[0],resolutionAt);
 assert.equal(resolutionView.reconciliation.items.find(p=>p.id===currentPrimary.id).status,'resolving');
 assert.equal(resolutionView.marketing.observedPaid,0,'resolution receipt alone cannot count a sale');
 await memory.captureSyntheticSourceEvidence(sessions[0],{payment:resolutionBatch},resolutionAt);
 resolutionView=await memory.read(sessions[0],resolutionAt);
 assert.equal(resolutionView.reconciliation.items.find(p=>p.id===currentPrimary.id).status,'resolved');
 assert.equal(resolutionView.marketing.observedPaid,1);assert.equal(resolutionView.marketing.testOrdersExcluded,1);
 assert.ok(resolutionView.actions.every(action=>action.executionAllowed===false));
 const beforeRestartPrimary=await open(0,390),beforeRestartSecond=await open(1,390);
 let primaryQualificationText,secondQualificationText;
 try{
  await Promise.all([beforeRestartPrimary.card.waitFor({state:'visible'}),beforeRestartSecond.card.waitFor({state:'visible'})]);
  primaryQualificationText=await assertStagingInformation(beforeRestartPrimary,currentPrimary.id,true);
  secondQualificationText=await assertStagingInformation(beforeRestartSecond,reviewedSecond.id,false);
 }finally{await Promise.all([beforeRestartPrimary.ctx.close(),beforeRestartSecond.ctx.close()]);}
 await stop();await start();
 const resolvedCommandCentre=await open(0,390),unresolvedCommandCentre=await open(1,390);
 try{
  await Promise.all([resolvedCommandCentre.card.waitFor({state:'visible'}),unresolvedCommandCentre.card.waitFor({state:'visible'})]);
  const resolved=(await snapshot(resolvedCommandCentre.page)).dashboard.businessMemory;
  const unresolved=(await snapshot(unresolvedCommandCentre.page)).dashboard.businessMemory;
  assert.equal(resolved.marketing.observedPaid,1);assert.equal(unresolved.marketing.observedPaid,0);
  assert.equal(resolved.reconciliation.items.find(p=>p.id===currentPrimary.id).status,'resolved');
  assert.equal(unresolved.reconciliation.items.find(p=>p.id===reviewedSecond.id).status,'reviewed');
  assert.equal(await assertStagingInformation(resolvedCommandCentre,currentPrimary.id,true),primaryQualificationText,'recorded qualification display survives child-process restart');
  assert.equal(await assertStagingInformation(unresolvedCommandCentre,reviewedSecond.id,false),secondQualificationText,'other workspace remains unverified after restart');
  assert.match(await resolvedCommandCentre.card.textContent(),/Synthetic reconciliation applied; live authority remains unverified/);
  assert.match(await resolvedCommandCentre.card.textContent(),/Protected-staging metadata qualified/);
  assert.match(await resolvedCommandCentre.card.textContent(),/read-only evidence; not production authority/);
  assert.match(await resolvedCommandCentre.card.textContent(),/Production binding remains unverified/);
  assert.doesNotMatch(await unresolvedCommandCentre.card.textContent(),/Synthetic reconciliation applied/);
  assert.ok(await resolvedCommandCentre.card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1));
  assert.ok(await unresolvedCommandCentre.card.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1));
  if(evidenceDir){
   await fs.mkdir(evidenceDir,{recursive:true});
   await resolvedCommandCentre.card.screenshot({path:path.join(evidenceDir,'business-memory-resolution-packsmart-390.png')});
   await unresolvedCommandCentre.card.screenshot({path:path.join(evidenceDir,'business-memory-resolution-second-workspace-390.png')});
  }
 }finally{await Promise.all([resolvedCommandCentre.ctx.close(),unresolvedCommandCentre.ctx.close()]);}
 // Demotion is checked using retained identity, not a forged cookie role.
 const staffState=await store.get(sessions[1].workspaceId);staffState.users[0].role='staff';await store.save(sessions[1].workspaceId,staffState);
 const staff=await open(1);
 try{assert.equal(await staff.card.isVisible(),false);const denied=await post(staff.page,'acknowledge',requestAction(a));assert.equal(denied.status,403);}finally{await staff.ctx.close();}
 assert.deepEqual(provider,[]);assert.deepEqual(external,[]);assert.deepEqual(writes,[]);assert.deepEqual(pageErrors,[]);
 assert.ok(memoryPosts.some(p=>p.index===0&&p.path.endsWith('/correct-rule'))&&memoryPosts.some(p=>p.index===1&&p.path.endsWith('/correct-rule')));
 assert.ok(memoryPosts.some(p=>p.index===0&&p.path.endsWith('/acknowledge'))&&memoryPosts.some(p=>p.index===1&&p.path.endsWith('/acknowledge')));
 for(const endpoint of ['/propose-reconciliation','/review-reconciliation'])for(const index of [0,1])assert.ok(memoryPosts.some(p=>p.index===index&&p.path.endsWith(endpoint)));
 console.log('Synthetic staging metadata matched checkout commit '+releaseCommit+' before and after restart; mismatched release rejected with both workspaces unchanged.');
 console.log('Private staging verified the reviewed payment on commit '+releaseCommit+' for its signed staging owner. Missing credentials, plain claims, the web login and the other workspace were rejected. Snapshot, evidence files and both journals remained byte-identical during inspection.');
 console.log('PASS: signed-in Command Centre, two synthetic workspaces; normalized synthetic capture/test/refund receipt ingestion and attribution rules; retained-order capture, refund review, duplicate observations, customer-data exclusion and restart acknowledgement; corrected/stale/conflicting rules; duplicate events; actual process restarts; prompt dedupe; owner-visible conflicting-current-booking check with proof and a fresh prompt after prior acknowledgement, exact duplicate quiet after review/restart, replacement evidence reprompt, old-booking scan rejection and current-label-only completion with separate actual scan/read timestamps; signed-in owner corrections and acknowledgements with actor audit; stale-tab/foreign-version/CSRF rejection; duplicate review race; corrected rules and acknowledgements survive restart; exact-version reconciliation proposal/review in both workspaces, duplicate review suppression, stale/foreign rejection and review persistence; injected distinct read-only staging adapter/service composition, informational qualification without execution controls or verifier/provider-object leakage, independently dual-attested synthetic protected-staging metadata, exact synthetic resolution receipt plus separately captured fresh payment source in the first workspace only, restart recovery and unresolved second-workspace isolation; owner isolation and separate approval boundary. 0 provider calls, 0 external browser requests, 0 non-memory browser mutations. Only the four bounded local memory endpoints were allowed.');
}finally{
 if(browser)await browser.close();if(child)await stop();await fs.rm(dir,{recursive:true,force:true});
}
