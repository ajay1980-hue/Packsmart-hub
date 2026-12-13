// Reads the existing retained-order contract. It never calls a provider and
// never promotes normalized PAID/FULFILLED fields to payment/carrier proof.
import {createHash} from 'node:crypto';
import {inspectImportedOrderEvidence} from './imported-order-evidence.mjs';

export const MEMORY_ORDER_SOURCE_LIMIT = 100;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const sha=value=>digest(canonical(value));
const collection=workspaceId=>sha([workspaceId,'shopify','retained-collection']);
const descriptor=value=>({subject:value.identity===value.collection?'shopify-source-review':'shopify:'+value.identity,
  sourceRef:'retained:'+sha(value),value});

export function inspectMemoryOrderSource(state,workspaceId,now){
  const identity=collection(workspaceId);
  const result=(availability,reason,rows=[])=>({complete:availability==='available',observations:[descriptor({
    provider:'shopify',identity,collection:identity,availability,reason}),...rows]});
  // Check the whole collection bound before examining a prefix; a conflicting
  // duplicate or tenant marker in an unscanned tail must not be ignored.
  if(!Array.isArray(state.orders))return result('unavailable','collection_missing');
  if(state.orders.length>MEMORY_ORDER_SOURCE_LIMIT)return result('unavailable','collection_limit');
  const {evidence,rows}=inspectImportedOrderEvidence(state,{workspaceId,providers:['shopify'],
    period:{startAt:'1970-01-01T00:00:00.000Z',endAt:new Date(now+1).toISOString()}});
  if(!evidence.completeness.retainedCohortComplete||['outsidePeriodOrders','invalidLineScopeOrders','scopeTaintedIdentities',
    'invalidLineOrders','invalidScopeRows','unscannedLineOrders'].some(k=>evidence.counts[k]>0))
    return result('unavailable','collection_unresolved');
  const observations=rows.map(row=>{
    const source=row.sourceObservation,order=row.order;
    // Only bounded source references and normalized, customer-free facts enter
    // the fingerprint. Amounts affect change detection but are never published.
    const sourceRef=typeof order.sourceReadRef==='string'&&/^sor[123]:[a-f0-9]{64}$/.test(order.sourceReadRef)?order.sourceReadRef:null;
    const manifest=source.manifestStatus==='retained'?state.channelData?.shopify?.orderReads?.manifests?.[sourceRef]:null;
    const captured=manifest?Date.parse(manifest.finishedAt):NaN;
    const sourceCapturedAt=Number.isSafeInteger(captured)&&captured>=0&&captured<=now?captured:null;
    const value={provider:'shopify',identity:row.identityHash,collection:identity,availability:'retained',
      financialStatus:row.financialStatus,fulfillmentStatus:row.fulfillmentStatus,cancelled:row.cancelled?'yes':'no',
      sourceFormat:source.format,manifestStatus:source.manifestStatus,
      reason:'payment_test_and_carrier_unverified',
      sourceDigest:sha([sourceRef,sourceCapturedAt,row.recordedAmounts]),
      ...(sourceCapturedAt===null?{}:{sourceCapturedAt})};
    return descriptor(value);
  });
  return result('available','retained_snapshot_only',observations);
}

export function missingMemoryOrderObservation(previous,complete){
  return descriptor({...previous.value,availability:complete?'missing':'unavailable',
    reason:complete?'record_not_retained':'collection_unresolved'});
}

export function memoryOrderReviewReason(row,now){
  const v=row.value;
  if(v.identity===v.collection)return v.availability==='available'?null:
    'Check the retained Shopify source: '+v.reason+'. No partial snapshot has been accepted; payment, test-order and dispatch evidence remain unverified.';
  if(v.availability!=='retained')return v.availability==='missing'?
    'The previously observed order is absent from this retained snapshot. Check its source; absence does not prove cancellation, refund or completion.':
    'The retained order source is unavailable or conflicting. Check it before using the earlier observation.';
  const freshness=v.sourceCapturedAt===undefined?'Source observation time is unverified.':now-v.sourceCapturedAt>=86400000?
    'Source metadata is over 24 hours old; check current evidence.':'A retained read descriptor is present; it does not authenticate a payment.';
  const status=v.cancelled==='yes'?'Recorded cancellation needs checking; it does not prove a refund.':
    ['REFUNDED','PARTIALLY_REFUNDED'].includes(v.financialStatus)?'Recorded refund status needs the matching refund and payment receipts.':
    'Verify the payment capture and test-order flag before counting this order as a genuine paid sale.';
  return status+' '+freshness+' Recorded '+v.fulfillmentStatus+' is not a matching carrier scan; attribution remains unverified.';
}
