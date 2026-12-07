import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory,projectBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';

const now=Date.UTC(2026,11,7,16);
async function setup(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'memory-owner-controls-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(directory,'state.json')};
 const store=createStore(env),options={env,store,schedulerEnabled:false,agentOpsEnabled:false};
 const memory=createLocalBusinessMemory(options),sessions={};
 for(const workspaceId of ['sample-packsmart','sample-second']){
  const state=seedWorkspaceState({}, {workspaceId,email:workspaceId+'@example.test',passwordHash:'synthetic-only'});
  await store.save(workspaceId,state);
  const session={workspaceId,userId:state.users[0].id,sessionVersion:1};
  sessions[workspaceId]=session;
  await memory.append(session,memoryFixtures(workspaceId,now).rule,now);
 }
 return {env,store,options,memory,sessions,session:sessions['sample-packsmart']};
}
const readRule=async(memory,session,at=now)=>(await memory.read(session,at)).ownerControls.rules[0];
const correction=(rule,extra={})=>({ruleId:rule.id,version:rule.version,value:{...rule.value,owner:'Revised-owner',dueAt:now+3600000,...extra}});
const ackInput=action=>({actionId:action.actionId,version:action.version,urgency:action.urgency});

test('owner correction appends audited history and invalidates the previous review without completing work',async t=>{
 const {memory,session,store}=await setup(t),before=await memory.read(session,now),rule=before.ownerControls.rules[0];
 assert.equal(before.ownerControls.schema,'business-memory-owner-controls/v1');
 const original=structuredClone((await store.get(session.workspaceId)).businessMemory.entries[0]);
 assert.equal(await memory.acknowledge(session,ackInput(before.actions[0]),now),true);
 assert.equal(await memory.correctRule(session,correction(rule),now+1),true);
 const after=await memory.read(session,now+1),rows=(await store.get(session.workspaceId)).businessMemory.entries;
 assert.deepEqual(rows[0],original,'the superseded record remains byte-for-byte unchanged');
 const current=rows.find(row=>row.supersedes===rule.id);
 assert.deepEqual(current.audit,{actorUserId:session.userId,actorRole:'owner',sessionVersion:1,operation:'correct_rule',targetId:rule.id,targetVersion:rule.version});
 assert.equal(current.sourceRef,'local-owner-correction');
 assert.equal(after.history.find(row=>row.id===rule.id).status,'corrected');
 assert.equal(after.history.find(row=>row.id===current.id).status,'current');
 assert.deepEqual(after.history.find(row=>row.id===current.id).audit,current.audit);
 assert.equal(after.actions.length,1);assert.equal(after.completed.length,0);
 assert.equal(after.actions[0].owner,'Revised-owner');assert.equal(after.actions[0].promptDue,true);
 assert.equal(after.actions[0].executionAllowed,false);assert.match(after.actions[0].approval,/separate approval/);
 assert.notEqual(after.actions[0].version,before.actions[0].version);
 assert.equal(await memory.acknowledge(session,ackInput(before.actions[0]),now+2),false);
});

test('unchanged values and replayed corrections do not duplicate history',async t=>{
 const {memory,session,store}=await setup(t),rule=await readRule(memory,session);
 assert.equal(await memory.correctRule(session,{ruleId:rule.id,version:rule.version,value:rule.value},now),false);
 const request=correction(rule);
 await memory.correctRule(session,request,now);
 await assert.rejects(memory.correctRule(session,request,now+1),/MEMORY_CORRECTION_CONFLICT/);
 assert.equal((await store.get(session.workspaceId)).businessMemory.entries.length,2);
});

test('identical rule IDs in different workspaces cannot reuse an evidence version or alter the other journal',async t=>{
 const {memory,session,sessions,store}=await setup(t),second=sessions['sample-second'];
 const firstRule=await readRule(memory,session),secondRule=await readRule(memory,second);
 assert.equal(firstRule.id,secondRule.id);assert.notEqual(firstRule.version,secondRule.version);
 const snapshot=JSON.stringify(await store.readAll());
 await assert.rejects(memory.correctRule(second,correction(firstRule),now),/MEMORY_CORRECTION_CONFLICT/);
 const firstAction=(await memory.read(session,now)).actions[0];
 assert.equal(await memory.acknowledge(second,ackInput(firstAction),now),false);
 assert.equal(JSON.stringify(await store.readAll()),snapshot);
 await memory.correctRule(session,correction(firstRule),now);
 assert.equal((await readRule(memory,second)).value.owner,secondRule.value.owner);
});

