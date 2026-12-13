import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createSessionToken} from '../lib/security.mjs';
import {memoryFixtures,retainedOrder} from './business-memory-fixtures.mjs';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'runvara-improvements-'));
const file=path.join(dir,'state.json'), secret=randomBytes(32).toString('hex');
const store=createStore({NODE_ENV:'test',SAAS_STATE_FILE:file});
const tenants=['fixture-packsmart','fixture-second'], tokens=[], violations=[];
let child,browser,base,commandId=0;
async function dispatch(index,status,type='dispatch'){
  const requestId='fixture-'+(++commandId);
  const result=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.off('message',receive);reject(Error('Fixture write timeout'));},15000);
    const receive=message=>{if(message?.type==='fixture-result'&&message.requestId===requestId){clearTimeout(timer);child.off('message',receive);resolve(message);}};
    child.on('message',receive);child.send({type,requestId,workspaceId:tenants[index],...(status?{status}:{})});
  });
  assert.equal(result.error,undefined);assert.equal(result.workspaceId,tenants[index]);
  assert.equal(result.findingSchema,'dispatch-improvement-findings/v1');assert.equal(result.findingWorkspaceId,tenants[index]);
  assert.ok(Number.isInteger(result.historyLength));return result;
}
function findings(state,workspaceId){
  const envelope=state.improvementFindings;
  assert.equal(envelope.schema,'dispatch-improvement-findings/v1');assert.equal(envelope.workspaceId,workspaceId);
  assert.ok(Array.isArray(envelope.items));return envelope.items;
}
async function start(){
  child=fork(new URL('./improvement-server-fixture.mjs',import.meta.url),[file,secret],{stdio:['ignore','ignore','inherit','ipc']});
  child.on('message',m=>{if(m.providerCall)violations.push('provider');});
  const [message]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>{throw Error('Startup failed');})]);
  base='http://127.0.0.1:'+message.port;
}
async function stop(){const exited=once(child,'exit');child.send('stop');await exited;child=null;}
async function open(index,{ demoted = false } = {}){
  const ctx=await browser.newContext();
  await ctx.addCookies([{name:'packsmart_session',value:tokens[index],url:base,httpOnly:true,sameSite:'Strict'}]);
  const page=await ctx.newPage();page.on('pageerror',error=>violations.push('page-error '+error.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==base||(req.method()!=='GET'&&!(req.method()==='POST'&&['/api/improvements/review','/api/improvements/approve','/api/improvements/dismiss'].includes(url.pathname)))){
      violations.push(req.method()+' '+url.pathname);return route.abort();
    }
    // Simulate a changed role while an old owner projection is still present.
    if (demoted && ['/api/auth/session','/api/bootstrap'].includes(url.pathname)) {
      const response = await route.fetch(), data = await response.json();
      data.user.role = 'viewer';
      return route.fulfill({response, json:data});
    }
    if(index===1&&['/api/bootstrap','/api/improvements'].includes(url.pathname))return route.continue({headers:{...req.headers(),'x-workspace-id':tenants[0]}});
    return route.continue();
  });
  await page.goto(base,{waitUntil:'networkidle'});
  return page;
}
const list=page=>page.evaluate(async()=>{const res=await fetch('/api/improvements');if(!res.ok)throw Error('Queue '+res.status);return res.json();});
try{
  for(const id of tenants){
    const s=seedWorkspaceState({},{workspaceId:id,email:id+'@example.test',passwordHash:'fixture-only'});
    s.workRecords=[];
    const f=memoryFixtures(id,Date.now());
    s.businessMemory={schema:'runvara-business-memory/v1',entries:[f.rule,f.promise,f.label,f.paid,f.test]};
    s.orders=[retainedOrder('paid-order')];
    await store.save(id,s);
    tokens.push(createSessionToken({workspaceId:id,userId:s.users[0].id,email:s.users[0].email,role:'owner',sessionVersion:1},secret));
  }
  const seeded=await store.readAll();
  for(const id of tenants){assert.deepEqual(seeded[id].workRecords,[]);assert.deepEqual(findings(seeded[id],id),[]);}
  await start();
  assert.equal((await dispatch(0,'COMPLETED')).findingCount,0);
  assert.equal((await dispatch(0,'IN PROGRESS')).findingCount,0);
  assert.equal((await dispatch(0,null,'replay-last-event')).findingCount,0);
  assert.equal((await dispatch(0,'COMPLETED')).findingCount,0);
  assert.equal((await dispatch(0,'IN PROGRESS')).findingCount,1);
  assert.equal((await dispatch(1,'FAILED')).findingCount,0);
  assert.equal((await dispatch(1,'IN PROGRESS')).findingCount,0);
  // These committed findings predate every browser visit and queue read. The
  // parent only seeded empty records; all dispatch events use the child's store.
  const committed=await store.readAll();
  assert.equal(findings(committed[tenants[0]],tenants[0]).length,1);
  assert.deepEqual(findings(committed[tenants[1]],tenants[1]),[]);
  const firstFindings=structuredClone(committed[tenants[0]].improvementFindings);
  assert.equal((await dispatch(0,null,'replay-last-event')).findingCount,1);
  assert.deepEqual((await store.get(tenants[0])).improvementFindings,firstFindings,'duplicate committed event cannot create a second finding');
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,headless:true,args:['--no-sandbox']});
  const primary=await open(0), other=await open(1);
  const viewer=await open(0, {demoted:true});
  await viewer.locator('#app-shell').waitFor({state:'visible'});
  for (const id of ['pulse-owner-reasoning','pulse-business-memory','improvement-queue']) {
    const section = viewer.locator('#'+id);
    assert.equal(await section.isHidden(),true,'a viewer cannot see the previous owner’s '+id);
    assert.equal(await section.textContent(),'');
  }
  await viewer.context().close();
  // Existing dashboard bootstrap materializes the daily brief on first visit.
  // Snapshot both signed-in workspaces immediately before any improvement interaction.
  const before=await store.readAll();
  const memory=page=>page.evaluate(async()=>(await (await fetch('/api/bootstrap')).json()).dashboard.businessMemory);
  const initialMemory=await memory(primary);
  assert.equal(initialMemory.marketing.observedPaid,1);
  assert.equal(initialMemory.completed.length,0);
  await primary.locator('#pulse-business-memory').waitFor({state:'visible'});
  const review = primary.locator('#pulse-owner-reasoning');
  async function checkReviewCleared(page) {
    const panel=page.locator('#pulse-owner-reasoning');
    assert.equal(await panel.isHidden(),true,'a decision invalidates the old review');
    assert.equal(await panel.textContent(),'');
  }
  assert.equal(await review.isVisible(), true, 'the signed-in rehearsal owner sees a Business review');
  const brief = await primary.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).dashboard.reasoningBrief);
  assert.equal(brief.executionAllowed, false);
  assert.ok(brief.checks.length > 0);
  assert.equal(await review.locator('li').count(), brief.checks.length);
  const text = await review.textContent();
  assert.match(text, /Local rehearsal.*Business review.*Synthetic business memory.*No actions/);
  assert.doesNotMatch(text, /private-customer|@example\.test|same-dispatch-job/);
  for (const check of brief.checks) {
    for (const field of ['title','observation','reason','nextStep','route']) assert.ok(text.includes(check[field]), field);
  }
  assert.equal(await review.locator('button, input, a, form, select, textarea').count(),0);
  for (const width of [390,1440]) {
    await primary.setViewportSize({width,height:900});
    assert.ok(await review.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.left >= -1 && rect.right <= innerWidth+1 && node.scrollWidth <= node.clientWidth+1;
    }), 'Business review fits at '+width+' px');
  }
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
  await checkReviewCleared(primary);
  assert.deepEqual(await memory(primary),initialMemory);
  await primary.reload({waitUntil:'networkidle'});
  assert.equal(await review.isVisible(),true,'a fresh page can show the updated review');
  await primary.locator('[data-improvement-action="open"]').click();
  await primary.locator('[data-improvement-action="approve"]').click();
  await primary.locator('[data-improvement-action="copy"]').waitFor({state:'visible'});
  await checkReviewCleared(primary);
  await stop();await start();
  const recovered=await open(0),recoveredOther=await open(1);
  assert.equal((await list(recoveredOther)).items.length,0,'retry-only tenant stays isolated after restart');
  const persistedAfterRestart=await store.readAll();
  assert.equal(findings(persistedAfterRestart[tenants[0]],tenants[0]).length,1);
  assert.deepEqual(findings(persistedAfterRestart[tenants[1]],tenants[1]),[]);
  assert.equal((await list(recovered)).items[0].status,'approved');
  assert.match(await recovered.locator('#pulse-owner-reasoning').textContent(),/Approved for manual handoff: 1/);
  assert.deepEqual(await memory(recovered),initialMemory);
  const after=await store.readAll();
  function businessState({_revision,improvementReviewAudit,...state}){return state;}
  for(const id of tenants)assert.deepEqual(businessState(after[id]),businessState(before[id]),id);
  assert.deepEqual(violations,[]);
  const unchangedOther=await store.get(tenants[1]);
  assert.equal((await dispatch(0,'COMPLETED')).findingCount,1);
  assert.equal((await dispatch(0,'IN PROGRESS')).findingCount,1);
  const changedBeforeRead=await store.get(tenants[0]);
  assert.notDeepEqual(changedBeforeRead.improvementFindings,firstFindings,'new event and revised finding commit before queue read');
  const invalidated=changedBeforeRead.improvementReviewAudit.events.findLast(event=>event.action==='invalidated');
  assert.ok(invalidated,'stale approval invalidation must already be committed before queue read');
  assert.equal(invalidated.id,queue.items[0].id);assert.equal(invalidated.version,queue.items[0].version);
  assert.equal(invalidated.workspaceId,tenants[0]);assert.equal(invalidated.actorUserId,'system');
  assert.deepEqual(await store.get(tenants[1]),unchangedOther,'primary event cannot alter the other workspace');
  const revised=(await list(recovered)).items[0];
  assert.notEqual(revised.version,queue.items[0].version);
  assert.notEqual(revised.status,'approved');
  assert.ok([404,409].includes(await decide(recovered,'approve',queue.items[0])));
  await recovered.reload({waitUntil:'networkidle'});
  const refreshed = recovered.locator('#pulse-owner-reasoning');
  assert.match(await refreshed.textContent(),/Approved for manual handoff: 0/);
  await recovered.locator('[data-improvement-action="open"]').click();
  const dismissal = recovered.waitForResponse(r=>r.url()===base+'/api/improvements/dismiss');
  await recovered.locator('[data-improvement-action="dismiss"]').click();
  assert.equal((await dismissal).status(),200);
  await checkReviewCleared(recovered);
  await recovered.reload({waitUntil:'networkidle'});
  assert.match(await refreshed.textContent(),/Dismissed: 1/);

  // Verify one explicit owner correction in this local fixture. Observe the
  // panel while that same-origin request is paused, before its normal refresh.
  const form = recovered.locator('[data-memory-rule-id="shipping-rule"]');
  await recovered.getByText('Correct an owner rule',{exact:true}).click();
  await form.locator('[name=owner]').fill('New-owner');
  const correctionPath=base+'/api/business-memory/correct-rule';
  let clearedDuringCorrection=false;
  await recovered.route(correctionPath,async route=>{
    const req=route.request();
    if(req.method()!=='POST'||req.postDataJSON()?.value?.owner!=='New-owner') {
      violations.push('unexpected owner correction');
      return route.abort();
    }
    clearedDuringCorrection=await refreshed.isHidden() && await refreshed.textContent()==='';
    return route.continue();
  },{times:1});
  const correction = recovered.waitForResponse(r=>r.url()===correctionPath);
  const dashboard = recovered.waitForResponse(r=>r.url()===base+'/api/bootstrap');
  await form.locator('[data-memory-correct-rule]').click();
  assert.equal((await correction).status(),200);
  assert.equal(clearedDuringCorrection,true);
  assert.equal((await dashboard).status(),200);
  await refreshed.waitFor({state:'visible'});
  assert.match(await refreshed.textContent(),/Dismissed: 1/);
  assert.equal(await recovered.locator('[data-memory-rule-id] [name=owner]').inputValue(),'New-owner');
  assert.deepEqual(await store.get(tenants[1]),unchangedOther);
  await recovered.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  for (const id of ['pulse-owner-reasoning','pulse-business-memory','improvement-queue']) {
    const section = recovered.locator('#'+id);
    assert.equal(await section.isHidden(), true, id);
    assert.equal(await section.textContent(), '', id);
  }
  assert.deepEqual(violations,[]);
  console.log('PASS: existing dispatch writer commits inside the running local server before any queue read; versioned workspace-bound findings; exact duplicate event remains one grouped brief; owner review survives child-process restart; retry-only second workspace and forged workspace header stay isolated; new committed event invalidates stale approval before queue read; improvement decisions preserve business-memory/order records. Owner review invalidated after each decision and restored by verified refresh following correction. Test-only IPC, no product route added. 0 provider calls, 0 external requests, 0 unapproved browser mutations.');
}finally{
  await browser?.close();if(child)await stop();await fs.rm(dir,{recursive:true,force:true});
}
