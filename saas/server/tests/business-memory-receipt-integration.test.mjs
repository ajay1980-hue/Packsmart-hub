import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';
import {issueSyntheticPaymentReceiptBatch} from '../lib/business-memory-payment-source.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {detectReopens} from '../lib/improvement-detection.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';

const now=Date.UTC(2026,11,7,18);
async function setup(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'memory-receipt-integration-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(directory,'state.json')};
 const store=createStore(env),options={env,store,schedulerEnabled:false,agentOpsEnabled:false};
 const memory=createLocalBusinessMemory(options),sessions={};
 for(const workspaceId of ['sample-packsmart','sample-second']){
  const state=seedWorkspaceState({}, {workspaceId,email:workspaceId+'@example.test',passwordHash:'synthetic-only'});
  await store.save(workspaceId,state);
  const session={workspaceId,userId:state.users[0].id,sessionVersion:1};
  sessions[workspaceId]=session;
  const fixtures=memoryFixtures(workspaceId,now);
  await memory.append(session,fixtures.rule,now);
  await memory.append(session,fixtures.promise,now);
 }
 return {env,store,options,memory,sessions,session:sessions['sample-packsmart']};
}
const entries=async(store,session)=>(await store.get(session.workspaceId)).businessMemory.entries;
const actionFor=(projection,subject)=>projection.actions.find(action=>action.subject===subject);

function paymentSnapshot(workspaceId,extra={}){
 return {schema:'business-memory-synthetic-payment-receipts/v1',workspaceId,
  source:{kind:'local_synthetic_payment_fixture',workspaceId,provider:'shopify',account:'synthetic-store',observedAt:now},
  receipts:[{id:'capture-one',workspaceId,provider:'shopify',account:'synthetic-store',orderId:'same-order',
   transactionId:'same-transaction',kind:'capture',status:'succeeded',test:false,amountPence:3439,currency:'GBP',occurredAt:now-5000}],...extra};
}
const paymentBatch=(workspaceId,extra)=>issueSyntheticPaymentReceiptBatch(paymentSnapshot(workspaceId,extra));
const capturePayment=(memory,session,batch,at=now)=>memory.captureSyntheticSourceEvidence(session,{payment:batch},at);

function carrierSnapshot(workspaceId,extra={}){
 return {mode:'synthetic-carrier-receipt/v1',workspaceId,provider:'parcel2go',account:'synthetic-carrier',capturedAt:now,
  booking:{orderRef:'SAMPLE-PARCEL',booking:'old-label',bookedAt:now-9000,trackingRef:'same-tracking',status:'active'},
  events:[{id:'scan-one',workspaceId,provider:'parcel2go',account:'synthetic-carrier',orderRef:'SAMPLE-PARCEL',
   booking:'old-label',trackingRef:'same-tracking',observedAt:now-8000,stage:'carrier_collected',proofRef:'proof-of-collection'}],...extra};
}
const carrierInput=receipt=>({receipt,subject:'dispatch-one',provider:'parcel2go',account:'synthetic-carrier',trackingRef:'same-tracking'});
const captureCarrier=(memory,session,receipt,at=now)=>memory.captureSyntheticSourceEvidence(session,{carrier:carrierInput(receipt)},at);
async function bookLabel(memory,session){await memory.append(session,memoryFixtures(session.workspaceId,now).label,now);}