test('strict correction inputs cannot supply tenant, actor, arbitrary source, certainty or external approval',async t=>{
 const {memory,session,store}=await setup(t),rule=await readRule(memory,session),valid=correction(rule);
 const requests=[null,[],{...valid,workspaceId:'sample-second'},{...valid,actorUserId:'forged-owner'},
  {...valid,audit:{actorUserId:'forged-owner'}},{...valid,sourceRef:'forged-evidence'},
  {...valid,certainty:'verified'},{...valid,supersedes:'other-rule'},
  {...valid,value:{...valid.value,approved:true}},{...valid,value:{...valid.value,customerEmail:'customer@example.test'}},
  {...valid,value:{...valid.value,code:'send_customer_message'}},{...valid,value:{...valid.value,owner:'a'.repeat(121)}},
  {...valid,value:{...valid.value,dueAt:'tomorrow'}},{...valid,value:{...valid.value,dueAt:-1}},
  {...valid,value:{...valid.value,dueAt:9e15}}];
 for(const request of requests)await assert.rejects(memory.correctRule(session,request,now),/MEMORY_(RECORD|VALUE)_INVALID/);
 assert.equal((await store.get(session.workspaceId)).businessMemory.entries.length,1);
 const f=memoryFixtures(session.workspaceId,now);
 await assert.rejects(memory.append(session,{...f.rule,id:'forged-audit',audit:{actorUserId:'other'}},now),/MEMORY_(RECORD|AUDIT)_INVALID/);
});

test('fresh owner, active-account, password-change and session-version checks protect both operations',async t=>{
 for(const patch of [{role:'staff'},{active:false},{passwordChangeRequired:true},{sessionVersion:2}]){
  const {memory,session,store}=await setup(t),rule=await readRule(memory,session),action=(await memory.read(session,now)).actions[0];
  const state=await store.get(session.workspaceId);Object.assign(state.users[0],patch);await store.save(session.workspaceId,state);
  await assert.rejects(memory.correctRule(session,correction(rule),now),/MEMORY_OWNER_REQUIRED/);
  await assert.rejects(memory.acknowledge(session,ackInput(action),now),/MEMORY_OWNER_REQUIRED/);
  assert.equal((await store.get(session.workspaceId)).businessMemory.entries.length,1);
 }
});

test('expired, uncertain and competing owner rules are withheld and cannot be corrected through a stale form',async t=>{
 for(const variant of ['expired','uncertain','conflict']){
  const {memory,session,store}=await setup(t),rule=await readRule(memory,session),f=memoryFixtures(session.workspaceId,now);
  const changed={...f.rule,id:'later-evidence',sourceRef:'later-proof',observedAt:now-1,receivedAt:now-1,supersedes:f.rule.id};
  if(variant==='expired')changed.expiresAt=now;
  if(variant==='uncertain')changed.certainty='uncertain';
  if(variant==='conflict')changed.supersedes=null;
  await memory.append(session,changed,now);
  const p=await memory.read(session,now),count=(await store.get(session.workspaceId)).businessMemory.entries.length;
  assert.equal(p.ownerControls.rules.length,0);
  assert.equal(p.actions[0].status,'blocked');assert.equal(p.completed.length,0);
  await assert.rejects(memory.correctRule(session,correction(rule),now+1),/MEMORY_CORRECTION_CONFLICT/);
  assert.equal((await store.get(session.workspaceId)).businessMemory.entries.length,count);
 }
});

test('concurrent corrections of one version produce one successor, never competing current rules',async t=>{
 const {memory,session,store}=await setup(t),rule=await readRule(memory,session);
 const results=await Promise.allSettled([
  memory.correctRule(session,correction(rule,{owner:'First-owner'}),now),
  memory.correctRule(session,correction(rule,{owner:'Second-owner'}),now)
 ]);
 assert.equal(results.filter(result=>result.status==='fulfilled'&&result.value===true).length,1);
 assert.equal(results.filter(result=>result.status==='rejected'&&result.reason.code==='MEMORY_CORRECTION_CONFLICT').length,1);
 assert.equal((await store.get(session.workspaceId)).businessMemory.entries.length,2);
 assert.equal((await memory.read(session,now)).ownerControls.rules.length,1);
});

