import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory,projectBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';
import {issueSyntheticPaymentReceiptBatch,inspectSyntheticPaymentReceipts} from '../lib/business-memory-payment-source.mjs';
import {createSyntheticMemoryCarrierReceipt,inspectMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {issueSyntheticMemoryReconciliationReceipt} from '../lib/business-memory-reconciliation-source.mjs';
import {issueSyntheticProtectedStagingBinding,issueSyntheticProtectedStagingReadback,
  issueSyntheticProtectedStagingQualification} from '../lib/business-memory-reconciliation-staging.mjs';

const now=Date.UTC(2026,11,7,20);
const releaseCommit='3'.repeat(40),hex=value=>value.repeat(64).slice(0,64);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function paymentSnapshot(workspaceId,at=now){
 const capture={id:'capture-one',workspaceId,provider:'shopify',account:'synthetic-store',orderId:'same-order',
  transactionId:'same-transaction',kind:'capture',status:'succeeded',test:false,amountPence:3439,currency:'GBP',occurredAt:now-5000};
 return {schema:'business-memory-synthetic-payment-receipts/v1',workspaceId,
  source:{kind:'local_synthetic_payment_fixture',workspaceId,provider:'shopify',account:'synthetic-store',observedAt:at},
  receipts:[capture,{...capture,id:'refund-one',transactionId:'refund-transaction',kind:'refund',captureTransactionId:'same-transaction',occurredAt:now-1000}]};
}
function carrierSnapshot(workspaceId,at=now){
 return {mode:'synthetic-carrier-receipt/v1',workspaceId,provider:'parcel2go',account:'synthetic-carrier',capturedAt:at,
  booking:{orderRef:'SAMPLE-PARCEL',booking:'old-label',bookedAt:now-9000,trackingRef:'same-tracking',status:'cancelled'},
  events:[{id:'scan-one',workspaceId,provider:'parcel2go',account:'synthetic-carrier',orderRef:'SAMPLE-PARCEL',
   booking:'old-label',trackingRef:'same-tracking',observedAt:now-8000,stage:'carrier_collected',proofRef:'proof-of-collection'}]};
}
const carrierInput=receipt=>({receipt,subject:'dispatch-one',provider:'parcel2go',account:'synthetic-carrier',trackingRef:'same-tracking'});
async function capture(memory,session,at=now){
 return memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(paymentSnapshot(session.workspaceId,at)),
  carrier:carrierInput(createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId,at)))},at);
}
async function setup(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'memory-reconciliation-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(directory,'state.json')};
 const store=createStore(env),options={env,store,schedulerEnabled:false,agentOpsEnabled:false};
 const memory=createLocalBusinessMemory(options),sessions={};
 for(const workspaceId of ['sample-packsmart','sample-second']){
  const state=seedWorkspaceState({}, {workspaceId,email:workspaceId+'@example.test',passwordHash:'synthetic-only'});
  await store.save(workspaceId,state);
  const session={workspaceId,userId:state.users[0].id,sessionVersion:1};sessions[workspaceId]=session;
  const fixtures=memoryFixtures(workspaceId,now);
  for(const row of [fixtures.rule,fixtures.promise,fixtures.label])await memory.append(session,row,now);
  await capture(memory,session);
 }
 return {env,store,options,memory,sessions,session:sessions['sample-packsmart']};
}
const entries=async(store,session)=>(await store.get(session.workspaceId)).businessMemory.entries;
const candidate=async(memory,session,domain='payment',at=now)=>(await memory.read(session,at)).reconciliation.candidates.find(row=>row.domain===domain);
const proposal=async(memory,session,id,at=now)=>(await memory.read(session,at)).reconciliation.items.find(row=>row.id===id);
const proposeInput=row=>({sourceId:row.sourceId,version:row.version});
const reviewInput=row=>({proposalId:row.id,version:row.version});
function resolutionReceipt(session,proposal,source){
 return issueSyntheticMemoryReconciliationReceipt({schema:'business-memory-synthetic-reconciliation/v1',workspaceId:session.workspaceId,
  domain:proposal.domain,provider:proposal.provider,account:proposal.account,collection:proposal.collection,
  proposalId:proposal.id,proposalVersion:proposal.version,sourceObservedAt:source.sourceObservedAt,
  snapshotDigest:source.snapshotDigest,covered:proposal.resolutionCoverage});
}
function stagingQualification(session,proposal,source,at){
 const common={workspaceId:session.workspaceId,environment:'protected_staging',serviceId:'packsmart-ops-staging',
  releaseCommit,provider:proposal.provider,account:proposal.account,providerObjectId:proposal.domain+'-metadata-object'};
 const binding=issueSyntheticProtectedStagingBinding({schema:'business-memory-synthetic-staging-binding/v1',...common,
  accessMode:'read_only',observedAt:at-1,expiresAt:at+60000,verifierRef:'config-verifier',evidenceDigest:hex('a')});
 const readback=issueSyntheticProtectedStagingReadback({schema:'business-memory-synthetic-staging-readback/v1',...common,
  collection:proposal.collection,sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest,
  observedAt:at,expiresAt:at+60000,verifierRef:'source-verifier',evidenceDigest:hex('b')});
 const scope={workspaceId:session.workspaceId,domain:proposal.domain,provider:proposal.provider,account:proposal.account,
  collection:proposal.collection,proposalId:proposal.id,proposalVersion:proposal.version,
  sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest};
 return issueSyntheticProtectedStagingQualification({binding,readback,scope,now:at});
}
async function preparePaymentResolution(memory,session,at=now+10){
 const c=await candidate(memory,session,'payment',at);await memory.proposeReconciliation(session,proposeInput(c),at);
 let item=(await memory.read(session,at)).reconciliation.items.find(row=>row.sourceId===c.sourceId&&row.sourceVersion===c.version);
 await memory.reviewReconciliation(session,reviewInput(item),at);item=await proposal(memory,session,item.id,at);
 const snapshot=paymentSnapshot(session.workspaceId,at);snapshot.receipts=snapshot.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(snapshot),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,at);
 return {item,batch,source,request:{proposalId:item.id,version:item.version,resolution:resolutionReceipt(session,item,source),
  qualification:stagingQualification(session,item,source,at),source:{payment:batch}}};
}

