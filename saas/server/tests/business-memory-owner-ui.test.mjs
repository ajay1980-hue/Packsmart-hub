import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import ui from '../../dispatch-memory-ui.js';

const now=Date.UTC(2026,11,7,13,12,4,123);
const action={actionId:'action-one',version:'version-one',urgency:'review',subject:'shipping-review',status:'proposed',reason:'Review the current rule',owner:'Operations-owner',dueAt:now,sources:['owner-rule-proof'],observedAt:now,promptDue:true,approval:'Review only; separate approval required for external action'};
const rule={id:'rule-one',version:'rule-version',subject:'shipping-review',value:{code:'review_shipping',owner:'Operations-owner',dueAt:now}};
const feed=()=>({schema:'business-memory-display/v1',mode:'local_synthetic',coverage:'recorded_evidence_only',actions:[structuredClone(action)],completed:[],history:[],ownerControls:{schema:'business-memory-owner-controls/v1',rules:[structuredClone(rule)]}});
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,{data=feed(),handlers={isCurrent:()=>true,acknowledge:async()=>({changed:true}),correctRule:async()=>({changed:true})}}={}){
  const dom=new JSDOM('<main id="memory"></main>');t.after(()=>dom.window.close());
  const document=dom.window.document,target=document.getElementById('memory');
  ui.renderMemory(target,data,document,handlers);
  return {dom,document,target,data,handlers,submit:()=>target.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}))};
}

test('owner controls need both local projection and explicit authorized handlers',t=>{
  for(const [data,handlers] of [[feed(),null],[{...feed(),mode:'production'},{}],[{...feed(),ownerControls:null},{}]]){
    const {target}=setup(t,{data,handlers});assert.equal(target.querySelectorAll('button,input,select').length,0);
  }
});
test('acknowledgement sends only the displayed exact action version and never marks completion',async t=>{
  const calls=[],handlers={isCurrent:()=>true,acknowledge:async value=>{calls.push(value);return {changed:true};},correctRule:async()=>({changed:true})};
  const {target}=setup(t,{handlers});target.querySelector('[data-memory-acknowledge]').click();await settle();
  assert.deepEqual(calls,[{actionId:action.actionId,version:action.version,urgency:action.urgency}]);
  assert.match(target.querySelector('[data-memory-control-status]').textContent,/action remains open.*separate approval/i);
  assert.doesNotMatch(target.textContent,/Completed on verified evidence/);
});
test('pending owner request disables all controls and ignores duplicate submissions',async t=>{
  let resolve,count=0;const pending=new Promise(r=>{resolve=r;});
  const {target,submit}=setup(t,{handlers:{isCurrent:()=>true,acknowledge:async()=>{count++;return pending;},correctRule:async()=>{count++;return {changed:true};}}});
  const button=target.querySelector('[data-memory-acknowledge]');button.click();button.click();submit();
  assert.equal(count,1);assert.ok([...target.querySelectorAll('button,input,select')].every(x=>x.disabled));
  resolve({changed:true});await settle();assert.ok([...target.querySelectorAll('button,input,select')].every(x=>!x.disabled));
});
test('stale workspace and detached earlier renders cannot submit',async t=>{
  let current=false,count=0;const handlers={isCurrent:()=>current,acknowledge:async()=>{count++;},correctRule:async()=>{count++;}};
  const {target,document,data}=setup(t,{handlers});const oldButton=target.querySelector('[data-memory-acknowledge]');
  oldButton.click();assert.equal(count,0);assert.match(target.textContent,/view has changed/);
  current=true;ui.renderMemory(target,data,document,handlers);oldButton.click();await settle();assert.equal(count,0);
});
test('rule correction preserves exact unedited millisecond date and displayed version',async t=>{
  const calls=[];const {target,submit}=setup(t,{handlers:{isCurrent:()=>true,acknowledge:async()=>{},correctRule:async value=>{calls.push(value);return {changed:false};}}});
  submit();await settle();assert.deepEqual(calls,[{ruleId:rule.id,version:rule.version,value:rule.value}]);
  assert.match(target.querySelector('[data-memory-control-status]').textContent,/No new record/);
  assert.doesNotMatch(target.querySelector('[data-memory-control-status]').textContent,/Correction saved/);
});
test('correction binds changed UTC date, code and bounded owner while excluding arbitrary fields',async t=>{
  const calls=[];const {target,submit}=setup(t,{handlers:{isCurrent:()=>true,acknowledge:async()=>{},correctRule:async value=>{calls.push(value);return {changed:true};}}});
  target.querySelector('[name=dueAt]').value='2026-12-08T15:30:21.456';
  target.querySelector('[name=owner]').value='Aj-owner';target.querySelector('[name=code]').value='review_pricing';
  submit();await settle();assert.deepEqual(calls,[{ruleId:rule.id,version:rule.version,value:{code:'review_pricing',owner:'Aj-owner',dueAt:Date.UTC(2026,11,8,15,30,21,456)}}]);
  assert.match(target.textContent,/previous rule remains in history/);
});
test('missing required due date and invalid owner cannot submit correction',async t=>{
  let count=0;const {target,submit}=setup(t,{handlers:{isCurrent:()=>true,acknowledge:async()=>{},correctRule:async()=>{count++;}}});
  target.querySelector('[name=dueAt]').value='';submit();
  target.querySelector('[name=dueAt]').value='2026-12-08T15:30';target.querySelector('[name=owner]').value='invalid owner';submit();
  await settle();assert.equal(count,0);
});
test('stale correction and false acknowledgement show uncertainty rather than success',async t=>{
  const {target,submit}=setup(t,{handlers:{isCurrent:()=>true,acknowledge:async()=>({changed:false}),correctRule:async()=>{throw Object.assign(new Error('stale'),{code:'MEMORY_CORRECTION_CONFLICT'});}}});
  target.querySelector('[data-memory-acknowledge]').click();await settle();assert.match(target.querySelector('[role=status]').textContent,/No new record/);
  submit();await settle();assert.match(target.querySelector('[role=status]').textContent,/rule changed.*latest version/i);
});
test('history audit and evidence render as text and keep review separate from approval',t=>{
  const data=feed();data.history=[{subject:'<img src=x onerror=alert(1)>',kind:'rule',status:'corrected',summary:'old rule',source:'owner-rule',observedAt:now,audit:{actorUserId:'owner-one'}}];
  data.reviews=[{actionId:'action-one',observedAt:now,audit:{actorUserId:'owner-two'}}];
  const {target}=setup(t,{data});assert.equal(target.querySelectorAll('img,script').length,0);
  assert.match(target.textContent,/Recorded by owner-one/);assert.match(target.textContent,/Recorded by owner-two/);
  assert.match(target.textContent,/acknowledgements record review only/);
});

