// Explicit synthetic receipt qualification for the local rehearsal only.
// This module is not a provider authenticator or a live payment receipt issuer.
// Retained order statuses and caller JSON cannot manufacture this capability.
import {createHash} from 'node:crypto';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {classifyMarketingOrderEvidence} from './marketing-order-evidence.mjs';

export const MEMORY_PAYMENT_RECEIPT_LIMIT=100;
export const MEMORY_PAYMENT_SOURCE_TTL_MS=86400000;
const batches=new WeakMap();
const maxTime=253402300799999;
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<maxTime;
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const canonical=x=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const sha=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const sourceKeys=['kind','workspaceId','provider','account','observedAt'];
const receiptKeys=['id','workspaceId','provider','account','orderId','transactionId','kind','status','test','amountPence','currency','occurredAt'];
const primitive=x=>typeof x==='string'?x.length<=120:typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x);
const receiptShape=r=>exact(r,r?.kind==='refund'?[...receiptKeys,'captureTransactionId']:receiptKeys)&&Object.values(r).every(primitive);

// Trusted test composition must explicitly issue a synthetic batch. Keep no
// extra customer fields, raw provider payload, credential or unknown nested data.
// Invalid bounded shapes retain only an error and a safe source descriptor so
// an unavailable new snapshot can invalidate earlier local qualifications.
export function issueSyntheticPaymentReceiptBatch(snapshot){
  const batch=Object.freeze({schema:'business-memory-synthetic-payment-batch/v1'});
  const source=exact(snapshot?.source,sourceKeys)&&Object.values(snapshot.source).every(primitive)?structuredClone(snapshot.source):null;
  const binding={workspaceId:key(snapshot?.workspaceId)?snapshot.workspaceId:null,source};
  let error=null;
  if(!exact(snapshot,['schema','workspaceId','source','receipts'])||snapshot.schema!=='business-memory-synthetic-payment-receipts/v1'||!source)
    error='source_shape_invalid';
  else if(!Array.isArray(snapshot.receipts))error='collection_missing';
  else if(snapshot.receipts.length>MEMORY_PAYMENT_RECEIPT_LIMIT)error='collection_limit';
  else if(!snapshot.receipts.every(receiptShape))error='receipt_shape_invalid';
  batches.set(batch,error?{...binding,error}:structuredClone(snapshot));
  return batch;
}