test('one deterministic proposal and review preserve all source records and never approve, count or complete work',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session),original=await entries(store,session);
 assert.ok(c);assert.equal((await memory.read(session,now)).reconciliation.schema,'business-memory-reconciliation/v1');
 assert.equal(await memory.proposeReconciliation(session,proposeInput(c),now),true);
 assert.equal(await memory.proposeReconciliation(session,proposeInput(c),now+1),false);
 let p=await memory.read(session,now+1),item=p.reconciliation.items[0];
 assert.equal(item.status,'proposed');assert.equal(item.canReview,true);
 assert.equal(item.sourceId,c.sourceId);assert.equal(item.sourceVersion,c.version);
 assert.equal(await memory.reviewReconciliation(session,reviewInput(item),now+2),true);
 assert.equal(await memory.reviewReconciliation(session,reviewInput(item),now+3),false);
 p=await memory.read(session,now+3);item=p.reconciliation.items[0];
 assert.equal(item.status,'reviewed');assert.equal(item.canReview,false);
 assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
 assert.ok(p.actions.every(action=>action.executionAllowed===false));
 const rows=await entries(store,session);
 assert.deepEqual(rows.slice(0,original.length),original,'source history is never rewritten by a proposal or review');
 assert.equal(rows.length,original.length+2);
 assert.deepEqual(rows.slice(-2).map(row=>row.kind),['reconciliation_proposal','reconciliation_review']);
 for(const row of rows.slice(-2)){
  assert.equal(row.audit.actorUserId,session.userId);assert.equal(row.audit.actorRole,'owner');assert.equal(row.audit.sessionVersion,1);
 }
 assert.deepEqual(rows.slice(-2).map(row=>row.audit.operation),['propose_reconciliation','review_reconciliation']);
});

test('identical order and booking identifiers in separate tenants cannot reuse proposals or review bindings',async t=>{
 const {memory,session,sessions,store}=await setup(t),second=sessions['sample-second'];
 const first=await candidate(memory,session),other=await candidate(memory,second);
 assert.notEqual(first.version,other.version);
 const before=JSON.stringify(await store.readAll());
 await assert.rejects(memory.proposeReconciliation(second,proposeInput(first),now),/MEMORY_RECONCILIATION_CONFLICT/);
 assert.equal(JSON.stringify(await store.readAll()),before);
 await memory.proposeReconciliation(session,proposeInput(first),now);
 const item=(await memory.read(session,now)).reconciliation.items[0];
 await assert.rejects(memory.reviewReconciliation(second,reviewInput(item),now+1),/MEMORY_RECONCILIATION_CONFLICT/);
 assert.equal((await memory.read(second,now+1)).reconciliation.items.length,0);
 assert.equal((await proposal(memory,session,item.id,now+1)).status,'proposed');
});