test('opaque receipt captures count one synthetic paid order per workspace and duplicate delivery is quiet',async t=>{
 const {memory,store,session,sessions}=await setup(t),second=sessions['sample-second'];
 const firstBatch=paymentBatch(session.workspaceId),secondBatch=paymentBatch(second.workspaceId);
 assert.ok(await capturePayment(memory,session,firstBatch));
 assert.ok(await capturePayment(memory,second,secondBatch));
 const length=(await entries(store,session)).length;
 assert.equal(await capturePayment(memory,session,firstBatch),false);
 assert.equal((await entries(store,session)).length,length);
 for(const s of [session,second]){
  const p=await memory.read(s,now);
  assert.equal(p.marketing.observedPaid,1);assert.equal(p.marketing.unknownAttribution,1);
  assert.equal(p.marketing.actionLinkedNotCausal,0);assert.equal(p.completed.length,0);
  assert.deepEqual(p.sourceEvidence,{qualification:'synthetic_only',productionReady:false,liveBinding:'unverified'});
  assert.ok(p.actions.every(a=>a.executionAllowed===false));
 }
 const before=JSON.stringify(await store.readAll());
 await assert.rejects(capturePayment(memory,second,firstBatch),/MEMORY_SOURCE_INVALID/);
 await assert.rejects(capturePayment(memory,session,JSON.parse(JSON.stringify(firstBatch))),/MEMORY_SOURCE_INVALID/);
 assert.equal(JSON.stringify(await store.readAll()),before,'foreign or unissued receipt tokens cannot write either tenant');
});

test('only explicit successful non-test captures count; retained status and source assertions do not establish payment',async t=>{
 for(const patch of [{status:'pending'},{status:'failed'},{test:true},{test:undefined}]){
  const {memory,session}=await setup(t),snapshot=paymentSnapshot(session.workspaceId);
  Object.assign(snapshot.receipts[0],patch);
  if(patch.test===undefined&&Object.hasOwn(patch,'test'))delete snapshot.receipts[0].test;
  const batch=issueSyntheticPaymentReceiptBatch(snapshot);
  await capturePayment(memory,session,batch);
  const p=await memory.read(session,now);
  assert.equal(p.marketing.observedPaid,0);
  if(patch.test===true)assert.equal(p.marketing.testOrdersExcluded,1);
  assert.equal(p.completed.length,0);
 }
});

test('matching refund, missing capture or contradictory duplicate invalidates an earlier counted payment without erasing it',async t=>{
 for(const change of ['refund','missing','conflict']){
  const {memory,session,store}=await setup(t);
  await capturePayment(memory,session,paymentBatch(session.workspaceId));
  const beforeRows=await entries(store,session),firstPayment=structuredClone(beforeRows.find(row=>row.kind==='payment'));
  const snapshot=paymentSnapshot(session.workspaceId);snapshot.source.observedAt=now+1;
  if(change==='refund')snapshot.receipts.push({...snapshot.receipts[0],id:'refund-one',transactionId:'refund-transaction',
   kind:'refund',captureTransactionId:'same-transaction',occurredAt:now-1000});
  if(change==='missing')snapshot.receipts=[];
  if(change==='conflict')snapshot.receipts.push({...snapshot.receipts[0],amountPence:9999});
  await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot),now+1);
  const p=await memory.read(session,now+1),afterRows=await entries(store,session);
  assert.equal(p.marketing.observedPaid,0,change+' must not leave the old sale counted');
  assert.deepEqual(afterRows.find(row=>row.id===firstPayment.id),firstPayment);
  assert.equal(p.history.find(row=>row.id===firstPayment.id).status,'corrected');
  assert.ok(p.actions.some(action=>action.status==='blocked'),'unresolved payment remains visible for review');
 }
});

test('payment source account/provider mismatches fail closed rather than accepting an authoritative prefix',async t=>{
 for(const mismatch of [{account:'another-store'},{provider:'ebay'},{workspaceId:'sample-second'}]){
  const {memory,session}=await setup(t),snapshot=paymentSnapshot(session.workspaceId);
  snapshot.receipts.push({...snapshot.receipts[0],id:'mismatch',transactionId:'other-transaction',...mismatch});
  await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot));
  assert.equal((await memory.read(session,now)).marketing.observedPaid,0);
 }
});

