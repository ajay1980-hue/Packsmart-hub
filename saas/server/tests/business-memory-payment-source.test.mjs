import test from 'node:test';
import assert from 'node:assert/strict';
import {issueSyntheticPaymentReceiptBatch,inspectSyntheticPaymentReceipts,MEMORY_PAYMENT_RECEIPT_LIMIT,
  MEMORY_PAYMENT_SOURCE_TTL_MS} from '../lib/business-memory-payment-source.mjs';

const workspaceId='synthetic-packsmart',now=Date.UTC(2026,11,7,16);
const capture={id:'receipt-1',workspaceId,provider:'shopify',account:'synthetic-store',orderId:'order-1',transactionId:'capture-1',
  kind:'capture',status:'succeeded',test:false,amountPence:1200,currency:'GBP',occurredAt:now-5000};
const refund={...capture,id:'refund-receipt-1',transactionId:'refund-1',kind:'refund',captureTransactionId:'capture-1',occurredAt:now-2000};
const fixture=(receipts=[capture])=>({schema:'business-memory-synthetic-payment-receipts/v1',workspaceId,
  source:{kind:'local_synthetic_payment_fixture',workspaceId,provider:'shopify',account:'synthetic-store',observedAt:now},receipts});
const run=(snapshot=fixture(),at=now)=>inspectSyntheticPaymentReceipts(workspaceId,issueSyntheticPaymentReceiptBatch(snapshot),at);

test('only explicit opaque synthetic qualification accepts a capture, and attribution remains unknown',()=>{
  const r=run();
  assert.equal(r.scopeValid,true);assert.equal(r.complete,true);assert.equal(r.qualification,'synthetic_only');
  assert.equal(r.productionReady,false);assert.equal(r.externalWrites,false);
  assert.equal(r.summary.genuinePaid,1);assert.equal(r.summary.unknownAttribution,1);assert.equal(r.summary.linkedOrders,0);
  assert.equal(r.payments[0].certainty,'verified');assert.equal(r.payments[0].value.status,'captured');
  assert.equal(r.sourceObservedAt,now);assert.equal(r.expiresAt,now+MEMORY_PAYMENT_SOURCE_TTL_MS);
  for(const unissued of [fixture(),{schema:'business-memory-synthetic-payment-batch/v1'},JSON.parse(JSON.stringify(issueSyntheticPaymentReceiptBatch(fixture()))),null]){
    const rejected=inspectSyntheticPaymentReceipts(workspaceId,unissued,now);
    assert.equal(rejected.scopeValid,false);assert.equal(rejected.complete,false);assert.deepEqual(rejected.payments,[]);
  }
});

test('retained PAID and test:false claims are not receipt authority',()=>{
  for(const sourceKind of ['retained_order_snapshot','verified_payment_read','shopify_api','email']){
    const snapshot=fixture();snapshot.source.kind=sourceKind;
    assert.equal(run(snapshot).scopeValid,false);
  }
  const normalized=fixture([{...capture,financialStatus:'PAID'}]);
  assert.equal(run(normalized).complete,false);
  const noTest={...capture};delete noTest.test;
  assert.equal(run(fixture([noTest])).complete,false);
});

test('issuer snapshots input and its public capability contains no receipt or customer payload',()=>{
  const snapshot=fixture([{...capture}]),batch=issueSyntheticPaymentReceiptBatch(snapshot);
  snapshot.receipts[0].amountPence=1;snapshot.source.account='changed';
  assert.equal(inspectSyntheticPaymentReceipts(workspaceId,batch,now).payments[0].value.amountPence,1200);
  assert.deepEqual(Object.keys(batch),['schema']);assert.equal(Object.isFrozen(batch),true);
  const privateText='Customer private@example.invalid password value';
  const rejected=run(fixture([{...capture,customer:privateText}]));
  assert.equal(rejected.complete,false);assert.doesNotMatch(JSON.stringify(rejected),/private@example|password value/);
});

test('workspace, provider and account are exact bindings and nested markers cannot be discarded',()=>{
  const batch=issueSyntheticPaymentReceiptBatch(fixture());
  assert.equal(inspectSyntheticPaymentReceipts('other',batch,now).scopeValid,false);
  for(const patch of [{workspaceId:'other'},{provider:'ebay'},{account:'another-store'},{tenantId:'other'},{proof:{workspaceId:'other'}}]){
    const r=run(fixture([{...capture,...patch}]));assert.equal(r.complete,false);assert.deepEqual(r.payments,[]);
  }
  for(const patch of [{workspaceId:'other'},{provider:'ebay'},{account:''},{observedAt:now+1}]){
    const snapshot=fixture();Object.assign(snapshot.source,patch);assert.equal(run(snapshot).scopeValid,false);
  }
});

test('whole collection bounds prevent accepting a valid prefix or hidden conflicting tail',()=>{
  const rows=Array.from({length:MEMORY_PAYMENT_RECEIPT_LIMIT+1},()=>({...capture}));
  rows.at(-1).amountPence++;
  const r=run(fixture(rows));assert.equal(r.scopeValid,true);assert.equal(r.complete,false);assert.equal(r.reason,'collection_limit');
  assert.deepEqual(r.payments,[]);
  const missing=fixture();missing.receipts=null;assert.equal(run(missing).reason,'collection_missing');
});