test('proposal inputs cannot inject authority, replacement facts, source payloads or external approvals',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session),valid=proposeInput(c),before=await entries(store,session);
 const invalid=[null,[],{...valid,workspaceId:'sample-second'},{...valid,actorUserId:'forged'},
  {...valid,audit:{actorUserId:'forged'}},{...valid,approved:true},{...valid,value:{status:'captured'}},
  {...valid,sourceRef:'forged-source'},{...valid,receipt:{raw:'data'}},{...valid,sourceId:'a'.repeat(1000)},
  {...valid,version:'wrong'},{sourceId:valid.sourceId},{version:valid.version}];
 for(const input of invalid)await assert.rejects(memory.proposeReconciliation(session,input,now),/MEMORY_RECORD_INVALID/);
 assert.deepEqual(await entries(store,session),before);
});

test('review inputs cannot clear a conflict, mark a refund reversed or claim approval',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0],valid=reviewInput(item),before=await entries(store,session);
 for(const input of [null,[],{...valid,approved:true},{...valid,resolved:true},{...valid,clearConflict:true},
  {...valid,status:'captured'},{...valid,actorUserId:'forged'},{...valid,workspaceId:'sample-second'},
  {...valid,version:'bad'},{...valid,proposalId:'a'.repeat(1000)}])
  await assert.rejects(memory.reviewReconciliation(session,input,now+1),/MEMORY_RECORD_INVALID/);
 assert.deepEqual(await entries(store,session),before);
});

test('a changed source snapshot supersedes its proposal and refuses both stale proposal and review forms',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0];
 await capture(memory,session,now+1);
 const p=await memory.read(session,now+1);
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'superseded');
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).canReview,false);
 await assert.rejects(memory.proposeReconciliation(session,proposeInput(c),now+2),/MEMORY_RECONCILIATION_CONFLICT/);
 await assert.rejects(memory.reviewReconciliation(session,reviewInput(item),now+2),/MEMORY_RECONCILIATION_CONFLICT/);
 const next=await candidate(memory,session,'payment',now+2);assert.notEqual(next.version,c.version);
 assert.equal(await memory.proposeReconciliation(session,proposeInput(next),now+2),true);
});

test('source ageing changes exact review basis without fabricating a new provider observation',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0],before=await entries(store,session),aged=now+86400001;
 const p=await memory.read(session,aged),next=p.reconciliation.candidates.find(row=>row.domain==='payment');
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'superseded');
 assert.notEqual(next.version,c.version);assert.equal(next.sourceObservedAt,c.sourceObservedAt);
 await assert.rejects(memory.proposeReconciliation(session,proposeInput(c),aged),/MEMORY_RECONCILIATION_CONFLICT/);
 await assert.rejects(memory.reviewReconciliation(session,reviewInput(item),aged),/MEMORY_RECONCILIATION_CONFLICT/);
 assert.deepEqual(await entries(store,session),before,'read-time expiry and refused stale writes do not refresh source timestamps');
});

test('missing or conflicting newer source evidence cannot leave an older proposal reviewable',async t=>{
 for(const change of ['missing','conflict']){
  const {memory,session}=await setup(t),c=await candidate(memory,session);
  await memory.proposeReconciliation(session,proposeInput(c),now);
  const item=(await memory.read(session,now)).reconciliation.items[0],snapshot=paymentSnapshot(session.workspaceId,now+1);
  if(change==='missing')snapshot.receipts=[];
  else snapshot.receipts.push({...snapshot.receipts[0],amountPence:9999});
  await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(snapshot)},now+1);
  assert.equal((await proposal(memory,session,item.id,now+1)).status,'superseded');
  await assert.rejects(memory.reviewReconciliation(session,reviewInput(item),now+2),/MEMORY_RECONCILIATION_CONFLICT/);
  assert.equal((await memory.read(session,now+2)).marketing.observedPaid,0);
 }
});

test('correcting the current booking invalidates a carrier reconciliation proposal based on the old booking',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session,'carrier');
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0],replacement=memoryFixtures(session.workspaceId,now).labelNew;
 await memory.append(session,replacement,now+1);
 const p=await memory.read(session,now+1);
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'superseded');
 await assert.rejects(memory.reviewReconciliation(session,reviewInput(item),now+2),/MEMORY_RECONCILIATION_CONFLICT/);
 assert.equal(p.completed.length,0);
});