test('a newer capture-only snapshot cannot erase a known successful refund and resurrect the sale',async t=>{
 const {memory,session}=await setup(t),snapshot=paymentSnapshot(session.workspaceId);
 snapshot.receipts.push({...snapshot.receipts[0],id:'known-refund',transactionId:'known-refund-transaction',kind:'refund',
  captureTransactionId:'same-transaction',occurredAt:now-1000});
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot));
 assert.equal((await memory.read(session,now)).marketing.observedPaid,0);
 const later=paymentSnapshot(session.workspaceId);later.source.observedAt=now+1;
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(later),now+1);
 const p=await memory.read(session,now+1);
 assert.equal(p.marketing.observedPaid,0,'omission of a known refund is not a refund reversal or explicit reconciliation');
 assert.ok(p.actions.some(action=>action.status==='blocked'));
});

test('refund history remains protective through an intervening empty receipt snapshot',async t=>{
 const {memory,session}=await setup(t),snapshot=paymentSnapshot(session.workspaceId);
 snapshot.receipts.push({...snapshot.receipts[0],id:'known-refund',transactionId:'known-refund-transaction',kind:'refund',
  captureTransactionId:'same-transaction',occurredAt:now-1000});
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot));
 await capturePayment(memory,session,paymentBatch(session.workspaceId,{source:{...snapshot.source,observedAt:now+1},receipts:[]}),now+1);
 await capturePayment(memory,session,paymentBatch(session.workspaceId,{source:{...snapshot.source,observedAt:now+2}}),now+2);
 assert.equal((await memory.read(session,now+2)).marketing.observedPaid,0);
});

test('a transaction bound to one order cannot be reassigned to another order by a later complete snapshot',async t=>{
 const {memory,session}=await setup(t),snapshot=paymentSnapshot(session.workspaceId);
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot));
 snapshot.source.observedAt=now+1;snapshot.receipts[0].orderId='different-order';snapshot.receipts[0].id='other-capture';
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot),now+1);
 assert.equal((await memory.read(session,now+1)).marketing.observedPaid,0,'one known payment cannot fund a newly substituted order');
 snapshot.source.observedAt=now+2;
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot),now+2);
 assert.equal((await memory.read(session,now+2)).marketing.observedPaid,0,'superseding the old receipt must not remove the transaction binding');
});

test('changing a known transaction amount, currency, occurrence time or test flag needs explicit reconciliation',async t=>{
 for(const change of ['amount','currency','time','test']){
  const {memory,session}=await setup(t),snapshot=paymentSnapshot(session.workspaceId);
  if(change==='test')snapshot.receipts[0].test=true;
  await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot));
  snapshot.source.observedAt=now+1;
  if(change==='amount')snapshot.receipts[0].amountPence=9999;
  if(change==='currency')snapshot.receipts[0].currency='USD';
  if(change==='time')snapshot.receipts[0].occurredAt=now-4000;
  if(change==='test')snapshot.receipts[0].test=false;
  await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(snapshot),now+1);
  assert.equal((await memory.read(session,now+1)).marketing.observedPaid,0,change+' cannot silently rewrite an established transaction');
 }
});

test('two different snapshots at the same source time withdraw previous payment and carrier qualification',async t=>{
 const {memory,session}=await setup(t);await bookLabel(memory,session);
 await memory.captureSyntheticSourceEvidence(session,{payment:paymentBatch(session.workspaceId),
  carrier:carrierInput(createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId)))},now);
 let p=await memory.read(session,now);assert.equal(p.marketing.observedPaid,1);assert.equal(p.completed.length,1);
 const payment=paymentSnapshot(session.workspaceId);payment.receipts[0].amountPence=9999;
 const carrier=carrierSnapshot(session.workspaceId);carrier.booking.status='cancelled';
 await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(payment),
  carrier:carrierInput(createSyntheticMemoryCarrierReceipt(carrier))},now+1);
 p=await memory.read(session,now+1);assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
 const originalPayment=paymentBatch(session.workspaceId),originalCarrier=createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId));
 await memory.captureSyntheticSourceEvidence(session,{payment:originalPayment,carrier:carrierInput(originalCarrier)},now+2);
 p=await memory.read(session,now+2);assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
});

