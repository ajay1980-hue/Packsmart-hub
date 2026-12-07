import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory,projectBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';
const now=Date.UTC(2026,11,7,13);
async function setup(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'memory-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(dir,'state.json')};
 const store=createStore(env),options={env,store,schedulerEnabled:false,agentOpsEnabled:false};
 const sessions={};
 for(const w of ['sample-packsmart','sample-second']){
   const state=seedWorkspaceState({}, {workspaceId:w,email:w+'@example.test',passwordHash:'fixture-only'});
   await store.save(w,state);
   sessions[w]={workspaceId:w,userId:state.users[0].id,sessionVersion:1};
 }
 const memory=createLocalBusinessMemory(options),session=sessions['sample-packsmart'],f=memoryFixtures(session.workspaceId,now);
 return {env,store,options,memory,session,sessions,f};
}
test('single existing workspace store retains corrections, paid deduplication, stock uncertainty and dispatch evidence',async t=>{
 const {store,memory,session,f}=await setup(t);
 for(const r of f.initial)await memory.append(session,r,now);
 assert.equal(await memory.append(session,f.paid,now),false);
 let p=await memory.read(session,now);
 assert.deepEqual(p.marketing,{observedPaid:1,testOrdersExcluded:1,unknownAttribution:1,actionLinkedNotCausal:0,conflictingOrdersExcluded:0,descriptiveOnly:true});
 assert.equal(p.history.find(r=>r.id===f.threshold.id).status,'corrected');
 assert.equal(p.actions.some(a=>a.subject==='GM-TEST:warehouse'),false,'corrected threshold and held supplier stay quiet');
 assert.equal(p.actions.filter(a=>a.subject==='dispatch-one').length,1);
 assert.equal(p.completed.length,0,'paid label and old scan cannot close dispatch');
 assert.ok(p.actions.find(a=>a.subject==='VIRTUAL-TEST:warehouse'&&a.code==='check_available_stock'));
 assert.ok(p.actions.find(a=>a.subject==='STALE-TEST:warehouse'&&a.reason.includes('stale')));
 assert.ok(p.actions.every(a=>!a.executionAllowed&&a.approval.includes('separate approval')));
 const before=JSON.stringify(await store.readAll());await memory.read(session,now);
 assert.equal(JSON.stringify(await store.readAll()),before,'projection is read-only');
 await memory.append(session,f.scan,now);p=await memory.read(session,now);
 assert.equal(p.completed[0].subject,'dispatch-one');
 assert.equal(p.actions.some(a=>a.subject==='dispatch-one'),false);
});
test('restart and simultaneous delivery preserve one event and one prompt per evidence version and stage',async t=>{
 const {env,store,memory,session,f,options}=await setup(t);
 const r=await Promise.all([memory.append(session,f.promise,now),memory.append(session,f.promise,now)]);
 assert.equal(r.filter(Boolean).length,1);
 const a=(await memory.read(session,now)).actions[0];
 assert.deepEqual(await Promise.all([memory.acknowledge(session,a,now),memory.acknowledge(session,a,now)]).then(x=>x.sort()),[false,true]);
 const restarted=createLocalBusinessMemory({...options,store:createStore(env)});
 assert.equal((await restarted.read(session,now)).actions[0].promptDue,false);
 assert.equal((await restarted.read(session,now+7200000)).actions[0].promptDue,true,'new overdue stage can prompt once');
 await restarted.append(session,f.label,now);
 assert.equal(await memory.acknowledge(session,a,now),false,'stale prompt version refused');
 assert.equal((await store.get(session.workspaceId)).businessMemory.entries.filter(x=>x.kind==='prompt').length,1);
});
test('correction history is retained; expired, uncertain and competing heads do not resurrect old rule',async t=>{
 const {memory,session,f}=await setup(t);
 await memory.append(session,f.rule,now);
 const correction={...f.rule,id:'rule-correction',sourceRef:'rule-correction-proof',observedAt:now-500,receivedAt:now-500,supersedes:f.rule.id,expiresAt:now-100};
 await memory.append(session,correction,now);
 let p=await memory.read(session,now);assert.equal(p.actions.length,1);assert.match(p.actions[0].reason,/stale/);assert.equal(p.actions[0].code,'check_rule');
 await memory.append(session,{...correction,id:'competing',sourceRef:'competing-proof',expiresAt:null},now);
 p=await memory.read(session,now);assert.match(p.actions[0].reason,/conflict/);
 assert.equal(p.history.length,3);
 await assert.rejects(memory.append(session,{...f.rule,id:'bad',supersedes:'missing'},now),/CORRECTION_INVALID/);
});
test('foreign workspace, revoked owners, staff, hidden fields and changed replay identities are rejected',async t=>{
 const {memory,store,session,sessions,f}=await setup(t);
 await assert.rejects(memory.append(sessions['sample-second'],f.paid,now),/RECORD_INVALID/);
 await memory.append(session,f.paid,now);
 assert.equal((await memory.read(sessions['sample-second'],now)).marketing.observedPaid,0);
 await assert.rejects(memory.append(session,{...f.paid,value:{...f.paid.value,customerEmail:'secret'}},now),/RECORD_INVALID/);
 await assert.rejects(memory.append(session,{...f.paid,sourceRef:'changed'},now),/EVENT_CONFLICT/);
 await assert.rejects(memory.append(session,{...f.paid,id:'hidden',tenantId:'other'},now),/RECORD_INVALID/);
 const state=await store.get(session.workspaceId);state.users[0].sessionVersion=2;await store.save(session.workspaceId,state);
 await assert.rejects(memory.read(session,now),/OWNER_REQUIRED/);
 await assert.rejects(memory.append(session,{...f.paid,id:'later'},now),/OWNER_REQUIRED/);
 state.users[0].role='staff';await store.save(session.workspaceId,state);
 await assert.rejects(memory.read({...session,sessionVersion:2},now),/OWNER_REQUIRED/);
});
test('production, connected database and workers cannot enable the local engine',async t=>{
 const {options}=await setup(t);
 for(const patch of [{env:{...options.env,NODE_ENV:'production'}},{env:{...options.env,SUPABASE_URL:'https://example.invalid'}},{schedulerEnabled:true},{agentOpsEnabled:true},{store:{provider:'file'}}])
 assert.throws(()=>createLocalBusinessMemory({...options,...patch}),/LOCAL_ONLY/);
});
test('a later verified action link changes attribution without counting the sale twice',async t=>{
 const {memory,session,f}=await setup(t);
 await memory.append(session,f.paid,now);
 const duplicate={...f.paid,id:'another-read',subject:'duplicate-observation'};
 await memory.append(session,duplicate,now);
 await memory.append(session,{...f.click,sourceKind:'verified_order_action_receipt'},now);
 const p=await memory.read(session,now);
 assert.equal(p.marketing.observedPaid,1);assert.equal(p.marketing.actionLinkedNotCausal,1);
 assert.equal(p.marketing.descriptiveOnly,true);
});
test('persisted corrupt foreign records fail closed rather than leaking',async t=>{
 const {store,session,f}=await setup(t),s=await store.get(session.workspaceId);
 s.businessMemory={schema:'runvara-business-memory/v1',entries:[{...f.rule,workspaceId:'other'}]};
 assert.throws(()=>projectBusinessMemory(s,now),/RECORD_INVALID/);
});
test('uncertain correction blocks the old rule, malformed history fails closed and missing labels never become completed',async t=>{
 const {store,memory,session,f}=await setup(t);
 await memory.append(session,f.rule,now);
 await memory.append(session,{...f.rule,id:'uncertain-rule',sourceRef:'uncertain-source',certainty:'uncertain',supersedes:f.rule.id,observedAt:now-500,receivedAt:now-500},now);
 assert.match((await memory.read(session,now)).actions[0].reason,/uncertain/);
 const s=await store.get(session.workspaceId);s.businessMemory.entries.push({...f.paid,supersedes:'missing'});
 assert.throws(()=>projectBusinessMemory(s,now),/HISTORY_INVALID/);
 await memory.append(session,f.promise,now);
 const p=await memory.read(session,now);
 assert.equal(p.actions.find(a=>a.subject==='dispatch-one').code,'prepare_label');assert.equal(p.completed.length,0);
});
test('ambiguous label cannot recommend replacement postage; paid label or owner assertion is not carrier handover',async t=>{
 const {memory,session,f}=await setup(t);
 await memory.append(session,f.promise,now);await memory.append(session,f.label,now);
 await memory.append(session,{...f.labelNew,supersedes:null},now);
 const p=await memory.read(session,now);
 assert.equal(p.actions.length,1);assert.equal(p.actions[0].code,'check_label');assert.equal(p.actions[0].status,'blocked');
 await assert.rejects(memory.append(session,{...f.scan,sourceKind:'verified_owner_commitment'},now),/RECORD_INVALID/);
 await assert.rejects(memory.append(session,{...f.labelNew,id:'wrong-order',value:{...f.labelNew.value,orderRef:'another-order'}},now),/CORRECTION_INVALID/);
});
test('priority is deterministic and acknowledged review does not grant approval or complete a job',async t=>{
 const {memory,session,f}=await setup(t);
 for(const r of f.initial)await memory.append(session,r,now);
 const p=await memory.read(session,now);
 assert.equal(new Set(p.actions.map(a=>a.actionId)).size,p.actions.length);
 assert.deepEqual(p.actions.map(a=>a.priority),[...p.actions.map(a=>a.priority)].sort());
 for(const a of p.actions)await memory.acknowledge(session,a,now);
 const after=await memory.read(session,now);
 assert.equal(after.actions.length,p.actions.length);assert.equal(after.completed.length,0);
 assert.ok(after.actions.every(a=>!a.promptDue&&!a.executionAllowed));
 await assert.rejects(memory.append(session,{...f.rule,id:'approval',value:{...f.rule.value,approved:true}},now),/RECORD_INVALID/);
});
test('malformed typed values are rejected before storage or rendering',async t=>{
 const {memory,session,f}=await setup(t);
 for(const value of [{...f.rule.value,dueAt:'tomorrow'},{...f.rule.value,dueAt:9e15},{...f.rule.value,owner:42}])
   await assert.rejects(memory.append(session,{...f.rule,value},now),/VALUE_INVALID/);
 await assert.rejects(memory.append(session,{...f.rule,kind:'constructor'},now),/RECORD_INVALID/);
 assert.equal((await memory.read(session,now)).history.length,0);
});
test('duplicate observations cannot bypass an uncertain correction of the same paid order',async t=>{
 const {memory,session,f}=await setup(t);
 await memory.append(session,f.paid,now);
 await memory.append(session,{...f.paid,id:'duplicate-paid-read',subject:'another-payment-subject'},now);
 await memory.append(session,{...f.paid,id:'uncertain-paid',supersedes:f.paid.id,certainty:'uncertain',observedAt:now-1,receivedAt:now-1},now);
 const p=await memory.read(session,now);
 assert.equal(p.marketing.observedPaid,0);assert.match(p.actions.find(a=>a.code==='check_payment').reason,/uncertain/);
});
test('uncertain attribution correction keeps another observation of the same order non-causal and unknown',async t=>{
 const {memory,session,f}=await setup(t);
 await memory.append(session,f.paid,now);
 const link={...f.click,sourceKind:'verified_order_action_receipt'};
 await memory.append(session,link,now);
 await memory.append(session,{...link,id:'duplicate-link',subject:'another-link-subject'},now);
 await memory.append(session,{...link,id:'uncertain-link',supersedes:link.id,certainty:'uncertain',observedAt:now-1,receivedAt:now-1},now);
 const p=await memory.read(session,now);
 assert.equal(p.marketing.observedPaid,1);assert.equal(p.marketing.actionLinkedNotCausal,0);assert.equal(p.marketing.unknownAttribution,1);
 assert.ok(p.actions.some(a=>a.code==='check_attribution'));
});