test('an unrelated owner rule correction does not manufacture a new payment-source review prompt',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const p=await memory.read(session,now),item=p.reconciliation.items[0],rule=p.ownerControls.rules[0];
 await memory.correctRule(session,{ruleId:rule.id,version:rule.version,value:{...rule.value,owner:'New-operations-owner'}},now+1);
 const after=await memory.read(session,now+1),current=after.reconciliation.candidates.find(row=>row.domain==='payment');
 assert.equal(current.version,c.version);assert.equal(current.proposalId,item.id);
 assert.equal(after.reconciliation.items.find(row=>row.id===item.id).status,'proposed');
 assert.equal(await memory.reviewReconciliation(session,reviewInput(item),now+2),true);
});

test('reviewed payment and carrier proposals do not clear sticky source conflicts or negative history',async t=>{
 const {memory,session}=await setup(t);
 const conflictingPayment=paymentSnapshot(session.workspaceId);conflictingPayment.receipts=conflictingPayment.receipts.slice(0,1);
 const conflictingCarrier=carrierSnapshot(session.workspaceId);conflictingCarrier.booking.status='active';
 await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(conflictingPayment),
  carrier:carrierInput(createSyntheticMemoryCarrierReceipt(conflictingCarrier))},now);
 for(const domain of ['payment','carrier']){
  const c=await candidate(memory,session,domain);await memory.proposeReconciliation(session,proposeInput(c),now);
  const item=(await memory.read(session,now)).reconciliation.items.find(row=>row.domain===domain);
  await memory.reviewReconciliation(session,reviewInput(item),now);
 }
 const positive=paymentSnapshot(session.workspaceId,now+2);positive.receipts=positive.receipts.slice(0,1);
 const carrier=carrierSnapshot(session.workspaceId,now+2);carrier.booking.status='active';
 await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(positive),
  carrier:carrierInput(createSyntheticMemoryCarrierReceipt(carrier))},now+2);
 const p=await memory.read(session,now+2);
 assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
 assert.ok(p.actions.some(row=>row.status==='blocked'));assert.ok(p.actions.every(row=>row.executionAllowed===false));
});

test('restart preserves proposal, reviewer audit and unchanged proposal deduplication',async t=>{
 const {memory,session,env,options}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);
 const restarted=createLocalBusinessMemory({...options,store:createStore(env)}),p=await restarted.read(session,now+2),retained=p.reconciliation.items[0];
 assert.equal(retained.id,item.id);assert.equal(retained.status,'reviewed');
 assert.equal(retained.audit.actorUserId,session.userId);assert.equal(retained.reviewAudit.actorUserId,session.userId);
 assert.equal(await restarted.proposeReconciliation(session,proposeInput(c),now+2),false);
 assert.equal(await restarted.reviewReconciliation(session,reviewInput(item),now+2),false);
 assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
});

test('simultaneous duplicate proposal and review requests each append exactly one journal record',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session),before=(await entries(store,session)).length;
 assert.deepEqual((await Promise.all([memory.proposeReconciliation(session,proposeInput(c),now),
  memory.proposeReconciliation(session,proposeInput(c),now)])).sort(),[false,true]);
 const item=(await memory.read(session,now)).reconciliation.items[0];
 assert.deepEqual((await Promise.all([memory.reviewReconciliation(session,reviewInput(item),now+1),
  memory.reviewReconciliation(session,reviewInput(item),now+1)])).sort(),[false,true]);
 assert.equal((await entries(store,session)).length,before+2);
});

test('simultaneous duplicate protected-staging resolutions append exactly one journal record',async t=>{
 const {memory,session,store}=await setup(t),prepared=await preparePaymentResolution(memory,session),before=(await entries(store,session)).length;
 assert.deepEqual((await Promise.all([memory.recordSyntheticReconciliation(session,prepared.request,now+10),
  memory.recordSyntheticReconciliation(session,prepared.request,now+10)])).sort(),[false,true]);
 const rows=await entries(store,session);assert.equal(rows.length,before+1);
 assert.equal(rows.filter(row=>row.kind==='reconciliation_resolution').length,1);
});

test('fresh revoked owner and session version checks protect both reconciliation operations',async t=>{
 for(const operation of ['propose','review'])for(const patch of [{active:false},{role:'staff'},{sessionVersion:2}]){
  const {memory,session,store}=await setup(t),c=await candidate(memory,session);
  if(operation==='review')await memory.proposeReconciliation(session,proposeInput(c),now);
  const item=(await memory.read(session,now)).reconciliation.items[0],before=await entries(store,session);
  const state=await store.get(session.workspaceId);Object.assign(state.users[0],patch);await store.save(session.workspaceId,state);
  await assert.rejects(operation==='propose'?memory.proposeReconciliation(session,proposeInput(c),now+1):
   memory.reviewReconciliation(session,reviewInput(item),now+1),/MEMORY_OWNER_REQUIRED/);
  assert.deepEqual(await entries(store,session),before);
 }
});

