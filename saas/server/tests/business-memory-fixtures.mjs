import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {issueSyntheticPaymentReceiptBatch, inspectSyntheticPaymentReceipts} from '../lib/business-memory-payment-source.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';

// Synthetic fixtures only. No production IDs or customer details.
export function retainedOrder(id='one',extra={}){
 return {id,externalId:id,provider:'shopify',financialStatus:'PAID',fulfillmentStatus:'FULFILLED',
   createdAt:'2026-12-06T12:00:00.000Z',updatedAt:'2026-12-06T12:00:00.000Z',cancelledAt:null,
   total:'100',currentTotal:'100',refunds:'0',tax:'0',currentTax:'0',discounts:'0',shippingCharged:'0',currency:'GBP',
   lineItems:[{id:id+'-line',sku:'SAMPLE',quantity:1,gross:'100',net:'100'}],...extra};
}
export function memoryFixtures(w,now){
 const entry=(id,kind,subject,sourceKind,value,extra={})=>({id,workspaceId:w,kind,subject,sourceKind,sourceRef:'proof-'+id,
   observedAt:now-10000,receivedAt:now-9000,expiresAt:null,supersedes:null,certainty:'verified',value,...extra});
 const order={provider:'shopify',account:'synthetic-store',orderId:'paid-order',transactionId:'payment-one',mode:'live',status:'captured',amountPence:3439,currency:'GBP',paidAt:now-20000};
 const paid=entry('payment','payment','sale-one','verified_payment_read',order);
 const test=entry('test-payment','payment','test-sale','verified_payment_read',{...order,orderId:'test-order',transactionId:'test-transaction',mode:'test'});
 const click=entry('click','attribution','sale-one','click_correlation',{provider:order.provider,account:order.account,orderId:order.orderId,transactionId:order.transactionId,actionId:'synthetic-campaign',actionAt:now-30000,linkedAt:now-10000});
 const promise=entry('promise','promise','dispatch-one','verified_owner_commitment',{orderRef:'SAMPLE-PARCEL',owner:'Dispatch-owner',dueAt:now+3600000});
 const label=entry('label-old','label','dispatch-one','verified_paid_booking',{orderRef:'SAMPLE-PARCEL',booking:'old-label',bookedAt:now-9000},{observedAt:now-9000});
 const labelNew=entry('label-current','label','dispatch-one','verified_paid_booking',{...label.value,booking:'current-label',bookedAt:now-8000},{observedAt:now-8000,receivedAt:now-8000,supersedes:label.id});
 const oldScan=entry('old-scan','handover','dispatch-one','verified_carrier_tracking',{orderRef:'SAMPLE-PARCEL',booking:'old-label',stage:'drop_off_scanned'},{observedAt:now-7000,receivedAt:now-7000});
 const scan=entry('current-scan','handover','dispatch-one','verified_carrier_tracking',{...oldScan.value,booking:'current-label'},{observedAt:now-6000,receivedAt:now-6000,supersedes:oldScan.id});
 const stock=(id,sku,sourceKind,value,extra={})=>entry(id,'stock',sku+':warehouse',sourceKind,{sku,locationId:'warehouse',sourceKind,...value},extra);
 const threshold=stock('threshold','GM-TEST','confirmed_owner_rule',{authorRole:'owner',quantity:100,unit:'each'});
 const corrected=stock('threshold-corrected','GM-TEST','confirmed_owner_rule',{...threshold.value,quantity:20},{observedAt:now-8000,receivedAt:now-8000,supersedes:threshold.id});
 const physical=stock('physical','GM-TEST','verified_count',{quantity:60,unit:'each',inventoryBasis:'physical_available',coverage:'exact_item_and_location'});
 const hold=stock('hold','GM-TEST','confirmed_owner_supplier_decision',{authorRole:'owner',assignee:'Buyer',dueAt:now,status:'hold'});
 const virtualRule=stock('virtual-rule','VIRTUAL-TEST','confirmed_owner_rule',{authorRole:'owner',quantity:100,unit:'each'});
 const virtual=stock('virtual','VIRTUAL-TEST','verified_count',{quantity:1,unit:'pack',inventoryBasis:'storefront_allocation',coverage:'exact_item_and_location'});
 const staleRule=stock('stale-rule','STALE-TEST','confirmed_owner_rule',{authorRole:'owner',quantity:100,unit:'each'});
 const stale=stock('stale-count','STALE-TEST','verified_count',{...physical.value,sku:'STALE-TEST'},{observedAt:now-90000000,receivedAt:now-1000});
 const rule=entry('shipping-rule','rule','shipping-review','verified_owner_decision',{code:'review_shipping',owner:'Operations-owner',dueAt:now-1000});
 return {entry,paid,test,click,promise,label,labelNew,oldScan,scan,threshold,corrected,physical,hold,virtualRule,virtual,staleRule,stale,rule,
   initial:[paid,test,click,promise,label,labelNew,oldScan,threshold,corrected,physical,hold,virtualRule,virtual,staleRule,stale,rule]};
}