test('same-time refund conflict remains blocked after a strictly newer capture-only snapshot',async t=>{
 const {memory,session}=await setup(t);
 await capturePayment(memory,session,paymentBatch(session.workspaceId));
 const refunded=paymentSnapshot(session.workspaceId);
 refunded.receipts.push({...refunded.receipts[0],id:'equal-time-refund',transactionId:'refund-transaction',kind:'refund',
  captureTransactionId:'same-transaction',occurredAt:now-1000});
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(refunded),now+1);
 assert.equal((await memory.read(session,now+1)).marketing.observedPaid,0);
 const positive=paymentSnapshot(session.workspaceId);positive.source.observedAt=now+2;
 await capturePayment(memory,session,issueSyntheticPaymentReceiptBatch(positive),now+2);
 const p=await memory.read(session,now+2);
 assert.equal(p.marketing.observedPaid,0,'newer time alone cannot reconcile the conflicting refund');
 assert.ok(p.actions.some(action=>action.status==='blocked'));
});

test('same-time cancellation conflict remains blocked after a strictly newer active carrier snapshot',async t=>{
 const {memory,session}=await setup(t);await bookLabel(memory,session);
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId)));
 const cancelled=carrierSnapshot(session.workspaceId);cancelled.booking.status='cancelled';
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(cancelled),now+1);
 assert.equal((await memory.read(session,now+1)).completed.length,0);
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId,{capturedAt:now+2})),now+2);
 const p=await memory.read(session,now+2);
 assert.equal(p.completed.length,0,'newer time alone cannot reconcile the conflicting cancellation');
 assert.ok(actionFor(p,'dispatch-one'));
});

test('carrier scan event, source read and local capture times remain distinct in retained and displayed history',async t=>{
 const {memory,session,store}=await setup(t);await bookLabel(memory,session);
 const snapshot=carrierSnapshot(session.workspaceId,{capturedAt:now-1000});
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(snapshot),now);
 const rows=await entries(store,session),handover=rows.find(row=>row.kind==='handover');
 assert.equal(handover.sourceEvidence.eventObservedAt,now-8000);
 assert.equal(handover.sourceEvidence.sourceObservedAt,now-1000);
 assert.equal(handover.observedAt,now);
 const projected=(await memory.read(session,now)).history.find(row=>row.id===handover.id);
 assert.equal(projected.eventObservedAt,now-8000);
 assert.equal(projected.sourceObservedAt,now-1000);
 assert.equal(projected.observedAt,now);
 assert.ok(projected.summary.includes(new Date(now-8000).toISOString()),'history displays the actual scan time rather than capture time as the scan');
});

test('a same-ID booking correction later than the actual scan reopens dispatch despite a newer local capture time',async t=>{
 const {memory,session}=await setup(t);await bookLabel(memory,session);
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId)),now);
 assert.equal((await memory.read(session,now)).completed.length,1);
 const original=memoryFixtures(session.workspaceId,now).label;
 await memory.append(session,{...original,id:'corrected-same-booking',sourceRef:'corrected-booking-time',
  observedAt:now-7000,receivedAt:now-7000,supersedes:original.id,
  value:{...original.value,bookedAt:now-7000}},now+1);
 const p=await memory.read(session,now+1);
 assert.equal(p.completed.length,0,'the scan happened before the corrected booking, even though it was captured later');
 const check=actionFor(p,'dispatch-one');
 assert.equal(check.code,'check_handover');
 assert.equal(check.status,'blocked');
 assert.ok(check.sources.includes('corrected-booking-time'));
 assert.equal(check.executionAllowed,false);
});

