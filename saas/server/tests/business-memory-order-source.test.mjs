import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {inspectMemoryOrderSource} from '../lib/business-memory-order-source.mjs';
import {prepareShopifyOrderRead,stageShopifyOrderRead} from '../lib/shopify-order-source.mjs';
import {retainedOrder} from './business-memory-fixtures.mjs';

const now=Date.UTC(2026,11,7,14),w='synthetic-packsmart';
async function setup(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'memory-order-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(dir,'state.json')},store=createStore(env);
  const state=seedWorkspaceState({}, {workspaceId:w,email:'owner@example.test',passwordHash:'synthetic-only'});
  state.orders=[retainedOrder()];await store.save(w,state);
  const session={workspaceId:w,userId:state.users[0].id,sessionVersion:1};
  const options={env,store,schedulerEnabled:false,agentOpsEnabled:false};
  const memory=createLocalBusinessMemory(options);
  const edit=async fn=>{const state=await store.get(w);fn(state);await store.save(w,state);};
  return {store,env,options,memory,session,edit};
}
test('retained paid and fulfilled observations create review work, never sales, attribution or dispatch completion',async t=>{
  const {store,memory,session}=await setup(t);
  const orders=JSON.stringify((await store.get(w)).orders);
  assert.equal(await memory.captureRetainedOrders(session,now),2);
  const p=await memory.read(session,now);
  assert.equal(p.marketing.observedPaid,0);assert.equal(p.marketing.actionLinkedNotCausal,0);assert.equal(p.completed.length,0);
  assert.equal(p.actions.length,1);assert.match(p.actions[0].reason,/payment capture and test-order flag/);
  assert.match(p.actions[0].reason,/FULFILLED is not a matching carrier scan/);
  assert.equal(p.actions[0].owner,'Owner to assign');assert.equal(p.actions[0].dueAt,null);
  assert.equal(p.actions[0].executionAllowed,false);assert.equal(p.actions[0].status,'blocked');
  assert.equal(JSON.stringify((await store.get(w)).orders),orders);
});
test('concurrent repeated capture, identical duplicate orders and restart retain one observation and acknowledgement',async t=>{
  const {store,env,options,memory,session,edit}=await setup(t);
  await edit(s=>s.orders.push(structuredClone(s.orders[0])));
  const results=await Promise.all([memory.captureRetainedOrders(session,now),memory.captureRetainedOrders(session,now)]);
  assert.deepEqual(results.sort(),[2,false].sort());
  const a=(await memory.read(session,now)).actions[0];await memory.acknowledge(session,a,now);
  const restarted=createLocalBusinessMemory({...options,store:createStore(env)});
  assert.equal(await restarted.captureRetainedOrders(session,now+1000),false);
  assert.equal((await restarted.read(session,now+1000)).actions[0].promptDue,false);
  assert.equal((await store.get(w)).businessMemory.entries.filter(r=>r.kind==='order_observation').length,2);
});
test('refund, cancellation and amount changes preserve history and produce one new prompt per changed observation',async t=>{
  const {store,memory,session,edit}=await setup(t);
  await memory.captureRetainedOrders(session,now);
  const original=(await memory.read(session,now)).actions[0];await memory.acknowledge(session,original,now);
  await edit(s=>{s.orders[0].financialStatus='PARTIALLY_REFUNDED';s.orders[0].currentTotal='50';});
  assert.equal(await memory.captureRetainedOrders(session,now+1),1);
  let p=await memory.read(session,now+1),a=p.actions[0];
  assert.equal(a.actionId,original.actionId);assert.notEqual(a.version,original.version);assert.equal(a.promptDue,true);
  assert.match(a.reason,/matching refund and payment receipts/);assert.equal(p.marketing.observedPaid,0);
  assert.equal(p.history.filter(r=>r.status==='corrected').length,1);
  await edit(s=>{s.orders[0].currentTotal='25';});
  assert.equal(await memory.captureRetainedOrders(session,now+2),1);
  await edit(s=>{s.orders[0].cancelledAt='2026-12-07T13:00:00.000Z';});
  await memory.captureRetainedOrders(session,now+3);
  p=await memory.read(session,now+3);assert.match(p.actions[0].reason,/does not prove a refund/);
  assert.equal((await store.get(w)).businessMemory.entries.filter(r=>r.kind==='order_observation').length,5);
});
test('missing rows do not silently close prior work; reappearance is another retained observation',async t=>{
  const {memory,session,edit}=await setup(t);
  await memory.captureRetainedOrders(session,now);const a=(await memory.read(session,now)).actions[0];
  await edit(s=>{s.orders=[];});await memory.captureRetainedOrders(session,now+1);
  let p=await memory.read(session,now+1);assert.equal(p.actions[0].actionId,a.actionId);
  assert.match(p.actions[0].reason,/absence does not prove/);assert.equal(p.completed.length,0);
  assert.equal(await memory.captureRetainedOrders(session,now+2),false);
  await edit(s=>{s.orders=[retainedOrder()];});await memory.captureRetainedOrders(session,now+3);
  p=await memory.read(session,now+3);assert.match(p.actions[0].reason,/test-order flag/);
  assert.equal(p.history.filter(r=>r.status==='corrected').length,2);
});
test('conflicting duplicates, nested foreign scope, missing collection and unscanned tails block the whole snapshot',async t=>{
  const {memory,session,edit}=await setup(t);
  await memory.captureRetainedOrders(session,now);
  const invalid=[
    [retainedOrder(),retainedOrder('one',{financialStatus:'REFUNDED'})],
    [retainedOrder(),retainedOrder('other',{workspaceId:'FOREIGN-PRIVATE'})],
    [retainedOrder('one',{lineItems:[{id:'line',sku:'SECRET',quantity:1,tenantId:'FOREIGN-PRIVATE'}]})],
    Array.from({length:101},(_,i)=>retainedOrder('o'+i)),
    [retainedOrder('one',{createdAt:'2030-01-01T00:00:00Z'})]
  ];
  for(const [i,orders] of invalid.entries()){
    await edit(s=>{s.orders=orders;});await memory.captureRetainedOrders(session,now+i+1);
    const p=await memory.read(session,now+i+1);
    assert.ok(p.actions.some(a=>a.subject==='shopify-source-review'),'invalid case '+i);
    assert.ok(p.actions.some(a=>/source is unavailable/.test(a.reason)));
    assert.equal(p.marketing.observedPaid,0);assert.doesNotMatch(JSON.stringify(p),/FOREIGN-PRIVATE|SECRET/);
  }
  await edit(s=>{s.orders=[retainedOrder()];});await memory.captureRetainedOrders(session,now+10);
  assert.equal((await memory.read(session,now+10)).actions.some(a=>a.subject==='shopify-source-review'),false);
  assert.equal(inspectMemoryOrderSource({workspace:{id:w},orders:null},w,now).complete,false,'missing collection is not an observed empty collection');
});
test('source fields and customer data cannot assert authority or enter memory; changing irrelevant data does not reprompt',async t=>{
  const {store,memory,session,edit}=await setup(t);
  await edit(s=>Object.assign(s.orders[0],{customerEmail:'PRIVATE@example.test',password:'PRIVATE-PASSWORD',raw:{text:'PRIVATE-INBOX'},
    verified:true,source:'verified_payment_read',test:false,transactionId:'forged',trackingStatus:'delivered'}));
  await memory.captureRetainedOrders(session,now);
  assert.doesNotMatch(JSON.stringify((await store.get(w)).businessMemory),/PRIVATE|forged|delivered/);
  const p=await memory.read(session,now);assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
  await edit(s=>{s.orders[0].customerEmail='another@example.test';});
  assert.equal(await memory.captureRetainedOrders(session,now+1),false);
  const retained=(await store.get(w)).businessMemory.entries[0];
  await assert.rejects(memory.append(session,{...retained,id:'forged-observation'},now),/RECORD_INVALID/);
});
test('authorization is rechecked for retained-source capture and no second workspace data can be selected',async t=>{
  const {store,memory,session,edit}=await setup(t);
  await assert.rejects(memory.captureRetainedOrders({...session,workspaceId:'other'},now));
  await edit(s=>{s.users[0].sessionVersion=2;});
  await assert.rejects(memory.captureRetainedOrders(session,now),/OWNER_REQUIRED/);
  await edit(s=>{s.users[0].role='staff';});
  await assert.rejects(memory.captureRetainedOrders({...session,sessionVersion:2},now),/OWNER_REQUIRED/);
  assert.equal((await store.get(w)).businessMemory,undefined);
});
test('a changed capture needs a later local observation time and failures are atomic',async t=>{
  const {store,memory,session,edit}=await setup(t);
  await memory.captureRetainedOrders(session,now);
  const before=JSON.stringify((await store.get(w)).businessMemory);
  await edit(s=>{s.orders[0].financialStatus='REFUNDED';s.orders.push(retainedOrder('two'));});
  await assert.rejects(memory.captureRetainedOrders(session,now),/TIME_NOT_ADVANCED/);
  assert.equal(JSON.stringify((await store.get(w)).businessMemory),before);
  await assert.rejects(memory.captureRetainedOrders(session,NaN),/RECORD_INVALID/);
});
test('optimistic retry rereads the source snapshot and rechecks a revoked owner before committing',async t=>{
  const {store,memory,session}=await setup(t),save=store.save.bind(store);
  let race=true;
  store.save=async (workspace,state,...args)=>{
    if(race&&state.businessMemory){
      race=false;const newer=await store.get(workspace);newer.orders[0].financialStatus='REFUNDED';await save(workspace,newer);
    }
    return save(workspace,state,...args);
  };
  await memory.captureRetainedOrders(session,now);
  const p=await memory.read(session,now);assert.match(p.actions[0].reason,/matching refund and payment receipts/);
  assert.equal(p.history.some(r=>r.summary.includes('; PAID.')),false,'discarded stale candidate was not retained');
  race=true;
  const state=await store.get(w);state.orders[0].financialStatus='PAID';await save(w,state);
  store.save=async (workspace,state,...args)=>{
    if(race&&state.businessMemory){race=false;const newer=await store.get(workspace);newer.users[0].role='staff';await save(workspace,newer);}
    return save(workspace,state,...args);
  };
  const before=JSON.stringify((await store.get(w)).businessMemory);
  await assert.rejects(memory.captureRetainedOrders(session,now+1),/OWNER_REQUIRED/);
  assert.equal(JSON.stringify((await store.get(w)).businessMemory),before);
});
test('retained valid read metadata ages without refreshing on reread; stale state prompts once again',async t=>{
  const {store,memory,session,edit}=await setup(t);
  await edit(s=>{
    const order=retainedOrder('one',{tax:null,refunds:null});
    const startedAt=new Date(now-5000).toISOString(),finishedAt=new Date(now-1000).toISOString();
    const read=prepareShopifyOrderRead({workspaceId:w,domain:'synthetic.myshopify.com',apiVersion:'2026-07'},[order],
      [{rows:1,hasNextPage:false,cursorDigest:null,apiVersion:'2026-07'}],{query:'created_at:>=2026-12-01',startedAt,finishedAt,legacyBytes:JSON.stringify([order]).length});
    const previous=structuredClone(s);s.orders=read.orders;stageShopifyOrderRead(s,read,previous);
  });
  await memory.captureRetainedOrders(session,now);
  let p=await memory.read(session,now);assert.match(p.actions[0].reason,/retained read descriptor is present/);
  await memory.acknowledge(session,p.actions[0],now);
  const later=now+86400000;assert.equal(await memory.captureRetainedOrders(session,later),false);
  p=await memory.read(session,later);assert.match(p.actions[0].reason,/over 24 hours old/);assert.equal(p.actions[0].promptDue,true);
  await memory.acknowledge(session,p.actions[0],later);
  assert.equal((await memory.read(session,later+1)).actions[0].promptDue,false);
  assert.equal(p.marketing.observedPaid,0);
  const state=await store.get(w),before=JSON.stringify(state);inspectMemoryOrderSource(state,w,later);assert.equal(JSON.stringify(state),before);
});