// Bounded normalized receipt fixtures. These are explicitly synthetic contract
// inputs, not retained-order statuses or evidence of live provider acceptance.
export function paymentReceiptFixtures(workspaceId,now){
 const source={kind:'local_synthetic_payment_fixture',workspaceId,provider:'shopify',account:'synthetic-store',observedAt:now};
 const paid={id:'capture-receipt',workspaceId,provider:'shopify',account:source.account,orderId:'paid-order',transactionId:'payment-one',
  kind:'capture',status:'succeeded',test:false,amountPence:3439,currency:'GBP',occurredAt:now-20000};
 const test={...paid,id:'test-capture-receipt',orderId:'test-order',transactionId:'test-transaction',test:true};
 const refund={...paid,id:'refund-receipt',transactionId:'refund-one',kind:'refund',captureTransactionId:paid.transactionId,occurredAt:now-1000};
 const batch=(receipts=[paid,test],observedAt=now)=>({schema:'business-memory-synthetic-payment-receipts/v1',workspaceId,
  source:{...source,observedAt},receipts:structuredClone(receipts)});
 return {paid,test,refund,batch};
}
export function carrierReceiptFixture(workspaceId,now,{old=false,capturedAt=now}={}){
 const provider='parcel2go',account='synthetic-carrier',booking=old?'old-label':'current-label',trackingRef=old?'old-tracking':'current-tracking';
 return {mode:'synthetic-carrier-receipt/v1',workspaceId,provider,account,capturedAt,
  booking:{orderRef:'SAMPLE-PARCEL',booking,bookedAt:now-(old?9000:8000),trackingRef,status:'active'},
  events:[{id:old?'old-scan-receipt':'current-scan-receipt',workspaceId,provider,account,orderRef:'SAMPLE-PARCEL',booking,trackingRef,
   observedAt:now-(old?7000:6000),stage:'drop_off_scanned',proofRef:old?'synthetic-old-scan-proof':'synthetic-current-scan-proof'}]};
}

export async function reviewedReconciliationFixture({journal, session, observedAt, correctedAt}) {
  const {workspaceId} = session;
  const env = {NODE_ENV: 'test', SAAS_STATE_FILE: journal};
  const store = createStore(env);
  const memory = createLocalBusinessMemory({store, env, schedulerEnabled: false, agentOpsEnabled: false});
  const state = seedWorkspaceState({}, {workspaceId, userId: session.userId, email: 'owner@example.test', passwordHash: 'fixture'});
  await store.save(workspaceId, state);
  const {promise, label, labelNew} = memoryFixtures(workspaceId, observedAt);
  for (const entry of [promise, label, labelNew]) await memory.append(session, entry, observedAt);
  const {paid, refund, batch} = paymentReceiptFixtures(workspaceId, observedAt);
  const cancelled = carrierReceiptFixture(workspaceId, observedAt);
  cancelled.booking.status = 'cancelled';
  await memory.captureSyntheticSourceEvidence(session, {
    payment: issueSyntheticPaymentReceiptBatch(batch([paid, refund])),
    carrier: {receipt: createSyntheticMemoryCarrierReceipt(cancelled), subject: 'dispatch-one',
      provider: cancelled.provider, account: cancelled.account, trackingRef: cancelled.booking.trackingRef}
  }, observedAt);
  for (const domain of ['payment', 'carrier']) {
    const candidate = (await memory.read(session, observedAt)).reconciliation.candidates.find(item => item.domain === domain);
    await memory.proposeReconciliation(session, {sourceId: candidate.sourceId, version: candidate.version}, observedAt);
    const proposal = (await memory.read(session, observedAt)).reconciliation.items.find(item => item.domain === domain);
    await memory.reviewReconciliation(session, {proposalId: proposal.id, version: proposal.version}, observedAt);
  }
  const correctedPayment = issueSyntheticPaymentReceiptBatch(batch([paid], correctedAt));
  const correctedBooking = carrierReceiptFixture(workspaceId, observedAt, {capturedAt: correctedAt});
  correctedBooking.events[0].observedAt = correctedAt - 1;
  const correctedCarrier = createSyntheticMemoryCarrierReceipt(correctedBooking);
  const digests = {payment: inspectSyntheticPaymentReceipts(workspaceId, correctedPayment, correctedAt).snapshotDigest,
    carrier: correctedCarrier.reference};
  const {businessMemory} = await store.get(workspaceId);
  const proposals = (await memory.read(session, observedAt)).reconciliation.items;
  return {businessMemory, proposals, digests};
}