test('paid label and pre-advice remain open; same booking ID in another tenant cannot supply proof of posting',async t=>{
 const {memory,session,sessions,store}=await setup(t),second=sessions['sample-second'];
 for(const s of [session,second])await bookLabel(memory,s);
 let p=await memory.read(session,now);
 assert.equal(p.completed.length,0);assert.equal(actionFor(p,'dispatch-one').code,'handover');
 const snapshot=carrierSnapshot(session.workspaceId);snapshot.events[0].stage='label_created';
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(snapshot));
 assert.equal((await memory.read(session,now)).completed.length,0);
 const proper=createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId,{capturedAt:now+1}));
 await captureCarrier(memory,session,proper,now+1);
 assert.equal((await memory.read(session,now+1)).completed[0].subject,'dispatch-one');
 assert.equal((await memory.read(second,now+1)).completed.length,0);
 const before=JSON.stringify(await store.readAll());
 await assert.rejects(captureCarrier(memory,second,proper,now+1),/MEMORY_SOURCE_INVALID/);
 assert.equal(JSON.stringify(await store.readAll()),before);
});

test('replacement label reopens dispatch; old-label and mismatched account scans cannot clear the current job',async t=>{
 const {memory,session,store}=await setup(t),f=memoryFixtures(session.workspaceId,now);
 await bookLabel(memory,session);
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId)));
 assert.equal((await memory.read(session,now)).completed.length,1);
 await memory.append(session,f.labelNew,now+1);
 assert.equal((await memory.read(session,now+1)).completed.length,0);
 const older=carrierSnapshot(session.workspaceId,{capturedAt:now+2});
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(older),now+2);
 assert.equal((await memory.read(session,now+2)).completed.length,0);
 const wrongAccount=carrierSnapshot(session.workspaceId,{capturedAt:now+3});
 wrongAccount.booking={...wrongAccount.booking,booking:'current-label',bookedAt:now-8000};
 wrongAccount.events[0]={...wrongAccount.events[0],booking:'current-label',account:'other-carrier',observedAt:now-7000};
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(wrongAccount),now+3);
 assert.equal((await memory.read(session,now+3)).completed.length,0);
 assert.deepEqual((await store.get(session.workspaceId)).workRecords.map(record=>record.history.map(event=>event.status)),
  [['COMPLETED','IN PROGRESS']]);
});

test('verified handovers and two replacement bookings feed one improvement brief', async t => {
  const {memory, session, sessions, store, env} = await setup(t);
  const workspace = session.workspaceId;
  const otherWorkspace = sessions['sample-second'].workspaceId;
  const otherBefore = await store.get(otherWorkspace);
  const workBefore = (await store.get(workspace)).workRecords;
  const {label, labelNew} = memoryFixtures(workspace, now);
  await bookLabel(memory, session);

  const nextLabel = {...labelNew, id:'third-booking', sourceRef:'third-booking-proof',
    supersedes:labelNew.id, observedAt:now + 3, receivedAt:now + 3,
    value:{...labelNew.value, booking:'third-label', bookedAt:now + 3}};
  const cycles = [
    {current:label, replacement:labelNew, capturedAt:now},
    {current:labelNew, replacement:nextLabel, capturedAt:now + 2}
  ];
  for (const {current, replacement, capturedAt} of cycles) {
    const source = carrierSnapshot(workspace, {capturedAt});
    source.booking.booking = current.value.booking;
    source.booking.bookedAt = current.value.bookedAt;
    Object.assign(source.events[0], {booking:current.value.booking, observedAt:capturedAt,
      id:'scan-' + current.id, proofRef:'collection-' + current.id});
    const receipt = createSyntheticMemoryCarrierReceipt(source);
    assert.ok(await captureCarrier(memory, session, receipt, capturedAt));
    assert.equal(await captureCarrier(memory, session, receipt, capturedAt), false);
    const closed = await memory.read(session, capturedAt);
    assert.deepEqual(closed.completed.map(job => job.subject), ['dispatch-one']);

    assert.equal(await memory.append(session, replacement, capturedAt + 1), true);
    const reopened = await memory.read(session, capturedAt + 1);
    assert.equal(reopened.completed.length, 0);
    assert.equal(actionFor(reopened, 'dispatch-one').code, 'handover');
    assert.equal(await memory.append(session, replacement, capturedAt + 1), false);
  }

  const persisted = await store.get(workspace);
  const [dispatch, ...unrelated]=persisted.workRecords;
  assert.deepEqual(unrelated,workBefore);
  assert.equal(dispatch.source,'dispatch');
  assert.equal(dispatch.workspaceId,workspace);
  assert.deepEqual(dispatch.history.map(({status,at})=>[status,Date.parse(at)]),[
    ['COMPLETED',now],['IN PROGRESS',now+1],['COMPLETED',now+2],['IN PROGRESS',now+3]
  ]);
  assert.equal(new Set(dispatch.history.map(event=>event.evidenceRef)).size,4);
  assert.ok(dispatch.history.every(event=>/^[a-f0-9]{64}$/.test(event.evidenceRef)));
  assert.deepEqual(detectReopens(persisted,workspace).map(finding=>finding.occurrences.length),[2]);
  assert.deepEqual(await store.get(otherWorkspace), otherBefore);

  const queue=createImprovementQueue({store});
  const {items}=await queue.read(session);
  assert.equal(items.length,1);
  const {id,version}=items[0];
  await queue.decide(session,'review',{id,version});
  await queue.decide(session,'approve',{id,version});
  const reopenedStore=createImprovementQueue({store:createStore(env)});
  assert.deepEqual((await reopenedStore.read(session)).items.map(item=>item.status),['approved']);
  assert.deepEqual((await reopenedStore.read(sessions['sample-second'])).items,[]);
});