test('fresh revoked owner and session version checks protect protected-staging resolution',async t=>{
 for(const patch of [{active:false},{role:'staff'},{sessionVersion:2}]){
  const {memory,session,store}=await setup(t),prepared=await preparePaymentResolution(memory,session),before=await entries(store,session);
  const state=await store.get(session.workspaceId);Object.assign(state.users[0],patch);await store.save(session.workspaceId,state);
  await assert.rejects(memory.recordSyntheticReconciliation(session,prepared.request,now+10),/MEMORY_OWNER_REQUIRED/);
  assert.deepEqual((await entries(store,session)).filter(row=>row.kind==='reconciliation_resolution'),
    before.filter(row=>row.kind==='reconciliation_resolution'));
 }
});

test('optimistic conflict retries recheck owner authority before either proposal or review can commit',async t=>{
 for(const operation of ['propose','review']){
  const {memory,session,store}=await setup(t),c=await candidate(memory,session);
  if(operation==='review')await memory.proposeReconciliation(session,proposeInput(c),now);
  const item=(await memory.read(session,now)).reconciliation.items[0],before=await entries(store,session),save=store.save.bind(store);let raced=false;
  store.save=async(workspaceId,state,...args)=>{
   if(!raced){raced=true;const latest=await store.get(workspaceId);latest.users[0].sessionVersion++;await save(workspaceId,latest);}
   return save(workspaceId,state,...args);
  };
  await assert.rejects(operation==='propose'?memory.proposeReconciliation(session,proposeInput(c),now+1):
   memory.reviewReconciliation(session,reviewInput(item),now+1),/MEMORY_OWNER_REQUIRED/);
  assert.equal(raced,true);assert.deepEqual(await entries(store,session),before);
 }
});

test('a source replacement during an optimistic write cannot commit a proposal or review for the previous evidence',async t=>{
 for(const operation of ['propose','review']){
  const {memory,session,store}=await setup(t),c=await candidate(memory,session);
  if(operation==='review')await memory.proposeReconciliation(session,proposeInput(c),now);
  const item=(await memory.read(session,now)).reconciliation.items[0],before=(await entries(store,session)).filter(row=>row.kind.startsWith('reconciliation_'));
  const save=store.save.bind(store);let raced=false;
  store.save=async(workspaceId,state,...args)=>{
   if(!raced){raced=true;await capture(memory,session,now+1);}
   return save(workspaceId,state,...args);
  };
  await assert.rejects(operation==='propose'?memory.proposeReconciliation(session,proposeInput(c),now+2):
   memory.reviewReconciliation(session,reviewInput(item),now+2),/MEMORY_RECONCILIATION_CONFLICT/);
  assert.equal(raced,true);
  assert.deepEqual((await entries(store,session)).filter(row=>row.kind.startsWith('reconciliation_')),before);
 }
});

test('protected-staging resolution retries recheck authority and exact source basis before commit',async t=>{
 for(const race of ['authority','source']){
  const {memory,session,store}=await setup(t),prepared=await preparePaymentResolution(memory,session),save=store.save.bind(store);let raced=false;
  const before=(await entries(store,session)).filter(row=>row.kind==='reconciliation_resolution');
  store.save=async(workspaceId,state,...args)=>{
   if(!raced){raced=true;
    if(race==='authority'){const latest=await store.get(workspaceId);latest.users[0].sessionVersion++;await save(workspaceId,latest);}
    else await capture(memory,session,now+11);
   }
   return save(workspaceId,state,...args);
  };
  await assert.rejects(memory.recordSyntheticReconciliation(session,prepared.request,now+12),
    race==='authority'?/MEMORY_OWNER_REQUIRED/:/MEMORY_RECONCILIATION_CONFLICT/);
  assert.equal(raced,true);assert.deepEqual((await entries(store,session)).filter(row=>row.kind==='reconciliation_resolution'),before);
 }
});

test('generic append cannot replay or forge reconciliation records, including inherited audit properties',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);
 const before=await entries(store,session);
 for(const row of before.filter(entry=>entry.kind.startsWith('reconciliation_'))){
  await assert.rejects(memory.append(session,structuredClone(row),now+2),/MEMORY_RECORD_INVALID/);
  const {audit,...body}=structuredClone(row),inherited=Object.assign(Object.create({audit}),body);
  assert.equal(Object.hasOwn(inherited,'audit'),false);
  await assert.rejects(memory.append(session,inherited,now+2),/MEMORY_RECORD_INVALID/);
 }
 assert.deepEqual(await entries(store,session),before);
});