test('duplicate receipts and reordered snapshots count a capture once with stable fingerprints',()=>{
  const qa={...capture,id:'qa',orderId:'qa',transactionId:'qa-capture',test:true,amountPence:0};
  const a=run(fixture([capture,qa])),b=run(fixture([qa,{...capture},{...capture}]));
  assert.equal(a.summary.genuinePaid,1);assert.equal(a.summary.testOrdersExcluded,1);
  assert.deepEqual(a,b);
  const alternateId=run(fixture([capture,{...capture,id:'same-transaction-new-event'}]));
  assert.equal(alternateId.summary.genuinePaid,1);assert.equal(alternateId.payments.length,1);
  assert.equal(alternateId.payments[0].sourceRef,a.payments.find(p=>p.value.orderId==='order-1').sourceRef);
});

test('changed receipt ids, transaction conflicts and multiple captures never select an arbitrary winner',()=>{
  for(const other of [{...capture,amountPence:1300},{...capture,id:'other',orderId:'other-order'},
    {...capture,id:'other',transactionId:'capture-2'},{...capture,id:'other',test:true}]){
    const r=run(fixture([capture,other]));assert.equal(r.complete,false);assert.deepEqual(r.payments,[]);
  }
});

test('pending, failed and zero captures are uncertain rather than genuine paid sales',()=>{
  for(const patch of [{status:'pending'},{status:'failed'},{amountPence:0}]){
    const r=run(fixture([{...capture,...patch}]));assert.equal(r.complete,true);
    assert.equal(r.payments[0].certainty,'uncertain');assert.equal(r.summary.genuinePaid,0);
  }
  const r=run(fixture([{...capture,test:true}]));assert.equal(r.summary.genuinePaid,0);assert.equal(r.summary.testOrdersExcluded,1);
});

test('successful full and partial refunds bind to the capture and stop qualification without claiming net revenue',()=>{
  for(const [amount,status] of [[1200,'refunded'],[200,'partially_refunded']]){
    const r=run(fixture([capture,{...refund,amountPence:amount}]));
    assert.equal(r.complete,true);assert.equal(r.payments[0].certainty,'uncertain');assert.equal(r.payments[0].value.status,status);
    assert.equal(r.payments[0].value.amountPence,1200);assert.equal(r.summary.genuinePaid,0);
  }
});

test('pending refund is unresolved and failed refund is not reported as money returned',()=>{
  const pending=run(fixture([capture,{...refund,status:'pending'}]));
  assert.equal(pending.payments[0].value.status,'refund_pending');assert.equal(pending.payments[0].certainty,'uncertain');
  assert.equal(pending.summary.genuinePaid,0);
  const failed=run(fixture([capture,{...refund,status:'failed'}]));
  assert.equal(failed.payments[0].value.status,'captured');assert.equal(failed.summary.genuinePaid,1);
});

test('refund amount, currency, test-mode, capture and temporal mismatches fail the whole source closed',()=>{
  for(const patch of [{captureTransactionId:'different'},{currency:'USD'},{test:true},{orderId:'other-order'},
    {occurredAt:capture.occurredAt-1},{amountPence:1201},{amountPence:0}]){
    assert.equal(run(fixture([capture,{...refund,...patch}])).complete,false);
  }
  assert.equal(run(fixture([refund])).complete,false);
  assert.equal(run(fixture([{...capture,status:'failed'},refund])).complete,false);
  assert.equal(run(fixture([capture,refund,{...refund,id:'refund-2',transactionId:'refund-2'}])).complete,false);
});

test('receipt timestamps and strict typed amounts cannot be guessed or normalized from ambiguous fields',()=>{
  for(const patch of [{occurredAt:now+1},{occurredAt:'2026-12-07'},{occurredAt:-1},{amountPence:1.5},
    {amountPence:Number.MAX_SAFE_INTEGER+1},{test:'false'},{currency:'gbp'},{transactionId:''},{id:'x'.repeat(121)}])
    assert.equal(run(fixture([{...capture,...patch}])).complete,false);
});

test('receipt freshness is source-bound and rereading cannot extend expiry',()=>{
  const batch=issueSyntheticPaymentReceiptBatch(fixture());
  const first=inspectSyntheticPaymentReceipts(workspaceId,batch,now);
  const stale=inspectSyntheticPaymentReceipts(workspaceId,batch,now+MEMORY_PAYMENT_SOURCE_TTL_MS);
  assert.equal(stale.complete,false);assert.equal(stale.reason,'source_stale');assert.deepEqual(stale.payments,[]);
  assert.equal(stale.sourceObservedAt,first.sourceObservedAt);assert.equal(stale.expiresAt,first.expiresAt);
  assert.equal(stale.snapshotDigest,first.snapshotDigest);
});

test('empty complete snapshots and changed same-time fingerprints let integration invalidate absent or contradictory evidence',()=>{
  const empty=run(fixture([]));assert.equal(empty.complete,true);assert.equal(empty.summary.genuinePaid,0);
  const initial=run(),changed=run(fixture([capture,refund]));
  assert.equal(initial.collection,changed.collection);assert.equal(initial.sourceObservedAt,changed.sourceObservedAt);
  assert.notEqual(initial.snapshotDigest,changed.snapshotDigest);
  const otherAccount=fixture([{...capture,account:'another'}]);otherAccount.source.account='another';
  assert.notEqual(run(otherAccount).collection,initial.collection);
});