test('completion shows distinct carrier and receipt times; a legacy record only supplies its own timestamp',t=>{
  const data=feed(),result={subject:'sample-parcel',reason:'Matching current carrier scan verified.',source:'carrier:<sample>',observedAt:now};
  data.completed=[{...result,eventObservedAt:now-30000,sourceObservedAt:now-5000},result,
    {...result,eventObservedAt:now-1,sourceObservedAt:now}];
  data.actions=[{...action,actionId:'dispatch-check',subject:'sample-parcel',status:'blocked',code:'check_handover',
    reason:'Current booking evidence needs checking.',sources:['carrier-receipt-1']},{...action,status:'blocked'}];
  const {target}=setup(t,{data});
  const [receipt,legacy,closeTimes]=target.querySelectorAll('[data-memory-completed]');
  assert.equal(receipt.querySelector('[data-memory-scan-time]').dateTime,new Date(now-30000).toISOString());
  assert.equal(receipt.querySelector('[data-memory-receipt-time]').dateTime,new Date(now-5000).toISOString());
  assert.match(receipt.textContent,/carrier:<sample>/);
  assert.equal(receipt.querySelector('sample'),null);
  assert.equal(legacy.querySelectorAll('time').length,1);
  assert.equal(legacy.querySelector('[data-memory-record-time]').dateTime,new Date(now).toISOString());
  assert.match(legacy.textContent,/Matching scan time unavailable.*Receipt observation time unavailable/);
  assert.doesNotMatch(receipt.querySelector('time').textContent,/\.123/);
  assert.match(closeTimes.querySelector('[data-memory-scan-time]').textContent,/\.122/);
  assert.match(closeTimes.querySelector('[data-memory-receipt-time]').textContent,/\.123/);
  const proof=target.querySelector('[data-action-id="dispatch-check"] details');
  assert.ok(proof.open);
  assert.match(proof.textContent,/carrier-receipt-1/);
  assert.equal(target.querySelector('[data-action-id="action-one"] details').open,false);
});

const review = () => ({
  schema:'owner-reasoning/v1', mode:'review_only', executionAllowed:false, externalWrites:false, coverage:'available', asOf:now,
  headline:'Check the dispatch evidence',
  checks:[{title:'Dispatch <img src=x>', observation:'A label was recorded.', reason:'No scan was recorded.',
    nextStep:'Check the handover record.', priority:'blocked', route:'Operations · Compliance'}]
});

test('owner review shows its source, coverage, date and reasons as plain text with no action controls', t => {
  const {document,target} = setup(t);
  const data = review();
  data.coverage = 'partial';
  ui.renderReasoning(target, data, document);
  assert.equal(target.hidden,false);
  assert.equal(target.querySelector('h3').textContent,'Business review');
  assert.equal(target.querySelector('time').dateTime,new Date(now).toISOString());
  assert.match(target.textContent,/Local rehearsal.*Synthetic business memory.*No actions.*Some records are missing/);
  assert.match(target.textContent,/Blocked.*<img src=x>.*A label.*No scan.*Check the handover.*Operations · Compliance/);
  assert.equal(target.querySelector('button, input, a, form, img, script, textarea, select'),null);
  ui.renderReasoning(target,{...data,coverage:'unavailable'},document);
  assert.match(target.textContent,/Evidence unavailable/);
  assert.doesNotMatch(target.textContent,/handover|Check the dispatch evidence/);
});

test('owner review clears the previous snapshot on reset or an unknown or unsafe response', t => {
  const {document,target}=setup(t);
  for(const invalid of [null,undefined,{schema:'other'},{mode:'live'},{executionAllowed:true},
    {executionAllowed:undefined},{externalWrites:true},{coverage:'unknown'},{asOf:Infinity},{checks:[{...review().checks[0],priority:'constructor'}]}]) {
    ui.renderReasoning(target,review(),document);
    assert.equal(target.hidden,false);
    ui.renderReasoning(target,invalid ? {...review(),...invalid} : invalid,document);
    assert.equal(target.hidden,true);
    assert.equal(target.childElementCount,0);
  }
});