test('out-of-order distinct scans resolve by event time while contradictory duplicate event IDs never complete dispatch',async t=>{
 const {memory,session}=await setup(t);await bookLabel(memory,session);
 const snapshot=carrierSnapshot(session.workspaceId),collected=snapshot.events[0];
 snapshot.events=[{...collected,id:'delivered',stage:'delivered',observedAt:now-1000,proofRef:'proof-of-delivery'},collected,{...collected}];
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(snapshot));
 assert.equal((await memory.read(session,now)).completed.length,1);
 snapshot.capturedAt=now+1;snapshot.events.push({...collected,stage:'label_created'});
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(snapshot),now+1);
 assert.equal((await memory.read(session,now+1)).completed.length,0,'changed contradictory receipt must invalidate old handover');
});

test('an active-only snapshot cannot silently reinstate the same previously cancelled booking',async t=>{
 const {memory,session}=await setup(t);await bookLabel(memory,session);
 const cancelled=carrierSnapshot(session.workspaceId);cancelled.booking.status='cancelled';
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(cancelled));
 assert.equal((await memory.read(session,now)).completed.length,0);
 await captureCarrier(memory,session,createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId,{capturedAt:now+1})),now+1);
 const p=await memory.read(session,now+1);
 assert.equal(p.completed.length,0,'the same booking needs explicit reconciliation; a newer scan snapshot alone is insufficient');
 assert.ok(actionFor(p,'dispatch-one'));
});

test('stale source evidence cannot remain counted or close dispatch after current evidence is required',async t=>{
 const {memory,session}=await setup(t);await bookLabel(memory,session);
 const payment=paymentBatch(session.workspaceId),carrier=createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId));
 await memory.captureSyntheticSourceEvidence(session,{payment,carrier:carrierInput(carrier)},now);
 const aged=now+86400001;
 // A projection must not continue advertising stale receipt authority merely because no refresh ran.
 let p=await memory.read(session,aged);
 assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
 await memory.captureSyntheticSourceEvidence(session,{payment,carrier:carrierInput(carrier)},aged);
 p=await memory.read(session,aged);assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
});