export function inspectSyntheticPaymentReceipts(workspaceId,batch,now){
  const snapshot=object(batch)?batches.get(batch):null,source=snapshot?.source;
  const result={schema:'business-memory-payment-source/v1',qualification:'synthetic_only',productionReady:false,
    externalWrites:false,scopeValid:false,complete:false,reason:'source_unavailable',collection:null,
    sourceObservedAt:null,expiresAt:null,snapshotDigest:null,provider:null,account:null,payments:[],summary:null};
  if(!key(workspaceId)||!time(now)||!snapshot||snapshot.workspaceId!==workspaceId||
    !source||source.kind!=='local_synthetic_payment_fixture'||source.workspaceId!==workspaceId||
    !evidenceInWorkspace(source,workspaceId)||source.provider!=='shopify'||!key(source.account)||
    !time(source.observedAt)||source.observedAt>now||source.observedAt>=maxTime-MEMORY_PAYMENT_SOURCE_TTL_MS)return result;
  result.scopeValid=true;
  result.provider=source.provider;
  result.account=source.account;
  result.collection=sha([workspaceId,source.provider,source.account,'synthetic-payment-receipts']);
  result.sourceObservedAt=source.observedAt;
  result.expiresAt=source.observedAt+MEMORY_PAYMENT_SOURCE_TTL_MS;
  result.snapshotDigest=sha(snapshot.error?[source,snapshot.error]:[source,[...new Set(snapshot.receipts.map(r=>JSON.stringify(canonical(r))))].sort()]);
  const unavailable=reason=>({...result,reason});
  if(snapshot.error)return unavailable(snapshot.error);
  if(now>=result.expiresAt)return unavailable('source_stale');

  const byId=new Map(),byTransaction=new Map(),orders=new Map();
  const transactionVector=r=>[r.orderId,r.kind,r.status,r.test,r.amountPence,r.currency,r.occurredAt,r.captureTransactionId??null];
  for(const row of snapshot.receipts){
    if(row.workspaceId!==workspaceId||!evidenceInWorkspace(row,workspaceId)||row.provider!==source.provider||row.account!==source.account||
      ![row.id,row.orderId,row.transactionId].every(key)||!['capture','refund'].includes(row.kind)||
      !['succeeded','pending','failed'].includes(row.status)||typeof row.test!=='boolean'||
      !Number.isSafeInteger(row.amountPence)||row.amountPence<0||!/^[A-Z]{3}$/.test(row.currency)||
      !time(row.occurredAt)||row.occurredAt>source.observedAt||
      row.kind==='refund'&&(!key(row.captureTransactionId)||row.amountPence===0))return unavailable('receipt_invalid');
    const fingerprint=sha(row),existingId=byId.get(row.id);
    if(existingId&&existingId!==fingerprint)return unavailable('receipt_id_conflict');
    byId.set(row.id,fingerprint);
    const tx=byTransaction.get(row.transactionId),vector=sha(transactionVector(row));
    if(tx){if(tx.vector!==vector)return unavailable('transaction_conflict');continue;}
    byTransaction.set(row.transactionId,{vector,row});
    if(!orders.has(row.orderId))orders.set(row.orderId,[]);
    orders.get(row.orderId).push(row);
  }

  const payments=[];
  for(const [orderId,rows] of [...orders].sort(([a],[b])=>a.localeCompare(b))){
    const captures=rows.filter(r=>r.kind==='capture'),refunds=rows.filter(r=>r.kind==='refund');
    // Split captures and absent captures need a stronger reconciliation contract.
    if(captures.length!==1)return unavailable(captures.length?'multiple_captures':'capture_missing');
    const capture=captures[0];
    if(refunds.some(r=>r.captureTransactionId!==capture.transactionId||r.currency!==capture.currency||r.test!==capture.test||
      r.occurredAt<capture.occurredAt)||refunds.length&&capture.status!=='succeeded')return unavailable('refund_binding_invalid');
    let refunded=0;
    for(const refund of refunds.filter(r=>r.status==='succeeded')){
      refunded+=refund.amountPence;
      if(!Number.isSafeInteger(refunded)||refunded>capture.amountPence)return unavailable('refund_amount_conflict');
    }
    const pendingRefund=refunds.some(r=>r.status==='pending');
    const status=pendingRefund?'refund_pending':refunded===capture.amountPence&&refunded>0?'refunded':refunded>0?'partially_refunded':
      capture.status==='succeeded'?'captured':capture.status;
    const qualifies=status==='captured'&&(capture.test||capture.amountPence>0);
    const identity=sha([workspaceId,source.provider,source.account,orderId]);
    const value={provider:source.provider,account:source.account,orderId,transactionId:capture.transactionId,
      mode:capture.test?'test':'live',status,amountPence:capture.amountPence,currency:capture.currency,paidAt:capture.occurredAt};
    const sourceRef='synthetic-payment:'+sha([workspaceId,source.provider,source.account,rows.map(transactionVector).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
    payments.push({identity,subject:'payment:'+identity,sourceRef,certainty:qualifies?'verified':'uncertain',
      reason:qualifies?(capture.test?'synthetic_test_excluded':'synthetic_capture_qualified'):status==='captured'?'zero_capture':status,value});
  }
  const summary=classifyMarketingOrderEvidence(workspaceId,{schema:'marketing-order-memory/v1',workspaceId,recorded:[],links:[],
    orders:payments.map(p=>({...p.value,workspaceId,source:'verified_payment_read',paymentRef:p.sourceRef}))},now);
  return {...result,complete:true,reason:'synthetic_snapshot_only',payments,summary};
}