test('optimistic-conflict retry rereads revocation before committing either correction or acknowledgement',async t=>{
 for(const operation of ['correct','acknowledge']){
  const {memory,session,store}=await setup(t),rule=await readRule(memory,session),action=(await memory.read(session,now)).actions[0];
  const save=store.save.bind(store);let raced=false;
  store.save=async(workspaceId,state,...args)=>{
   if(!raced){raced=true;const latest=await store.get(workspaceId);latest.users[0].active=false;await save(workspaceId,latest);}
   return save(workspaceId,state,...args);
  };
  await assert.rejects(operation==='correct'?memory.correctRule(session,correction(rule),now):memory.acknowledge(session,ackInput(action),now),/MEMORY_OWNER_REQUIRED/);
  const after=await store.get(session.workspaceId);
  assert.equal(raced,true);assert.equal(after.users[0].active,false);assert.equal(after.businessMemory.entries.length,1);
 }
});

test('acknowledgement audit is derived from the session and duplicate requests remain one review',async t=>{
 const {memory,session,store}=await setup(t),before=await memory.read(session,now),action=before.actions[0];
 // Legacy trusted callers pass a full display action. Extra fields must never become authority or stored content.
 const request={...action,audit:{actorUserId:'forged'},actorUserId:'forged',workspaceId:'sample-second',approved:true};
 const result=await Promise.all([memory.acknowledge(session,request,now),memory.acknowledge(session,request,now)]);
 assert.deepEqual(result.sort(),[false,true]);
 const state=await store.get(session.workspaceId),reviews=state.businessMemory.entries.filter(row=>row.kind==='prompt');
 assert.equal(reviews.length,1);
 assert.deepEqual(reviews[0].audit,{actorUserId:session.userId,actorRole:'owner',sessionVersion:1,operation:'acknowledge',targetId:action.actionId,targetVersion:action.version});
 assert.equal(JSON.stringify(reviews).includes('forged'),false);assert.equal(JSON.stringify(reviews).includes('approved'),false);
 const after=await memory.read(session,now);
 assert.equal(after.actions.length,before.actions.length);assert.equal(after.completed.length,0);
 assert.equal(after.actions[0].promptDue,false);assert.equal(after.actions[0].executionAllowed,false);
});

test('new store instance retains audited correction and acknowledgement without reopening unchanged reviews',async t=>{
 const {memory,session,options,env}=await setup(t),rule=await readRule(memory,session);
 await memory.correctRule(session,correction(rule),now);
 const action=(await memory.read(session,now)).actions[0];
 await memory.acknowledge(session,ackInput(action),now);
 const freshStore=createStore(env),restarted=createLocalBusinessMemory({...options,store:freshStore}),after=await restarted.read(session,now+1);
 assert.equal(after.history.length,2);assert.equal(after.history[0].status,'corrected');
 assert.equal(after.ownerControls.rules[0].value.owner,'Revised-owner');
 assert.equal(after.actions[0].promptDue,false);assert.equal(after.completed.length,0);
 const rows=(await freshStore.get(session.workspaceId)).businessMemory.entries;
 assert.equal(rows.filter(row=>row.audit?.actorUserId===session.userId).length,2);
 await assert.rejects(restarted.correctRule(session,correction(rule),now+2),/MEMORY_CORRECTION_CONFLICT/);
});

test('future observation time cannot be invented by a same-timestamp correction',async t=>{
 const {memory,session,store}=await setup(t),rule=await readRule(memory,session);
 const observedAt=(await store.get(session.workspaceId)).businessMemory.entries[0].observedAt;
 await assert.rejects(memory.correctRule(session,correction(rule),observedAt),/MEMORY_(CORRECTION|RECORD)_INVALID/);
 assert.equal((await store.get(session.workspaceId)).businessMemory.entries.length,1);
});

test('corrupt persisted owner audit fails closed instead of displaying a fabricated review',async t=>{
 const {memory,session,store}=await setup(t),rule=await readRule(memory,session);
 await memory.correctRule(session,correction(rule),now);
 const state=await store.get(session.workspaceId),latest=state.businessMemory.entries.at(-1);
 latest.audit={...latest.audit,actorRole:'staff'};
 assert.throws(()=>projectBusinessMemory(state,now),/MEMORY_/);
});