test('persisted missing or edited source, proposal and review bindings fail closed',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session);
 await memory.proposeReconciliation(session,proposeInput(c),now);
 const item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);
 const original=await store.get(session.workspaceId);
 const mutations=[
  state=>{state.businessMemory.entries=state.businessMemory.entries.filter(row=>row.id!==c.sourceId);},
  state=>{state.businessMemory.entries.find(row=>row.id===c.sourceId).sourceRef='edited-source-reference';},
  state=>{const row=state.businessMemory.entries.find(row=>row.kind==='reconciliation_proposal');row.value.sourceVersion='0'.repeat(64);row.audit.targetVersion=row.value.sourceVersion;},
  state=>{const row=state.businessMemory.entries.find(row=>row.kind==='reconciliation_proposal');row.value.sourceId='missing-source';row.audit.targetId=row.value.sourceId;},
  state=>{state.businessMemory.entries=state.businessMemory.entries.filter(row=>row.kind!=='reconciliation_proposal');},
  state=>{const row=state.businessMemory.entries.find(row=>row.kind==='reconciliation_review');row.value.proposalId='missing-proposal';row.subject=row.value.proposalId;row.audit.targetId=row.value.proposalId;},
  state=>{const row=state.businessMemory.entries.find(row=>row.kind==='reconciliation_review');row.value.proposalVersion='0'.repeat(64);row.audit.targetVersion=row.value.proposalVersion;},
  state=>{delete state.businessMemory.entries.find(row=>row.kind==='reconciliation_proposal').audit;},
  state=>{const rows=state.businessMemory.entries,review=rows.pop();rows.splice(rows.findIndex(row=>row.kind==='reconciliation_proposal'),0,review);}
 ];
 for(const mutate of mutations){const altered=structuredClone(original);mutate(altered);assert.throws(()=>projectBusinessMemory(altered,now+2),/MEMORY_/);}
 assert.deepEqual(await store.get(session.workspaceId),original,'corruption probes never replace the retained state');
});

test('reviewed payment conflict resolves only after the exact covered synthetic snapshot is captured',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session,'payment');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const snapshot=paymentSnapshot(session.workspaceId,now+10);snapshot.receipts=snapshot.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(snapshot),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+10);
 const receipt=resolutionReceipt(session,item,source),qualification=stagingQualification(session,item,source,now+10),
  request={proposalId:item.id,version:item.version,resolution:receipt,qualification,source:{payment:batch}};
 assert.equal(await memory.recordSyntheticReconciliation(session,request,now+10),true);
 let p=await memory.read(session,now+10);assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'resolving');
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).resolutionRecordedAt,now+10);
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).resolvedAt,null);
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).resolutionQualification,'synthetic_protected_staging');
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).resolutionReleaseCommit,releaseCommit);
 assert.equal(p.marketing.observedPaid,0,'resolution receipt alone is not payment evidence');
 assert.equal(await memory.recordSyntheticReconciliation(session,request,now+10),false);
 await memory.captureSyntheticSourceEvidence(session,{payment:batch},now+10);
 p=await memory.read(session,now+10);assert.equal(p.marketing.observedPaid,1);
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'resolved');
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).resolvedAt,now+10);
 assert.ok(p.actions.every(action=>action.executionAllowed===false));
});

test('reviewed carrier conflict needs the exact current booking scan before dispatch closes',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session,'carrier');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const snapshot=carrierSnapshot(session.workspaceId,now+10);snapshot.booking.status='active';snapshot.events[0].observedAt=now+5;
 const token=createSyntheticMemoryCarrierReceipt(snapshot),carrier=carrierInput(token),expected={workspaceId:session.workspaceId,
  provider:'parcel2go',account:'synthetic-carrier',orderRef:'SAMPLE-PARCEL',booking:'old-label',bookedAt:now-9000,trackingRef:'same-tracking'};
 const inspected=inspectMemoryCarrierReceipt(token,expected,now+10),source={...inspected,collection:item.collection};
 const receipt=resolutionReceipt(session,item,source),qualification=stagingQualification(session,item,source,now+10),
  request={proposalId:item.id,version:item.version,resolution:receipt,qualification,source:{carrier}};
 assert.equal(await memory.recordSyntheticReconciliation(session,request,now+10),true);
 assert.equal((await memory.read(session,now+10)).completed.length,0);
 await memory.captureSyntheticSourceEvidence(session,{carrier},now+10);
 const p=await memory.read(session,now+10);assert.equal(p.completed[0].subject,'dispatch-one');
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'resolved');
});

