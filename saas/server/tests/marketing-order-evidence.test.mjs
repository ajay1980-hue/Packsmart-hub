import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyMarketingOrderEvidence} from '../lib/marketing-order-evidence.mjs';
import {deriveLearning} from '../lib/learning-engine.mjs';
const workspaceId='sample-packsmart', now=Date.UTC(2026,11,7,12);
const order={workspaceId,provider:'shopify',account:'sample-store',orderId:'paid-order',
  transactionId:'payment-1',source:'verified_payment_read',paymentRef:'receipt-1',mode:'live',
  status:'captured',amountPence:3439,currency:'GBP',paidAt:now-1000};
const qa={...order,orderId:'qa-order',transactionId:'test-payment',paymentRef:'test-receipt',mode:'test',amountPence:0};
const link={workspaceId,provider:order.provider,account:order.account,orderId:order.orderId,
  transactionId:order.transactionId,source:'verified_order_action_receipt',
  actionId:'test-campaign',receiptRef:'immutable-action-link',actionAt:now-5000,linkedAt:now};
const snapshot=(orders,links=[],recorded=[])=>({workspaceId,schema:'marketing-order-memory/v1',orders,links,recorded});
const run=(orders,links,recorded)=>classifyMarketingOrderEvidence(workspaceId,snapshot(orders,links,recorded),now);
test('genuine paid sale is retained, QA is excluded, attribution stays unknown',()=>{
 const r=run([order,qa],[{...link,source:'click_correlation'}]);
 assert.deepEqual([r.genuinePaid,r.testOrdersExcluded,r.unknownAttribution],[1,1,1]);
 assert.equal(r.newEvidence[0].amountPence,3439);
 assert.equal(r.newEvidence[0].attribution,'unknown');
 assert.equal(r.newEvidence[0].actionId,undefined);
 assert.equal(r.externalWrites,false);
});
test('only exact scoped payment/action receipt can establish a noncausal link',()=>{
 const r=run([order],[link]); assert.equal(r.linkedOrders,1);
 assert.equal(r.newEvidence[0].attribution,'action_linked_not_causal');
 assert.equal(r.comparableForGuidance,false);
 for(const alteration of [{workspaceId:'other'},{account:'other-store'},{transactionId:'different'},
   {actionAt:now},{linkedAt:now-2000},{tenantId:'other'}])
    assert.equal(run([order],[{...link,...alteration}]).unknownAttribution,1);
 assert.equal(run([order],[link,{...link,actionId:'another-campaign'}]).unknownAttribution,1);
});
test('repeat observations are deduplicated; conflicting payment identity is excluded',()=>{
 assert.equal(run([order,{...order}]).genuinePaid,1);
 assert.deepEqual([run([order,{...order,mode:'test'}]).conflicts,run([order,{...order,mode:'test'}]).genuinePaid],[1,0]);
 assert.equal(run([order,{...order,orderId:'different-order'}]).conflicts,2);
});
test('an exact committed result is not offered as new evidence on the next read',()=>{
 const key=run([order]).newEvidence[0].evidenceKey;
 assert.equal(run([order],[],[{workspaceId,source:'committed_order_outcome',key}]).alreadyRecorded,1);
 assert.equal(run([order],[],[{workspaceId:'other',source:'committed_order_outcome',key}]).newEvidence.length,1);
 assert.equal(run([order],[link],[{workspaceId,source:'committed_order_outcome',key}]).newEvidence.length,1);
});
test('zero-price, unverified and non-captured observations do not become sales',()=>{
 const r=run([{...order,mode:'unknown'},{...order,orderId:'o2',transactionId:'t2',amountPence:0},
    {...order,orderId:'o3',transactionId:'t3',status:'pending'},
    {...order,orderId:'o4',transactionId:'t4',paidAt:now+1},
    {...order,orderId:'o5',transactionId:'t5',source:'email_claim'}]);
 assert.equal(r.genuinePaid,0);assert.equal(r.unverified,4);
});
test('learning exposes only counts, never raw receipts, causality or a new permission',()=>{
 const w={workspace:{id:workspaceId}}, r=deriveLearning(w,{now:new Date(now).toISOString(),marketingOrderSnapshot:snapshot([order,qa],[link])});
 assert.deepEqual(r.priors,[]);assert.equal(r.marketingOrders.actionLinkedNotCausal,1);
 assert.equal(r.marketingOrders.testOrdersExcluded,1);assert.equal(r.safeguards.externalWrites,false);
 assert.doesNotMatch(JSON.stringify(r),/receipt-1|immutable-action-link/);
 assert.equal(deriveLearning(w,{now:new Date(now).toISOString(),marketingOrderSnapshot:{...snapshot([order]),workspaceId:'other'}}).marketingOrders,undefined);
});