test('receipt capture preserves owner corrections and reviewed actions through a new store instance',async t=>{
 const {memory,session,options,env}=await setup(t);
 const rule=(await memory.read(session,now)).ownerControls.rules[0];
 await memory.correctRule(session,{ruleId:rule.id,version:rule.version,value:{...rule.value,owner:'Receipt-review-owner'}},now);
 let p=await memory.read(session,now),action=actionFor(p,'shipping-review');
 await memory.acknowledge(session,action,now);
 await capturePayment(memory,session,paymentBatch(session.workspaceId));
 const restarted=createLocalBusinessMemory({...options,store:createStore(env)});
 p=await restarted.read(session,now+1);
 assert.equal(p.marketing.observedPaid,1);assert.equal(p.ownerControls.rules[0].value.owner,'Receipt-review-owner');
 assert.equal(actionFor(p,'shipping-review').promptDue,false);assert.equal(p.history.find(row=>row.id===rule.id).status,'corrected');
 assert.equal(p.completed.length,0);assert.ok(p.actions.every(row=>row.executionAllowed===false));
});

test('source capture rechecks current owner authority after a persistence conflict',async t=>{
 const {memory,session,store}=await setup(t),before=await entries(store,session),batch=paymentBatch(session.workspaceId);
 const save=store.save.bind(store);let raced=false;
 store.save=async(workspaceId,state,...args)=>{
  if(!raced){raced=true;const latest=await store.get(workspaceId);latest.users[0].sessionVersion++;await save(workspaceId,latest);}
  return save(workspaceId,state,...args);
 };
 await assert.rejects(capturePayment(memory,session,batch),/MEMORY_OWNER_REQUIRED/);
 assert.equal(raced,true);assert.deepEqual(await entries(store,session),before);
});

test('a replacement booking committed during capture is reread before an old scan may close dispatch',async t=>{
 const {memory,session,store}=await setup(t);await bookLabel(memory,session);
 const receipt=createSyntheticMemoryCarrierReceipt(carrierSnapshot(session.workspaceId));
 const replacement=memoryFixtures(session.workspaceId,now).labelNew,save=store.save.bind(store);let raced=false;
 store.save=async(workspaceId,state,...args)=>{
  if(!raced){
   raced=true;
   const latest=await store.get(workspaceId);
   latest.businessMemory.entries.push(replacement);
   await save(workspaceId,latest);
  }
  return save(workspaceId,state,...args);
 };
 await captureCarrier(memory,session,receipt);
 const after=await memory.read(session,now);
 assert.equal(raced,true);assert.equal(after.completed.length,0);
 assert.equal(after.history.find(row=>row.id===replacement.id).status,'current');
 assert.ok(actionFor(after,'dispatch-one'));
});

test('adjusting an existing booking time before its scan requires a receipt for the corrected binding', async t => {
 const {env, options, memory, session} = await setup(t);
 await bookLabel(memory, session);
 const raw = carrierSnapshot(session.workspaceId);
 raw.events[0].observedAt = now - 6000;
 const firstReceipt = createSyntheticMemoryCarrierReceipt(raw);
 await captureCarrier(memory, session, firstReceipt);
 assert.equal((await memory.read(session, now)).completed.length, 1);

 // Both booking times precede the scan. Ordering or a reused booking ID
 // alone cannot prove the retained receipt covers the corrected booking.
 const label = memoryFixtures(session.workspaceId, now).label;
 const correctedAt = raw.booking.bookedAt + 1000;
 assert.ok(correctedAt < raw.events[0].observedAt);
 await memory.append(session, {
  ...label, id:'label-time-revised', sourceRef:'revised-time-proof', supersedes:label.id,
  observedAt:now+1, receivedAt:now+1, value:{...label.value, bookedAt:correctedAt}
 }, now+1);
 const reopened = createLocalBusinessMemory({...options, store:createStore(env)});
 const pending = await reopened.read(session, now+1);
 assert.equal(pending.completed.length, 0);
 const check = actionFor(pending,'dispatch-one');
 assert.equal(check.code, 'check_handover');
 assert.ok(check.sources.includes('revised-time-proof'));

 const updatedReceipt = createSyntheticMemoryCarrierReceipt({
  ...raw, capturedAt:now+2, booking:{...raw.booking, bookedAt:correctedAt}
 });
 await captureCarrier(reopened, session, updatedReceipt, now+2);
 const verified = await reopened.read(session, now+2);
 assert.equal(verified.completed.length, 1);
 assert.equal(verified.completed[0].source, 'synthetic-carrier:'+updatedReceipt.reference);
 assert.equal(actionFor(verified,'dispatch-one'), undefined);
 const handovers = verified.history.filter(row=>row.kind==='handover');
 assert.equal(handovers.find(row=>row.source==='synthetic-carrier:'+firstReceipt.reference).status, 'corrected');
 assert.equal(handovers.find(row=>row.source==='synthetic-carrier:'+updatedReceipt.reference).status, 'current');
});