test('persisted reconciliation resolution edits, missing review and reordered source evidence fail closed',async t=>{
 const {memory,session,store}=await setup(t),c=await candidate(memory,session,'payment');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const snapshot=paymentSnapshot(session.workspaceId,now+10);snapshot.receipts=snapshot.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(snapshot),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+10);
 await memory.recordSyntheticReconciliation(session,{proposalId:item.id,version:item.version,
  resolution:resolutionReceipt(session,item,source),qualification:stagingQualification(session,item,source,now+10),source:{payment:batch}},now+10);
 await memory.captureSyntheticSourceEvidence(session,{payment:batch},now+10);
 const original=await store.get(session.workspaceId),mutations=[
  state=>{state.businessMemory.entries.find(row=>row.kind==='reconciliation_resolution').value.coverageDigest='0'.repeat(64);},
  state=>{state.businessMemory.entries.find(row=>row.kind==='reconciliation_resolution').value.qualificationDigest='0'.repeat(64);},
  state=>{state.businessMemory.entries.find(row=>row.kind==='reconciliation_resolution').value.releaseCommit='0'.repeat(39);},
  state=>{const row=state.businessMemory.entries.find(row=>row.kind==='reconciliation_resolution');row.value.sourceObservedAt=row.observedAt+1;},
  state=>{state.businessMemory.entries=state.businessMemory.entries.filter(row=>row.kind!=='reconciliation_review');},
  state=>{const rows=state.businessMemory.entries,resolutionIndex=rows.findIndex(row=>row.kind==='reconciliation_resolution'),reviewIndex=rows.findIndex(row=>row.kind==='reconciliation_review');const [resolution]=rows.splice(resolutionIndex,1);rows.splice(reviewIndex,0,resolution);},
  state=>{const rows=state.businessMemory.entries,resolutionIndex=rows.findIndex(row=>row.kind==='reconciliation_resolution'),resolution=rows[resolutionIndex];const sourceIndex=rows.findIndex((row,index)=>index>resolutionIndex&&row.kind==='receipt_observation'&&row.sourceEvidence?.sourceObservedAt===resolution.value.sourceObservedAt&&row.sourceEvidence.snapshotDigest===resolution.value.snapshotDigest);const [sourceRow]=rows.splice(sourceIndex,1);rows.splice(resolutionIndex,0,sourceRow);}
 ];
 for(const mutate of mutations){const altered=structuredClone(original);mutate(altered);assert.throws(()=>projectBusinessMemory(altered,now+10),/MEMORY_/);}
 assert.deepEqual(await store.get(session.workspaceId),original,'corruption probes do not replace the retained journal');
});

test('plain, incomplete, foreign and changed reconciliation receipts cannot affect retained facts',async t=>{
 const {memory,session,sessions,store}=await setup(t),c=await candidate(memory,session,'payment');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 const snapshot=paymentSnapshot(session.workspaceId,now+10);snapshot.receipts=snapshot.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(snapshot),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+10);
 const receipt=resolutionReceipt(session,item,source),qualification=stagingQualification(session,item,source,now+10),
  base={proposalId:item.id,version:item.version,resolution:receipt,qualification,source:{payment:batch}};
 await assert.rejects(memory.recordSyntheticReconciliation(session,base,now+10),/MEMORY_RECONCILIATION_CONFLICT/,'proposal must be reviewed');
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const mismatchedQualification=stagingQualification(session,item,{...source,snapshotDigest:'9'.repeat(64)},now+10);
 const valid={...base,version:item.version},before=JSON.stringify(await store.readAll());
 for(const request of [{...valid,resolution:structuredClone(receipt)},{...valid,qualification:structuredClone(qualification)},
  {...valid,qualification:mismatchedQualification},
  {...valid,approved:true},{...valid,source:{}},{proposalId:valid.proposalId,version:valid.version,resolution:valid.resolution,source:valid.source},
  {...valid,proposalId:'other-proposal'},{...valid,version:'0'.repeat(64)}])
  await assert.rejects(memory.recordSyntheticReconciliation(session,request,now+10),/MEMORY_/);
 await assert.rejects(memory.recordSyntheticReconciliation(session,valid,now+60010),/MEMORY_RECONCILIATION_CONFLICT/);
 await assert.rejects(memory.recordSyntheticReconciliation(sessions['sample-second'],valid,now+10),/MEMORY_RECONCILIATION_CONFLICT/);
 assert.equal(JSON.stringify(await store.readAll()),before);
 assert.equal((await memory.read(session,now+10)).marketing.observedPaid,0);
});