test('a legacy scan survives normal reads but cannot complete a later same-ID booking-time correction', async t => {
 const {memory, session} = await setup(t);
 const {label, oldScan} = memoryFixtures(session.workspaceId, now);
 await memory.append(session, label, now);
 await memory.append(session, oldScan, now);
 const original = await memory.read(session, now);
 assert.equal(original.completed[0].source, oldScan.sourceRef);

 // This historical receipt has no normalized binding, but the journal
 // records the material booking correction *after* its evidence.
 const correctedAt = label.value.bookedAt + 1000;
 assert.ok(correctedAt < oldScan.observedAt);
 await memory.append(session, {
  ...label, id:'legacy-time-correction', supersedes:label.id, sourceRef:'revised-legacy-label',
  observedAt:now+1, receivedAt:now+1, value:{...label.value, bookedAt:correctedAt}
 }, now+1);
 const pending = await memory.read(session, now+1);
 assert.equal(pending.completed.length, 0);
 const check = actionFor(pending, 'dispatch-one');
 assert.equal(check.code, 'check_handover');
 assert.ok(check.sources.includes(oldScan.sourceRef));
 assert.ok(check.sources.includes('revised-legacy-label'));

 await memory.append(session, {
  ...oldScan, id:'legacy-followup-scan', supersedes:oldScan.id, sourceRef:'carrier-followup-proof',
  observedAt:now+2, receivedAt:now+2
 }, now+2);
 const verified = await memory.read(session, now+2);
 assert.equal(verified.completed[0].source, 'carrier-followup-proof');
 assert.equal(actionFor(verified, 'dispatch-one'), undefined);
});

test('restoring the identical booking requires a later carrier event, even after a new source read', async t => {
 const {memory, session} = await setup(t);
 const {label, labelNew} = memoryFixtures(session.workspaceId, now);
 const source = carrierSnapshot(session.workspaceId);
 await memory.append(session, label, now);
 await captureCarrier(memory, session, createSyntheticMemoryCarrierReceipt(source));
 assert.equal((await memory.read(session, now)).completed.length, 1);

 await memory.append(session, {...labelNew, observedAt:now+1, receivedAt:now+1}, now+1);
 const restored = {...label, id:'restored-original-booking', sourceRef:'restored-label-proof',
  supersedes:labelNew.id, observedAt:now+2, receivedAt:now+2};
 await memory.append(session, restored, now+2);
 assert.equal((await memory.read(session, now+2)).completed.length, 0);

 const reread = createSyntheticMemoryCarrierReceipt({...source, capturedAt:now+3});
 await captureCarrier(memory, session, reread, now+3);
 const pending = await memory.read(session, now+3);
 assert.equal(pending.completed.length, 0, 'a new read of the pre-restoration scan cannot close the restored booking');
 assert.equal(actionFor(pending, 'dispatch-one').code, 'check_handover');

 const laterScan = {...source.events[0], id:'later-carrier-scan', proofRef:'new-in-transit-proof',
  observedAt:now+4, stage:'carrier_in_transit'};
 const fresh = createSyntheticMemoryCarrierReceipt({...source, capturedAt:now+5, events:[...source.events, laterScan]});
 await captureCarrier(memory, session, fresh, now+5);
 const completed = (await memory.read(session, now+5)).completed;
 assert.equal(completed.length, 1);
 assert.equal(completed[0].eventObservedAt, laterScan.observedAt);
 assert.equal(completed[0].source, 'synthetic-carrier:'+fresh.reference);
});