test('a later contradiction reopens the source after a successful synthetic reconciliation',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session,'payment');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const positive=paymentSnapshot(session.workspaceId,now+10);positive.receipts=positive.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(positive),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+10);
 await memory.recordSyntheticReconciliation(session,{proposalId:item.id,version:item.version,
  resolution:resolutionReceipt(session,item,source),qualification:stagingQualification(session,item,source,now+10),source:{payment:batch}},now+10);
 await memory.captureSyntheticSourceEvidence(session,{payment:batch},now+10);
 assert.equal((await memory.read(session,now+10)).marketing.observedPaid,1);
 const conflict=paymentSnapshot(session.workspaceId,now+20);conflict.receipts.push({...conflict.receipts[0],amountPence:9999});
 await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(conflict)},now+20);
 const p=await memory.read(session,now+20);assert.equal(p.marketing.observedPaid,0);
 assert.ok(p.reconciliation.candidates.some(row=>row.domain==='payment'));
 assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'resolved');
});

test('a contradiction appended later in the same millisecond is newer than the resolution journal record',async t=>{
 const {memory,session}=await setup(t),c=await candidate(memory,session,'payment');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const positive=paymentSnapshot(session.workspaceId,now+10);positive.receipts=positive.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(positive),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+10);
 await memory.recordSyntheticReconciliation(session,{proposalId:item.id,version:item.version,
  resolution:resolutionReceipt(session,item,source),qualification:stagingQualification(session,item,source,now+10),source:{payment:batch}},now+10);
 await memory.captureSyntheticSourceEvidence(session,{payment:batch},now+10);
 const conflict=paymentSnapshot(session.workspaceId,now+10);conflict.receipts.push({...conflict.receipts[0],amountPence:9999});
 await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(conflict)},now+10);
 const future=paymentSnapshot(session.workspaceId,now+20);future.receipts=future.receipts.slice(0,1);
 await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(future)},now+20);
 assert.equal((await memory.read(session,now+20)).marketing.observedPaid,0);
});

test('reconciliation record and activation survive restart without cross-workspace leakage',async t=>{
 const {memory,session,sessions,options,env,store}=await setup(t),c=await candidate(memory,session,'payment');
 await memory.proposeReconciliation(session,proposeInput(c),now);let item=(await memory.read(session,now)).reconciliation.items[0];
 await memory.reviewReconciliation(session,reviewInput(item),now+1);item=(await memory.read(session,now+1)).reconciliation.items[0];
 const snapshot=paymentSnapshot(session.workspaceId,now+10);snapshot.receipts=snapshot.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(snapshot),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+10);
 await memory.recordSyntheticReconciliation(session,{proposalId:item.id,version:item.version,
  resolution:resolutionReceipt(session,item,source),qualification:stagingQualification(session,item,source,now+10),source:{payment:batch}},now+10);
 await memory.captureSyntheticSourceEvidence(session,{payment:batch},now+10);
 const legacy=structuredClone(await store.get(session.workspaceId)),legacyRow=legacy.businessMemory.entries.find(row=>row.kind==='reconciliation_resolution');
 delete legacyRow.value.qualificationKind;delete legacyRow.value.qualificationDigest;delete legacyRow.value.releaseCommit;
 legacyRow.id='reconciliation_resolution_'+hash([session.workspaceId,item.id,item.version,source.sourceObservedAt,source.snapshotDigest]);
 const legacyView=projectBusinessMemory(legacy,now+11);
 assert.equal(legacyView.marketing.observedPaid,1);assert.equal(legacyView.reconciliation.items.find(row=>row.id===item.id).status,'resolved');
 assert.equal(legacyView.reconciliation.items.find(row=>row.id===item.id).resolutionQualification,'legacy_local_synthetic');
 const restarted=createLocalBusinessMemory({...options,store:createStore(env)}),p=await restarted.read(session,now+11),other=await restarted.read(sessions['sample-second'],now+11);
 assert.equal(p.marketing.observedPaid,1);assert.equal(p.reconciliation.items.find(row=>row.id===item.id).status,'resolved');
 assert.equal(other.marketing.observedPaid,0);assert.equal(other.reconciliation.items.some(row=>row.id===item.id),false);
});
