// Local qualification of one journal inside the existing FileStore workspace.
// No provider ingestion, production issuer, provider calls or execution permissions.
import {createHash} from 'node:crypto';
import {isMemoryRehearsalStore} from './store.mjs';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {recordWork} from './events.mjs';
import {planStockFromSources} from './business-memory-stock-sources.mjs';
import {classifyMarketingOrderEvidence} from './marketing-order-evidence.mjs';
import {inspectMemoryOrderSource,missingMemoryOrderObservation,memoryOrderReviewReason} from './business-memory-order-source.mjs';
import {inspectSyntheticPaymentReceipts,MEMORY_PAYMENT_SOURCE_TTL_MS} from './business-memory-payment-source.mjs';
import {inspectMemoryCarrierReceipt} from './business-memory-carrier-source.mjs';
import {inspectSyntheticMemoryReconciliationReceipt} from './business-memory-reconciliation-source.mjs';
import {inspectSyntheticProtectedStagingQualification} from './business-memory-reconciliation-staging.mjs';
import {isAdapterIssuedStagingQualification,assertProtectedStagingCommitPermit} from './business-memory-reconciliation-staging-adapter.mjs';

const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8.64e15;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,names)=>x&&typeof x==='object'&&!Array.isArray(x)&&
  Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const auditFor=(session,operation,targetId,targetVersion)=>({actorUserId:session.userId,actorRole:'owner',
  sessionVersion:session.sessionVersion,operation,targetId,targetVersion});
const reconciliationKinds=new Set(['reconciliation_proposal','reconciliation_review','reconciliation_resolution']);
const reconciliationLimit=100;
const reconciliationResolutionBaseFields=['proposalId','proposalVersion','domain','collection','sourceObservedAt','snapshotDigest','coverageDigest'];
const reconciliationResolutionQualificationFields=['qualificationKind','qualificationDigest','releaseCommit'];
const fields={
  stock:['sku','locationId','sourceKind','authorRole','quantity','unit','inventoryBasis','coverage','assignee','dueAt','status'],
  payment:['provider','account','orderId','transactionId','mode','status','amountPence','currency','paidAt'],
  attribution:['provider','account','orderId','transactionId','actionId','actionAt','linkedAt'],
  promise:['orderRef','owner','dueAt'],
  label:['orderRef','booking','bookedAt'],
  handover:['orderRef','booking','stage'],
  rule:['code','owner','dueAt'],
  prompt:['actionId','version','urgency'],
  order_observation:['provider','identity','collection','availability','reason','financialStatus','fulfillmentStatus','cancelled','sourceFormat','manifestStatus','sourceCapturedAt','sourceDigest'],
  receipt_observation:['domain','provider','account','collection','availability','reason'],
  reconciliation_proposal:['sourceId','sourceVersion','domain','collection'],
  reconciliation_review:['proposalId','proposalVersion'],
  reconciliation_resolution:[...reconciliationResolutionBaseFields,...reconciliationResolutionQualificationFields]
};
const sources={stock:['confirmed_owner_rule','verified_count','confirmed_owner_supplier_decision'],
  payment:['verified_payment_read'],attribution:['verified_order_action_receipt','click_correlation'],
  promise:['verified_owner_commitment'],label:['verified_paid_booking'],handover:['verified_carrier_tracking'],
  rule:['verified_owner_decision'],prompt:['local_prompt_acknowledgement'],order_observation:['retained_order_snapshot'],
  receipt_observation:['local_synthetic_receipt_read'],reconciliation_proposal:['local_reconciliation_proposal'],
  reconciliation_review:['local_reconciliation_review'],reconciliation_resolution:['local_synthetic_reconciliation']};
const empty=()=>({schema:'runvara-business-memory/v1',entries:[]});
function journal(state){
  const j=state.businessMemory??empty();
  if(j.schema!=='runvara-business-memory/v1'||!Array.isArray(j.entries)||j.entries.length>2000) fail('MEMORY_UNAVAILABLE');
  return j;
}
function owner(state,session){
  if(!state||!session||state.workspace.id!==session.workspaceId||!evidenceInWorkspace(state,session.workspaceId)) fail('MEMORY_SCOPE_DENIED');
  const matches=state.users.filter(u=>u.id===session.userId);
  const u=matches[0];
  if(matches.length!==1||u.role!=='owner'||u.active!==true||u.passwordChangeRequired||u.sessionVersion!==session.sessionVersion) fail('MEMORY_OWNER_REQUIRED');
}
function validate(row,w,now){
  const allowed=['id','workspaceId','kind','subject','observedAt','receivedAt','expiresAt','supersedes','certainty','sourceRef','sourceKind','value','audit','sourceEvidence'];
  if(!row||Object.keys(row).some(k=>!allowed.includes(k))||row.workspaceId!==w||!evidenceInWorkspace(row,w)||
    ![row.id,row.subject,row.sourceRef].every(key)||!Object.hasOwn(fields,row.kind)||!sources[row.kind].includes(row.sourceKind)||
    !time(now)||!time(row.observedAt)||!time(row.receivedAt)||row.observedAt>row.receivedAt||row.receivedAt>now||
    !(row.expiresAt===null||time(row.expiresAt)&&row.expiresAt>row.observedAt)||
    !(row.supersedes===null||key(row.supersedes))||!['verified','uncertain'].includes(row.certainty)||
    !row.value||Array.isArray(row.value)||Object.keys(row.value).some(k=>!fields[row.kind].includes(k))) fail('MEMORY_RECORD_INVALID');
  // Structured identifiers and numbers only: never retain inbox text or secrets.
  for(const [k,v] of Object.entries(row.value)) if(typeof v==='string'?!key(v):!Number.isSafeInteger(v)||v<0) fail('MEMORY_VALUE_INVALID');
  const v=row.value;
  const numeric=new Set(['quantity','dueAt','bookedAt','paidAt','actionAt','linkedAt','amountPence','sourceCapturedAt','sourceObservedAt']);
  for(const [name,value] of Object.entries(v)) {
    if(numeric.has(name)?!Number.isSafeInteger(value):!key(value)) fail('MEMORY_VALUE_INVALID');
    if(name.endsWith('At')&&!time(value)) fail('MEMORY_VALUE_INVALID');
  }
  const required={stock:['sku','locationId','sourceKind'],payment:['provider','account','orderId','transactionId','mode','status','amountPence','currency','paidAt'],
    attribution:['provider','account','orderId','transactionId','actionId','actionAt','linkedAt'],promise:['orderRef','owner','dueAt'],
    label:['orderRef','booking','bookedAt'],handover:['orderRef','booking','stage'],rule:['code','owner','dueAt'],prompt:['actionId','version','urgency'],
    order_observation:['provider','identity','collection','availability','reason'],receipt_observation:['domain','provider','account','collection','availability','reason'],
    reconciliation_proposal:fields.reconciliation_proposal,reconciliation_review:fields.reconciliation_review,
    reconciliation_resolution:reconciliationResolutionBaseFields};
  if(required[row.kind].some(k=>!Object.hasOwn(v,k))) fail('MEMORY_VALUE_INVALID');
  if(row.kind==='stock'&&(v.sourceKind!==row.sourceKind||row.subject!==v.sku+':'+v.locationId)) fail('MEMORY_VALUE_INVALID');
  if(row.kind==='promise'&&(!time(v.dueAt)||v.dueAt<row.observedAt)||row.kind==='label'&&(!time(v.bookedAt)||v.bookedAt>row.observedAt)) fail('MEMORY_VALUE_INVALID');
  if(row.kind==='payment'&&(!time(v.paidAt)||v.paidAt>row.observedAt)||row.kind==='attribution'&&(!time(v.actionAt)||!time(v.linkedAt)||v.actionAt>v.linkedAt||v.linkedAt>row.observedAt)) fail('MEMORY_VALUE_INVALID');
  if(row.kind==='rule'&&!['review_shipping','review_pricing','review_process'].includes(v.code)) fail('MEMORY_VALUE_INVALID');
  if(row.audit!==undefined){
    const a=row.audit;
    if(!exact(a,['actorUserId','actorRole','sessionVersion','operation','targetId','targetVersion'])||
      !key(a.actorUserId)||a.actorRole!=='owner'||!Number.isSafeInteger(a.sessionVersion)||a.sessionVersion<0||
      !key(a.targetId)||!digest(a.targetVersion)||
      row.certainty!=='verified'||row.observedAt!==row.receivedAt||
      !(row.kind==='rule'&&a.operation==='correct_rule'&&a.targetId===row.supersedes&&row.sourceRef==='local-owner-correction'||
        row.kind==='prompt'&&a.operation==='acknowledge'&&a.targetId===v.actionId&&a.targetVersion===v.version&&
        row.subject===v.actionId&&row.sourceRef==='local-owner-review'&&row.expiresAt===null&&row.supersedes===null||
        row.kind==='reconciliation_proposal'&&a.operation==='propose_reconciliation'&&a.targetId===v.sourceId&&a.targetVersion===v.sourceVersion||
        row.kind==='reconciliation_review'&&a.operation==='review_reconciliation'&&a.targetId===v.proposalId&&a.targetVersion===v.proposalVersion||
        row.kind==='reconciliation_resolution'&&a.operation==='apply_reconciliation'&&a.targetId===v.proposalId&&a.targetVersion===v.proposalVersion))fail('MEMORY_AUDIT_INVALID');
  }
  const qualificationFields=row.kind==='reconciliation_resolution'?
    reconciliationResolutionQualificationFields.filter(field=>Object.hasOwn(v,field)):[];
  if(reconciliationKinds.has(row.kind)&&(!row.audit||row.expiresAt!==null||row.supersedes!==null||row.sourceEvidence!==undefined||
    row.kind==='reconciliation_proposal'&&(!digest(v.sourceVersion)||!digest(v.collection)||!['payment','carrier'].includes(v.domain)||
      row.subject!==row.id||row.sourceRef!=='local-reconciliation-proposal')||
    row.kind==='reconciliation_review'&&(!digest(v.proposalVersion)||row.subject!==v.proposalId||row.sourceRef!=='local-reconciliation-review')||
    row.kind==='reconciliation_resolution'&&(!digest(v.proposalVersion)||!digest(v.collection)||!digest(v.snapshotDigest)||
      !digest(v.coverageDigest)||!time(v.sourceObservedAt)||
      qualificationFields.length!==0&&(qualificationFields.length!==reconciliationResolutionQualificationFields.length||
        !digest(v.qualificationDigest)||v.qualificationKind!=='synthetic_protected_staging'||!/^[a-f0-9]{40}$/.test(v.releaseCommit))||
      !['payment','carrier'].includes(v.domain)||row.subject!==v.proposalId||
      !/^synthetic-reconciliation:[a-f0-9]{64}$/.test(row.sourceRef))))
    fail('MEMORY_RECONCILIATION_INVALID');
  if(row.kind==='order_observation'&&(row.certainty!=='uncertain'||v.provider!=='shopify'||
    ![v.identity,v.collection].every(x=>/^[a-f0-9]{64}$/.test(x))||
    row.subject!==(v.identity===v.collection?'shopify-source-review':'shopify:'+v.identity)||
    !['available','retained','missing','unavailable'].includes(v.availability)||
    v.sourceCapturedAt!==undefined&&v.sourceCapturedAt>row.observedAt))fail('MEMORY_VALUE_INVALID');
  if(row.sourceEvidence!==undefined){
    const s=row.sourceEvidence;
    if(!s||typeof s!=='object'||Array.isArray(s))fail('MEMORY_SOURCE_INVALID');
    const evidenceFields=['qualification','domain','provider','account','collection','identity','sourceObservedAt','snapshotDigest','binding'];
    if(Object.hasOwn(s,'eventObservedAt'))evidenceFields.push('eventObservedAt');
    if(!exact(s,evidenceFields)||
      s.qualification!=='synthetic_only'||!['payment','carrier'].includes(s.domain)||
      ![s.provider,s.account].every(key)||![s.collection,s.identity,s.snapshotDigest,s.binding].every(digest)||
      !time(s.sourceObservedAt)||s.sourceObservedAt>row.observedAt||
      !['payment','handover','receipt_observation'].includes(row.kind)||
      row.kind==='payment'&&(s.domain!=='payment'||s.provider!==v.provider||s.account!==v.account)||
      row.kind==='handover'&&s.domain!=='carrier'||
      s.eventObservedAt!==undefined&&(s.domain!=='carrier'||row.kind!=='handover'||!time(s.eventObservedAt)||s.eventObservedAt>s.sourceObservedAt)||
      row.kind==='handover'&&row.certainty==='verified'&&s.eventObservedAt===undefined)fail('MEMORY_SOURCE_INVALID');
    if(row.certainty==='verified'&&row.expiresAt!==Math.min(s.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS,253402300799998))fail('MEMORY_SOURCE_INVALID');
  }
  if(row.kind==='receipt_observation'&&(!row.sourceEvidence||row.sourceEvidence.domain!==v.domain||
    row.sourceEvidence.provider!==v.provider||row.sourceEvidence.account!==v.account||row.sourceEvidence.collection!==v.collection||
    !['available','unavailable','missing'].includes(v.availability)))fail('MEMORY_SOURCE_INVALID');
  if(Buffer.byteLength(JSON.stringify(row))>4096) fail('MEMORY_RECORD_TOO_LARGE');
  return structuredClone(row);
}
const topic=r=>JSON.stringify([r.kind,r.subject,r.kind==='stock'?r.sourceKind:null]);
function historySummary(row){
  const v=row.value;
  if(row.kind==='stock'){
    if(row.sourceKind==='confirmed_owner_rule')return `Reorder threshold: ${v.quantity??'unknown'} ${v.unit??'units unknown'}.`;
    if(row.sourceKind==='confirmed_owner_supplier_decision')return `Supplier decision: ${v.status??'unknown'}; owner: ${v.assignee??'unassigned'}.`;
    return `Stock observation: ${v.quantity??'unknown'} ${v.unit??'units unknown'}; basis: ${v.inventoryBasis??'unknown'}.`;
  }
  if(row.kind==='rule')return ({review_shipping:'Review shipping',review_pricing:'Review pricing',review_process:'Review operating process'})[v.code]+`; owner: ${v.owner}.`;
  if(row.kind==='promise')return `Dispatch commitment: ${v.orderRef}; owner: ${v.owner}.`;
  if(row.kind==='label')return `Paid booking: ${v.booking}; handover still needs carrier evidence.`;
  if(row.kind==='handover')return `Carrier evidence: ${v.stage}; booking: ${v.booking}.`+
    (row.sourceEvidence?.eventObservedAt!==undefined?` Scan observed: ${new Date(row.sourceEvidence.eventObservedAt).toISOString()}.`:'');
  if(row.kind==='payment')return `Payment observation: ${v.mode}, ${v.status}; order: ${v.orderId}.`;
  if(row.kind==='attribution')return `Order/action association: ${v.actionId}; not evidence of causation.`;
  if(row.kind==='order_observation')return `Retained Shopify observation: ${v.availability}; ${v.financialStatus??v.reason}. Payment, test status and carrier handover remain unverified.`;
  if(row.kind==='receipt_observation')return `Synthetic ${v.domain} receipt source: ${v.availability}; ${v.reason}. Production binding remains unverified.`;
  if(row.kind==='reconciliation_proposal')return `Synthetic ${v.domain} evidence review proposed. Source verification and approval remain unchanged.`;
  if(row.kind==='reconciliation_review')return 'Evidence review recorded; no source verification, permission or completion was granted.';
  if(row.kind==='reconciliation_resolution')return v.qualificationKind==='synthetic_protected_staging'?
    `Synthetic ${v.domain} reconciliation bound to independently qualified protected-staging metadata and one fresh source snapshot; production authority remains unverified.`:
    `Legacy synthetic ${v.domain} reconciliation bound to one fresh source snapshot; protected-staging and production authority remain unverified.`;
  return '';
}
function correctionValid(row,old){
  if(!old||topic(old)!==topic(row)||old.observedAt>row.observedAt||
    old.observedAt===row.observedAt&&!(old.sourceEvidence&&row.sourceEvidence))return false;
  const stable=['payment','attribution'].includes(row.kind)?['provider','account','orderId']:['promise','label','handover'].includes(row.kind)?['orderRef']:[];
  return stable.every(k=>old.value[k]===row.value[k]);
}
function resolution(rows,now){
  if(!rows.length)return {status:'missing',rows:[]};
  const superseded=new Set(rows.map(r=>r.supersedes).filter(Boolean));
  const heads=rows.filter(r=>!superseded.has(r.id));
  if(heads.length!==1)return {status:'conflict',rows:heads};
  const head=heads[0];
  return {status:head.certainty!=='verified'?'uncertain':head.expiresAt!==null&&head.expiresAt<=now||
    head.kind==='stock'&&head.sourceKind==='verified_count'&&now-head.observedAt>86400000?'stale':'current',rows:heads,head};
}
// Only an explicit replacement for this order retires a different booking.
// Resolve scan heads first so dropping a retired one cannot revive its predecessor.
function applicableCarrierScans(scan, label, ids, now) {
  if (!label?.supersedes || !scan.rows.length) return scan;
  const retired = new Set();
  for (let old = ids.get(label.supersedes); old; old = ids.get(old.supersedes)) {
    if (old.certainty === 'verified' && old.value.orderRef === label.value.orderRef &&
        old.value.booking !== label.value.booking) retired.add(old.value.booking);
  }
  const relevant = scan.rows.filter(row =>
    row.certainty !== 'verified' || row.value.orderRef !== label.value.orderRef || !retired.has(row.value.booking));
  return relevant.length === scan.rows.length ? scan : resolution(relevant, now);
}

// A normalized carrier receipt was verified against the booking in the journal
// when it was captured. Checking the scan time alone cannot establish that an
// amended booking was the one the carrier read.
function sameBooking(a, b) {
  return a.value.orderRef === b.value.orderRef && a.value.booking === b.value.booking &&
    a.value.bookedAt === b.value.bookedAt;
}

function retainsBookingBasis(scan, label, labels, positions, ids) {
  const captured = positions.get(scan.id);
  if (!scan.sourceEvidence) {
    // Legacy rows can arrive before their first paid label. A later explicit
    // material correction, however, needs a fresh scan for the amended job.
    return labels.every(row => {
      const predecessor = ids.get(row.supersedes);
      if (!predecessor || sameBooking(predecessor,row) && predecessor.certainty === row.certainty) return true;
      return positions.get(row.id) < captured && row.observedAt <= scan.observedAt;
    });
  }
  const earlier = labels.filter(row => positions.get(row.id) < captured);
  const basis = resolution(earlier, scan.observedAt);
  const matches = row => row.certainty === 'verified' && sameBooking(row,label);
  if (basis.status !== 'current' || basis.head.receivedAt > scan.observedAt || !matches(basis.head) ||
      labels.some(row => positions.get(row.id) >= captured && !matches(row))) return false;
  // On A → B → A, a fresh read can still report the physical event from the
  // first A. Only an event observed since reinstatement proves this dispatch.
  const eventAt = scan.sourceEvidence.eventObservedAt;
  if (eventAt === undefined) return true;
  let seenMatchingBooking = false, previousMatched = false;
  for (const row of earlier) {
    const matched = matches(row);
    if (matched && seenMatchingBooking && !previousMatched && eventAt < row.observedAt) return false;
    if (matched) seenMatchingBooking = true;
    previousMatched = matched;
  }
  return true;
}

function pairedCarrierIssue(promise, label, scan, receipt, positions, basisMatches) {
  const row = scan.head, observation = receipt?.head, source = row?.sourceEvidence;
  if (!label || !source || source.domain !== 'carrier' || !observation || !basisMatches ||
      positions.get(promise.id) >= positions.get(row.id) ||
      row.value.orderRef !== label.value.orderRef || row.value.booking !== label.value.booking) return null;
  const other = observation.sourceEvidence;
  if (other.identity !== source.collection || observation.value.collection !== source.collection ||
      ['domain','provider','account','collection','binding','sourceObservedAt','snapshotDigest'].some(k => other[k] !== source[k])) return null;
  const sameProblem = scan.status === 'uncertain' && receipt.status === 'uncertain' &&
    observation.value.availability === 'unavailable' && row.value.stage === observation.value.reason;
  const bothExpired = scan.status === 'stale' && receipt.status === 'stale' &&
    observation.value.availability === 'available' && observation.value.reason === 'matching_synthetic_carrier_scan';
  return sameProblem || bothExpired ? observation : null;
}

// Receipt reason codes are structured evidence. Use owner-facing descriptions
// from this list rather than displaying arbitrary text as an instruction.
function carrierIssueReason(reason, status) {
  if (status === 'stale') return 'The carrier receipt is stale. Check a fresh receipt for the current order and booking.';
  switch (reason) {
    case 'carrier_scan_missing':
      return 'The carrier receipt has no handover scan. Obtain a matching scan for the current order and booking.';
    case 'booking_cancelled': case 'carrier_cancelled':
      return 'The carrier receipt reports a cancellation. Reconcile the current booking before confirming dispatch.';
    case 'booking_refunded': case 'carrier_refunded':
      return 'The carrier receipt reports a refund. Reconcile the current booking before confirming dispatch.';
    case 'carrier_returned_to_sender': case 'carrier_delivery_failed':
      return 'The carrier receipt reports a return or failed delivery. Check the current parcel status with the matching tracking record.';
    case 'booking_negative_evidence_unreconciled':
      return 'An earlier carrier exception is unresolved. Reconcile it against the current booking and tracking record.';
    case 'current_booking_binding_mismatch': case 'carrier_event_binding_mismatch':
      return 'The carrier receipt does not match the current order, booking or tracking reference. Check the matching receipt.';
    case 'carrier_event_time_invalid': case 'receipt_time_invalid':
      return 'The carrier evidence has inconsistent times. Check the event against the booking time and receipt time.';
    case 'carrier_event_conflict': case 'carrier_stage_conflict': case 'source_snapshot_conflict':
      return 'The carrier records conflict. Reconcile the scans for the current booking before confirming dispatch.';
    case 'receipt_stale':
      return 'The carrier receipt is stale. Check a fresh receipt for the current order and booking.';
    default:
      return 'The carrier receipt leaves handover uncertain. Check a matching carrier scan for the current order and booking.';
  }
}


function recordDispatchTransition(state, row, label, now, replacedLabel) {
  const workspaceId=state.workspace.id;
  const id='memory-dispatch_'+hash([workspaceId,row.subject,row.value.orderRef]);
  const bookingRef=booking=>hash([id,booking.value.booking]);
  const previous=(state.workRecords??[]).find(record=>record.id===id);
  const status=replacedLabel?'IN PROGRESS':'COMPLETED';
  if(previous&&(previous.source!=='dispatch'||previous.workspaceId!==workspaceId))fail('MEMORY_DISPATCH_HISTORY_CONFLICT');
  if(previous?.status===status)return;
  if(replacedLabel&&(previous?.status!=='COMPLETED'||
    previous.dispatchBookingRef!==bookingRef(replacedLabel)))return;
  const at=new Date(now).toISOString();
  if(previous&&(!Number.isFinite(Date.parse(previous.updatedAt))||Date.parse(previous.updatedAt)>=now))
    fail('MEMORY_SOURCE_TIME_NOT_ADVANCED');
  const evidenceRef=hash([workspaceId,row.id]);
  const record=recordWork(state,{id,workspaceId,source:'dispatch',title:'Dispatch handover review',status,
    dispatchBookingRef:bookingRef(label),
    evidence:[{type:row.kind==='handover'?'verified_carrier_handover':'verified_replacement_booking',id:evidenceRef}]},at);
  record.history.at(-1).evidenceRef=evidenceRef;
}
function reconciliationCoverage(entries,collection){
  return entries.filter(row=>['receipt_observation','payment','handover'].includes(row.kind)&&row.sourceEvidence?.collection===collection)
    .map(row=>({id:row.id,version:hash(row),sourceObservedAt:row.sourceEvidence.sourceObservedAt,
      snapshotDigest:row.sourceEvidence.snapshotDigest})).sort((a,b)=>a.id.localeCompare(b.id));
}

// Reconciliation binds a dossier to the complete current source basis. Clock
// ageing, a corrected receipt, or a replacement booking invalidates that basis.
// No field in this read model clears a verification latch or grants authority.
function reconciliationCandidates(entries,workspaceId,now){
  const groups=new Map();
  for(const row of entries){
    if(reconciliationKinds.has(row.kind)||row.kind==='prompt')continue;
    if(!groups.has(topic(row)))groups.set(topic(row),[]);groups.get(topic(row)).push(row);
  }
  const states=[...groups.values()].map(rows=>({all:rows,...resolution(rows,now)}));
  const candidates=[];
  for(const sourceState of states.filter(s=>s.head?.kind==='receipt_observation')){
    const source=sourceState.head,s=source.sourceEvidence,domain=source.value.domain;
    const related=states.filter(r=>r.all.some(row=>['payment','handover'].includes(row.kind)&&row.sourceEvidence?.collection===s.collection));
    if(domain==='carrier')for(const subject of new Set(related.flatMap(r=>r.rows.map(row=>row.subject)))){
      for(const kind of ['promise','label']){
        const rows=groups.get(JSON.stringify([kind,subject,null]))??[];
        related.push({all:rows,...resolution(rows,now),missingTopic:JSON.stringify([kind,subject,null])});
      }
    }
    const expiresAt=Math.min(s.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS,253402300799998),freshness=now>=expiresAt?'stale':'fresh';
    if(sourceState.status==='current'&&source.value.availability==='available'&&freshness==='fresh'&&related.every(r=>r.status==='current'))continue;
    const facts=[sourceState,...related].map(r=>({topic:r.rows.length?topic(r.rows[0]):r.missingTopic,status:r.status,
      rows:r.rows.map(row=>[row.id,hash(row)]).sort(([a],[b])=>a.localeCompare(b))})).sort((a,b)=>a.topic.localeCompare(b.topic));
    const version=hash([workspaceId,s.collection,freshness,facts]);
    const blocked=related.filter(r=>r.status!=='current').length;
    const reason=`${domain==='payment'?'Payment':'Carrier'} source ${source.value.reason.replaceAll('_',' ')}; ${freshness} source observation`+
      (blocked?`; ${blocked} related evidence group${blocked===1?'':'s'} need checking.`:'.');
    const requirements=domain==='payment'?[
      'Check a complete payment receipt snapshot bound to this workspace, provider, account, order and capture transaction, with explicit capture result, test mode, amount, currency and event time.',
      'Reconcile refunds, pending refunds and changed payment identities against their original capture; a newer paid claim alone cannot clear earlier negative evidence.'
    ]:[
      'Check the current dispatch commitment and paid booking, then match the carrier account, order, booking and tracking reference.',
      'Obtain the matching carrier handover event at or after the current booking time; a paid label, old scan or newer read timestamp alone does not prove posting.',
      'Reconcile cancellation, refund, return and failed-delivery evidence before considering the dispatch verified.'
    ];
    if(freshness==='stale')requirements.unshift('Obtain a fresh source observation; rereading this expired record does not refresh its evidence.');
    if(/conflict/.test(source.value.reason)||related.some(r=>r.status==='conflict'))
      requirements.unshift('Resolve the conflicting source versions with an explicit evidence decision; choosing the newest timestamp alone does not resolve the conflict.');
    requirements.push('This dossier is synthetic qualification only. Live account binding, any verification-latch clearance and external activation require a separately implemented and approved path.');
    const evidence=related.flatMap(r=>r.rows.map(row=>({id:row.id,kind:row.kind,subject:row.subject,status:r.status,
      summary:historySummary(row),observedAt:row.observedAt,sourceRef:row.sourceRef})));
    const resolutionCoverage=reconciliationCoverage(entries,s.collection),resolutionEligible=resolutionCoverage.length>0&&resolutionCoverage.length<=100;
    candidates.push({sourceId:source.id,version,subject:source.subject,domain,collection:s.collection,
      provider:s.provider,account:s.account,reason,requirements,sourceObservedAt:s.sourceObservedAt,expiresAt,
      sourceRef:source.sourceRef,snapshotDigest:s.snapshotDigest,sourceStatus:sourceState.status,freshness,
      evidence:evidence.slice(0,20),evidenceCount:evidence.length,evidenceTruncated:evidence.length>20,
      resolutionCoverage:resolutionCoverage.slice(0,100),resolutionCoverageCount:resolutionCoverage.length,resolutionEligible,
      qualification:'synthetic_only',productionReady:false,executionAllowed:false});
  }
  return candidates.sort((a,b)=>a.collection.localeCompare(b.collection));
}

export function projectBusinessMemory(state,now){
  const w=state.workspace.id,j=journal(state),groups=new Map();
  // Revalidate persisted bytes. Corrupt or foreign records fail closed, never leak.
  const positions=new Map(),ids=new Map(),proposalBases=new Map(),reviewRows=new Map(),resolutionRows=new Map();
  for(const [index,row] of j.entries.entries()){
    validate(row,w,now);
    if(ids.has(row.id)||row.supersedes&&!correctionValid(row,ids.get(row.supersedes))||
      row.audit?.operation==='correct_rule'&&row.audit.targetVersion!==hash(ids.get(row.supersedes)))fail('MEMORY_HISTORY_INVALID');
    if(reconciliationKinds.has(row.kind)){
      const prefix=j.entries.slice(0,index),v=row.value;
      if(prefix.some(r=>r.receivedAt>row.observedAt))fail('MEMORY_HISTORY_INVALID');
      const bases=reconciliationCandidates(prefix,w,row.observedAt);
      if(row.kind==='reconciliation_proposal'){
        const base=bases.find(c=>c.sourceId===v.sourceId&&c.version===v.sourceVersion);
        if(!base||base.domain!==v.domain||base.collection!==v.collection||
          row.id!=='reconciliation_'+hash([w,v.sourceId,v.sourceVersion]))fail('MEMORY_HISTORY_INVALID');
        proposalBases.set(row.id,base);
      }else if(row.kind==='reconciliation_review'){
        const proposal=ids.get(v.proposalId);
        if(proposal?.kind!=='reconciliation_proposal'||v.proposalVersion!==hash(proposal)||
          !bases.some(c=>c.sourceId===proposal.value.sourceId&&c.version===proposal.value.sourceVersion)||
          row.id!=='reconciliation_review_'+hash([w,v.proposalId,v.proposalVersion])||reviewRows.has(v.proposalId))fail('MEMORY_HISTORY_INVALID');
        reviewRows.set(v.proposalId,row);
      }else{
        const proposal=ids.get(v.proposalId),base=proposalBases.get(v.proposalId),review=reviewRows.get(v.proposalId);
        const qualified=Object.hasOwn(v,'qualificationDigest');
        if(proposal?.kind!=='reconciliation_proposal'||!base||!review||v.proposalVersion!==hash(proposal)||
          !bases.some(c=>c.sourceId===proposal.value.sourceId&&c.version===proposal.value.sourceVersion)||
          v.domain!==base.domain||v.collection!==base.collection||v.sourceObservedAt<=base.sourceObservedAt||
          v.sourceObservedAt>row.observedAt||base.resolutionCoverage.some(covered=>covered.sourceObservedAt>=v.sourceObservedAt)||
          v.snapshotDigest===base.snapshotDigest||v.coverageDigest!==hash(base.resolutionCoverage)||!base.resolutionEligible||
          row.id!=='reconciliation_resolution_'+hash(qualified?
            [w,v.proposalId,v.proposalVersion,v.sourceObservedAt,v.snapshotDigest,v.qualificationDigest]:
            [w,v.proposalId,v.proposalVersion,v.sourceObservedAt,v.snapshotDigest])||
          resolutionRows.has(v.proposalId))fail('MEMORY_HISTORY_INVALID');
        resolutionRows.set(v.proposalId,row);
      }
    }
    ids.set(row.id,row);
    positions.set(row.id,index);
    if(!groups.has(topic(row)))groups.set(topic(row),[]);groups.get(topic(row)).push(row);
  }
  const results=new Map([...groups].map(([k,rows])=>[k,resolution(rows,now)]));
  const by=(kind,subject)=>results.get(JSON.stringify([kind,subject,null]))??resolution([],now);
  const current=kind=>[...results.values()].filter(r=>r.status==='current'&&r.head.kind===kind).map(r=>r.head);
  const actions=[],completed=[];
  function add(subject,code,reason,assignee,dueAt,rows,status='proposed'){
    const actionId=hash([w,subject,code]),facts=rows.map(r=>[r.id,hash(r)]).sort();
    const version=hash(code==='check_retained_order'||code==='check_handover'||rows.some(r=>r.sourceEvidence)?[facts,reason]:facts);
    const urgency=dueAt===null?'review':now>=dueAt?'overdue':dueAt-now<=86400000?'due_soon':'upcoming';
    const acknowledged=j.entries.some(r=>r.kind==='prompt'&&r.value.actionId===actionId&&r.value.version===version&&r.value.urgency===urgency);
    actions.push({actionId,version,subject,code,reason,owner:assignee??'Owner to assign',dueAt,urgency,status,
      priority:status==='blocked'?0:urgency==='overdue'?1:urgency==='due_soon'?2:3,
      sources:[...new Set(rows.map(r=>r.sourceRef))].sort(),observedAt:rows.length?Math.max(...rows.map(r=>r.observedAt)):null,
      promptDue:!acknowledged&&urgency!=='upcoming',approval:'Review only; separate approval required for external action',executionAllowed:false});
  }
  for(const [k,r] of results){
    if(r.status!=='current'&&!['prompt','stock','label','handover','order_observation','receipt_observation',...reconciliationKinds].includes(r.rows[0]?.kind))add(r.rows[0].subject,'check_'+r.rows[0].kind,
      'Check '+r.rows[0].kind+' evidence: '+r.status+'.',null,null,r.rows,'blocked');
  }
  for(const r of results.values())if(r.rows[0]?.kind==='order_observation'){
    const reason=r.status==='conflict'?'Check conflicting retained order observations before acting.':memoryOrderReviewReason(r.head,now);
    if(reason)add(r.rows[0].subject,'check_retained_order',reason,null,null,r.rows,'blocked');
  }
  const coveredCarrierIssues = new Set();
  for (const promise of current('promise')) {
    const {subject, value:{orderRef, owner, dueAt}} = promise;
    const booking = by('label', subject);
    const label = booking.status === 'current' ? booking.head : null;
    if (!['current','missing'].includes(booking.status) ||
        label && (label.value.orderRef !== orderRef || label.value.bookedAt < promise.observedAt)) {
      add(subject, 'check_label', 'Check the current booking evidence before obtaining or replacing postage.',
        owner, dueAt, [promise,...booking.rows], 'blocked');
      continue;
    }

    const scan = applicableCarrierScans(by('handover',subject), label, ids, now);
    const row = scan.head;
    const source = row?.sourceEvidence;
    const collection = source && hash([w,subject,source.provider,source.account]);
    const basisMatches = row && label && (!source || collection === source.collection) &&
      retainsBookingBasis(row,label,groups.get(topic(label)),positions,ids);
    const scanTime = source?.eventObservedAt ?? row?.observedAt;
    const proof = [promise,...booking.rows,...scan.rows];
    let check;
    if (!['current','missing'].includes(scan.status)) {
      check = 'Check the ' + ({conflict:'conflicting',stale:'stale',uncertain:'uncertain'})[scan.status] +
        ' carrier evidence against the current order and booking before closing this dispatch.';
      const paired = source && pairedCarrierIssue(promise,label,scan,by('receipt_observation','carrier-source:'+collection),positions,basisMatches);
      if (paired) {
        check = carrierIssueReason(paired.value.reason, scan.status);
        coveredCarrierIssues.add(paired.id);
        proof.push(paired);
      }
    } else if (label && row) {
      if (row.value.orderRef !== orderRef) {
        check = 'The carrier scan identifies a different order. Check the order against the current booking.';
      } else if (row.value.booking !== label.value.booking) {
        check = 'The carrier scan does not match the current booking. Check which booking belongs to this dispatch.';
      } else if (scanTime < label.value.bookedAt) {
        check = 'The carrier scan predates the current booking. Check the booking time and obtain a matching carrier scan.';
      } else if (!basisMatches) {
        check = 'The carrier evidence does not establish handover for the current booking. Check the corrected booking against its own carrier scan.';
      } else if (['cancelled','refunded','returned_to_sender','delivery_failed'].includes(row.value.stage)) {
        check = carrierIssueReason('carrier_'+row.value.stage, scan.status);
      } else if (['drop_off_scanned','carrier_collected','carrier_in_transit','delivered'].includes(row.value.stage)) {
        completed.push({subject,status:'completed',reason:'Matching current carrier scan verified.',source:row.sourceRef,
          observedAt:row.observedAt,...(source ? {eventObservedAt:source.eventObservedAt,sourceObservedAt:source.sourceObservedAt} : {})});
        continue;
      }
    }
    if (check) {
      add(subject,'check_handover',check,owner,dueAt,proof,'blocked');
    } else {
      add(subject,label?'handover':'prepare_label',label?'Paid label ready; handover remains unverified. Obtain the matching carrier scan.':
        'Prepare the parcel and review approved postage. No verified current label.',owner,dueAt,[promise,...booking.rows]);
    }
  }
  for(const r of results.values())if(r.rows[0]?.kind==='receipt_observation'&&!coveredCarrierIssues.has(r.head?.id)){
    const v=r.head?.value;
    if(r.status!=='current'||v.availability!=='available')add(r.rows[0].subject,'check_source_evidence',
      `Check synthetic ${v?.domain??'receipt'} source: ${(['stale','conflict'].includes(r.status)?r.status:v?.reason??r.status).replaceAll('_',' ')}. Production binding remains unverified.`,
      null,null,r.rows,'blocked');
  }
  const stocks=[...new Set(j.entries.filter(r=>r.kind==='stock').map(r=>r.subject))];
  for(const subject of stocks){
    const all=j.entries.filter(r=>r.kind==='stock'&&r.subject===subject);
    const records=all.map(r=>({...r.value,workspaceId:w,recordId:r.id,sourceRef:r.sourceRef,observedAt:r.observedAt,receivedAt:r.receivedAt,
      supersedes:r.supersedes,expiresAt:r.expiresAt,...(r.certainty==='uncertain'?{observedAt:null}:{})}));
    const plan=planStockFromSources({workspaceId:w,sku:all[0].value.sku,locationId:all[0].value.locationId,sourceRows:records,now});
    if(!plan){add(subject,'check_stock','Stock evidence exceeds the review limit. Check the retained records.',null,null,all,'blocked');continue;}
    for(const suggestion of plan?.suggestions??[]){
      const evidence=all.filter(r=>suggestion.evidence.includes(r.sourceRef));
      const supplier=resolution(all.filter(r=>r.sourceKind==='confirmed_owner_supplier_decision'),now);
      add(subject,suggestion.code,suggestion.reason,suggestion.code==='review_supplier_follow_up'?supplier.head?.value.assignee:null,
        suggestion.code==='review_supplier_follow_up'?supplier.head?.value.dueAt??null:null,evidence.length?evidence:all,
        suggestion.code.startsWith('check_')?'blocked':'proposed');
    }
  }
  for(const r of current('rule'))add(r.subject,r.value.code,'Review the current owner rule; no action has been executed.',r.value.owner,r.value.dueAt,[r]);
  const orderIdentity=r=>JSON.stringify([r.value.provider,r.value.account,r.value.orderId]);
  // A duplicate observation under another subject cannot bypass an uncertain
  // correction or conflict for the same underlying order.
  const blockedOrders=kind=>new Set([...results.values()].filter(r=>r.status!=='current'&&r.rows[0]?.kind===kind)
    .flatMap(r=>r.rows.map(orderIdentity)));
  const blockedPayments=blockedOrders('payment'),blockedLinks=blockedOrders('attribution');
  const marketing=classifyMarketingOrderEvidence(w,{workspaceId:w,schema:'marketing-order-memory/v1',recorded:[],
    orders:current('payment').filter(r=>!blockedPayments.has(orderIdentity(r))).map(r=>({...r.value,workspaceId:w,source:r.sourceKind,paymentRef:r.sourceRef})),
    links:current('attribution').filter(r=>!blockedLinks.has(orderIdentity(r))).map(r=>({...r.value,workspaceId:w,source:r.sourceKind,receiptRef:r.sourceRef}))},now);
  if(!marketing)fail('MEMORY_REVIEW_LIMIT');
  if(marketing.conflicts||marketing.unverified)add('marketing','check_payments','Check conflicting or unverified payment evidence.',null,null,current('payment'),'blocked');
  const unique=[...new Map(actions.map(a=>[a.actionId,a])).values()].sort((a,b)=>a.priority-b.priority||(a.dueAt??Infinity)-(b.dueAt??Infinity)||a.actionId.localeCompare(b.actionId));
  const candidates=reconciliationCandidates(j.entries,w,now);
  const items=j.entries.filter(r=>r.kind==='reconciliation_proposal').map(row=>{
    const base=proposalBases.get(row.id),review=reviewRows.get(row.id),resolutionRow=resolutionRows.get(row.id);
    const active=candidates.some(c=>c.sourceId===row.value.sourceId&&c.version===row.value.sourceVersion);
    const applied=resolutionRow&&j.entries.find(candidate=>candidate.kind==='receipt_observation'&&candidate.observedAt>=resolutionRow.observedAt&&
      candidate.sourceEvidence?.collection===resolutionRow.value.collection&&
      candidate.sourceEvidence.sourceObservedAt===resolutionRow.value.sourceObservedAt&&
      candidate.sourceEvidence.snapshotDigest===resolutionRow.value.snapshotDigest);
    return {...structuredClone(base),id:row.id,version:hash(row),sourceVersion:row.value.sourceVersion,
      status:resolutionRow?(applied?'resolved':'resolving'):active?(review?'reviewed':'proposed'):'superseded',canReview:active&&!review&&!resolutionRow,
      createdAt:row.observedAt,reviewedAt:review?.observedAt??null,audit:structuredClone(row.audit),
      ...(review?{reviewAudit:structuredClone(review.audit)}:{}),
      ...(resolutionRow?{resolutionRecordedAt:resolutionRow.observedAt,resolvedAt:applied?.observedAt??null,resolutionAudit:structuredClone(resolutionRow.audit),
        resolutionQualification:resolutionRow.value.qualificationKind??'legacy_local_synthetic',
        ...(resolutionRow.value.qualificationDigest?{resolutionQualificationDigest:resolutionRow.value.qualificationDigest,
          resolutionReleaseCommit:resolutionRow.value.releaseCommit}:{}),
        resolutionSourceObservedAt:resolutionRow.value.sourceObservedAt,resolutionSnapshotDigest:resolutionRow.value.snapshotDigest}:{})};
  }).reverse();
  const reconciliation={schema:'business-memory-reconciliation/v1',qualification:'synthetic_only',productionReady:false,executionAllowed:false,
    candidates:candidates.slice(0,reconciliationLimit).map(c=>({...c,proposalId:items.find(p=>p.sourceId===c.sourceId&&p.sourceVersion===c.version)?.id??null})),
    items:items.slice(0,reconciliationLimit),candidateCount:candidates.length,itemCount:items.length,
    truncated:candidates.length>reconciliationLimit||items.length>reconciliationLimit};
  return {schema:'business-memory-display/v1',mode:'local_synthetic',coverage:'recorded_evidence_only',actions:unique,completed,
    marketing:{observedPaid:marketing.genuinePaid,testOrdersExcluded:marketing.testOrdersExcluded,unknownAttribution:marketing.unknownAttribution,
      actionLinkedNotCausal:marketing.linkedOrders,conflictingOrdersExcluded:marketing.conflicts,descriptiveOnly:true},
    ownerControls:{schema:'business-memory-owner-controls/v1',rules:current('rule').map(r=>({id:r.id,version:hash(r),subject:r.subject,value:structuredClone(r.value)}))},
    reviews:j.entries.filter(r=>r.kind==='prompt'&&r.audit).map(r=>({id:r.id,actionId:r.value.actionId,version:r.value.version,
      urgency:r.value.urgency,observedAt:r.observedAt,audit:structuredClone(r.audit)})),
    reconciliation,
    history:j.entries.filter(r=>r.kind!=='prompt').map(r=>({id:r.id,kind:r.kind,subject:r.subject,source:r.sourceRef,observedAt:r.observedAt,summary:historySummary(r),
      status:r.kind==='reconciliation_proposal'?items.find(p=>p.id===r.id).status:
        r.kind==='reconciliation_review'?'reviewed':r.kind==='reconciliation_resolution'?'recorded':
        j.entries.some(n=>n.supersedes===r.id)?'corrected':results.get(topic(r)).status,...(r.audit?{audit:structuredClone(r.audit)}:{}),
      ...(r.sourceEvidence?{qualification:'synthetic_only',sourceObservedAt:r.sourceEvidence.sourceObservedAt,
        ...(r.sourceEvidence.eventObservedAt!==undefined?{eventObservedAt:r.sourceEvidence.eventObservedAt}:{})}:{})})),
    ...(j.entries.some(r=>r.sourceEvidence)?{sourceEvidence:{qualification:'synthetic_only',productionReady:false,liveBinding:'unverified'}}:{}),externalWrites:false};
}

function addRetainedObservations(j,state,workspaceId,now){
  projectBusinessMemory(state,now);
  const source=inspectMemoryOrderSource(state,workspaceId,now);
  const oldRows=j.entries.filter(r=>r.kind==='order_observation');
  const superseded=new Set(oldRows.map(r=>r.supersedes));
  const heads=oldRows.filter(r=>!superseded.has(r.id)),previous=new Map();
  for(const row of heads){if(previous.has(row.subject))fail('MEMORY_SOURCE_CONFLICT');previous.set(row.subject,row);}
  const observations=new Map(source.observations.map(r=>[r.subject,r]));
  for(const [subject,row] of previous)if(!observations.has(subject))observations.set(subject,missingMemoryOrderObservation(row,source.complete));
  let added=0;
  for(const [subject,observation] of observations){
    const old=previous.get(subject);
    if(old&&hash(old.value)===hash(observation.value)&&old.sourceRef===observation.sourceRef)continue;
    if(old&&now<=old.observedAt)fail('MEMORY_SOURCE_TIME_NOT_ADVANCED');
    const row=validate({id:'order_read_'+hash([workspaceId,subject,observation.value,old?.id??null]),
      workspaceId:workspaceId,kind:'order_observation',subject,sourceKind:'retained_order_snapshot',sourceRef:observation.sourceRef,
      observedAt:now,receivedAt:now,expiresAt:null,supersedes:old?.id??null,certainty:'uncertain',value:observation.value},workspaceId,now);
    j.entries.push(row);added++;
  }
  return added||false;
}

// A trusted operator can compare a minimized snapshot without persisting it
// or manufacturing a user session. Use exactly the writer's observation rules.
export function previewRetainedOrderMemory(state,workspaceId,now){
  if(!time(now)||now>=253402300799999||state?.workspace?.id!==workspaceId||
      !evidenceInWorkspace(state,workspaceId)||!evidenceInWorkspace(state.workspace,workspaceId)||
      !evidenceInWorkspace(journal(state),workspaceId))fail('MEMORY_SCOPE_DENIED');
  const j=structuredClone(journal(state));
  addRetainedObservations(j,state,workspaceId,now);
  projectBusinessMemory({...state,businessMemory:j},now);
  return j;
}

export function createLocalBusinessMemory({store,env,schedulerEnabled,agentOpsEnabled}={}){
  if(!isMemoryRehearsalStore(store)||env?.NODE_ENV!=='test'||env.SUPABASE_URL||env.SUPABASE_SERVICE_ROLE_KEY||schedulerEnabled!==false||agentOpsEnabled!==false) fail('MEMORY_LOCAL_ONLY');
  async function change(session,fn,beforeCommit){
    if(!session||!key(session.workspaceId)||!key(session.userId))fail('MEMORY_SCOPE_DENIED');
    for(let attempt=0;attempt<4;attempt++){
      const state=await store.get(session.workspaceId);owner(state,session);
      const j=structuredClone(journal(state)),value=fn(j,state);
      if(value===false)return false;
      if(j.entries.length>2000||Buffer.byteLength(JSON.stringify(j))>1024*1024)fail('MEMORY_CAPACITY');
      state.businessMemory=j;
      try{await store.save(session.workspaceId,state,beforeCommit?{beforeCommit}:undefined);return value;}
      catch(e){if(e.code!=='STATE_CONFLICT'||attempt===3)throw e;}
    }
  }
  return Object.freeze({
    // Opaque receipt tokens can only be issued by explicitly synthetic local
    // composition. This path has no HTTP route and no provider authority.
    async captureSyntheticSourceEvidence(session,input,now){
      if(!input||typeof input!=='object'||Array.isArray(input)||!Object.keys(input).length||
        Object.keys(input).some(k=>!['payment','carrier'].includes(k))||!time(now)||now>=253402300799999)fail('MEMORY_SOURCE_INVALID');
      return change(session,(j,state)=>{
        projectBusinessMemory(state,now);
        let added=0;
        const heads=rows=>{const superseded=new Set(rows.map(r=>r.supersedes));return rows.filter(r=>!superseded.has(r.id));};
        const semantic=row=>({value:row.value,certainty:row.certainty,expiresAt:row.expiresAt,sourceRef:row.sourceRef,sourceEvidence:row.sourceEvidence});
        const put=draft=>{
          const existing=heads(j.entries.filter(r=>topic(r)===topic(draft)));
          if(existing.length>1)fail('MEMORY_SOURCE_CONFLICT');
          const old=existing[0];
          if(old&&hash(semantic(old))===hash(semantic(draft)))return;
          if(old&&(now<old.observedAt||now===old.observedAt&&!old.sourceEvidence))fail('MEMORY_SOURCE_TIME_NOT_ADVANCED');
          const row=validate({...draft,id:'receipt_'+hash([session.workspaceId,topic(draft),semantic(draft),old?.id??null]),
            workspaceId:session.workspaceId,observedAt:now,receivedAt:now,supersedes:old?.id??null},session.workspaceId,now);
          if(old&&!correctionValid(row,old))fail('MEMORY_SOURCE_INVALID');
          j.entries.push(row);added++;
          return row;
        };
        const metadata=(source,domain,identity,binding,collection=source.collection)=>({qualification:'synthetic_only',domain,
          provider:source.provider,account:source.account,collection,identity,sourceObservedAt:source.sourceObservedAt,
          snapshotDigest:source.snapshotDigest,binding});
        const reconciliationCutoff=(source,collection)=>{
          const resolutions=j.entries.map((row,index)=>({row,index})).filter(({row})=>
            row.kind==='reconciliation_resolution'&&row.value.collection===collection).reverse();
          for(const {row,index} of resolutions){
            const exactSource=row.value.sourceObservedAt===source.sourceObservedAt&&row.value.snapshotDigest===source.snapshotDigest;
            const activated=j.entries.some(candidate=>candidate.kind==='receipt_observation'&&candidate.observedAt>=row.observedAt&&
              candidate.sourceEvidence?.collection===collection&&candidate.sourceEvidence.sourceObservedAt===row.value.sourceObservedAt&&
              candidate.sourceEvidence.snapshotDigest===row.value.snapshotDigest);
            if(exactSource||activated)return {observedAt:row.observedAt,index};
          }
          return null;
        };
        const checkSource=(source,collection,binding,unavailable)=>{
          if(!source.scopeValid||!digest(collection)||!time(source.sourceObservedAt)||source.sourceObservedAt>now)fail('MEMORY_SOURCE_INVALID');
          const previous=heads(j.entries.filter(r=>r.kind==='receipt_observation'&&r.sourceEvidence?.collection===collection));
          if(previous.length>1)fail('MEMORY_SOURCE_CONFLICT');
          const old=previous[0];
          if(old&&source.sourceObservedAt<old.sourceEvidence.sourceObservedAt)fail('MEMORY_SOURCE_TIME_NOT_ADVANCED');
          const cutoff=reconciliationCutoff(source,collection);
          // Replaying the same rejected read is still a rejection. Keep its
          // specific reason instead of treating the existing conflict as new.
          const repeatedRejection = unavailable && old?.value.availability === 'unavailable' &&
            old.value.reason === source.reason && old.sourceEvidence.binding === binding &&
            old.sourceEvidence.snapshotDigest === source.snapshotDigest && old.sourceEvidence.sourceObservedAt === source.sourceObservedAt;
          const conflicted=j.entries.some(r=>r.kind==='receipt_observation'&&r.sourceEvidence?.collection===collection&&
            /conflict/.test(r.value.reason)&&(cutoff===null||j.entries.indexOf(r)>cutoff.index))||
            old&&source.sourceObservedAt===old.sourceEvidence.sourceObservedAt&&source.snapshotDigest!==old.sourceEvidence.snapshotDigest;
          return {conflicted:Boolean(conflicted) && !repeatedRejection, repeatedRejection, cutoff};
        };
        const observe=(source,domain,collection,binding,available,reason)=>{
          const expiry=Math.min(source.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS,253402300799998);
          put({kind:'receipt_observation',subject:domain+'-source:'+collection,sourceKind:'local_synthetic_receipt_read',
            sourceRef:'synthetic-source:'+hash([collection,source.snapshotDigest,reason]),certainty:available?'verified':'uncertain',
            expiresAt:available?expiry:null,value:{domain,provider:source.provider,account:source.account,collection,
              availability:available?'available':'unavailable',reason},sourceEvidence:metadata(source,domain,collection,binding,collection)});
        };
        if(Object.hasOwn(input,'payment')){
          const source={...inspectSyntheticPaymentReceipts(session.workspaceId,input.payment,now)};
          const binding=hash([session.workspaceId,source.provider,source.account]);
          const sourceCheck=checkSource(source,source.collection,binding,!source.complete);
          if(sourceCheck.conflicted){source.complete=false;source.payments=[];source.reason='source_snapshot_conflict';}
          // Reader source identity is immutable fixture provenance; it is not a
          // statement that a live account has been authenticated.
          if(source.provider!=='shopify'||!key(source.account))fail('MEMORY_SOURCE_INVALID');
          const previous=heads(j.entries.filter(r=>r.kind==='payment'&&r.sourceEvidence?.collection===source.collection));
          const incoming=new Map((source.complete?source.payments:[]).map(r=>[r.subject,r]));
          for(const old of previous)if(!incoming.has(old.subject))incoming.set(old.subject,{identity:old.sourceEvidence.identity,subject:old.subject,
            sourceRef:'synthetic-payment:'+hash([source.snapshotDigest,old.subject,source.complete?'missing':'unavailable']),certainty:'uncertain',
            value:{...old.value,status:source.complete?'missing':'unavailable'}});
          for(const item of incoming.values()){
            const value=structuredClone(item.value);
            let certainty=item.certainty;
            const prior=j.entries.filter(r=>r.kind==='payment'&&r.sourceEvidence?.identity===item.identity);
            if(certainty==='verified'&&value.mode==='live'&&value.status==='captured'){
              const relevant=prior.filter(r=>sourceCheck.cutoff===null||j.entries.indexOf(r)>sourceCheck.cutoff.index);
              const negative=relevant.some(r=>/refund/.test(r.value.status));
              const revised=relevant.some(r=>['captured','refunded','partially_refunded','refund_pending'].includes(r.value.status)&&
                ['transactionId','amountPence','currency','paidAt','mode'].some(k=>r.value[k]!==value[k]));
              const rebound=j.entries.some(r=>r.kind==='payment'&&(sourceCheck.cutoff===null||j.entries.indexOf(r)>sourceCheck.cutoff.index)&&
                r.value.provider===value.provider&&r.value.account===value.account&&
                r.value.transactionId===value.transactionId&&['orderId','amountPence','currency','paidAt','mode'].some(k=>r.value[k]!==value[k]));
              if(negative||revised||rebound){certainty='uncertain';value.status=negative?'refund_unreconciled':rebound?'transaction_binding_conflict':'payment_revision_unreconciled';}
            }
            const expiry=Math.min(source.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS,253402300799998);
            if(expiry<=now)certainty='uncertain';
            put({kind:'payment',subject:item.subject,sourceKind:'verified_payment_read',sourceRef:item.sourceRef,
              certainty,expiresAt:certainty==='verified'?expiry:null,value,
              sourceEvidence:metadata(source,'payment',item.identity,binding)});
          }
          observe(source,'payment',source.collection,binding,source.complete,source.reason);
        }
        if(Object.hasOwn(input,'carrier')){
          const c=input.carrier;
          if(!exact(c,['receipt','subject','provider','account','trackingRef'])||![c.subject,c.provider,c.account,c.trackingRef].every(key))fail('MEMORY_SOURCE_INVALID');
          const promise=resolution(j.entries.filter(r=>r.kind==='promise'&&r.subject===c.subject),now);
          const label=resolution(j.entries.filter(r=>r.kind==='label'&&r.subject===c.subject),now);
          if(promise.status!=='current'||label.status!=='current'||label.head.value.orderRef!==promise.head.value.orderRef||
            label.head.value.bookedAt<promise.head.observedAt)fail('MEMORY_SOURCE_INVALID');
          const l=label.head.value,expected={workspaceId:session.workspaceId,provider:c.provider,account:c.account,
            orderRef:l.orderRef,booking:l.booking,bookedAt:l.bookedAt,trackingRef:c.trackingRef};
          const source=inspectMemoryCarrierReceipt(c.receipt,expected,now),collection=hash([session.workspaceId,c.subject,c.provider,c.account]);
          const binding=hash([c.provider,c.account,c.trackingRef]),previous=heads(j.entries.filter(r=>r.kind==='handover'&&r.subject===c.subject));
          const sameRejectedScan = source.status !== 'verified' && previous.length === 1 &&
            previous[0].sourceEvidence?.identity === source.identity && previous[0].value.stage === source.reason;
          const sourceCheck=checkSource(source,collection,binding,sameRejectedScan),conflicted=sourceCheck.conflicted;
          if(previous.some(r=>r.value.booking===l.booking&&r.sourceEvidence&&r.sourceEvidence.binding!==binding))fail('MEMORY_SOURCE_INVALID');
          let verified=source.status==='verified'&&!conflicted,reason=conflicted?'source_snapshot_conflict':source.reason;
          if(!sourceCheck.repeatedRejection && j.entries.some(r=>r.kind==='handover'&&(sourceCheck.cutoff===null||j.entries.indexOf(r)>sourceCheck.cutoff.index)&&
            r.subject===c.subject&&r.value.booking===l.booking&&
            /cancelled|refunded|returned_to_sender|delivery_failed/.test(r.value.stage))){verified=false;reason='booking_negative_evidence_unreconciled';}
          const expiry=Math.min(source.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS,253402300799998);
          const handover=put({kind:'handover',subject:c.subject,sourceKind:'verified_carrier_tracking',sourceRef:source.sourceRef,
            certainty:verified?'verified':'uncertain',expiresAt:verified?expiry:null,
            value:{orderRef:l.orderRef,booking:l.booking,stage:verified?source.stage:reason},
            sourceEvidence:{...metadata(source,'carrier',source.identity,binding,collection),
              ...(verified?{eventObservedAt:source.observedAt}:{})}});
          observe(source,'carrier',collection,binding,verified,reason);
          if(handover&&verified&&expiry>now&&projectBusinessMemory({...state,businessMemory:j},now).completed.some(job=>job.subject===c.subject&&job.source===handover.sourceRef))
            recordDispatchTransition(state,handover,label.head,now);
        }
        return added||false;
      });
    },
    async append(session,input,now){
      if(input&&(Object.hasOwn(input,'audit')||Object.hasOwn(input,'sourceEvidence')))fail('MEMORY_RECORD_INVALID');
      const row=validate(input,session.workspaceId,now);if(['prompt','order_observation','receipt_observation',...reconciliationKinds].includes(row.kind))fail('MEMORY_RECORD_INVALID');
      return change(session,(j,state)=>{
        const duplicate=j.entries.find(r=>r.id===row.id);
        if(duplicate){if(hash(duplicate)!==hash(row))fail('MEMORY_EVENT_CONFLICT');return false;}
        if(row.supersedes){const old=j.entries.find(r=>r.id===row.supersedes);
          if(!correctionValid(row,old))fail('MEMORY_CORRECTION_INVALID');}
        if(row.kind==='label'&&row.supersedes&&row.certainty==='verified'&&(row.expiresAt===null||row.expiresAt>now)){
          const priorLabel=resolution(j.entries.filter(r=>r.kind==='label'&&r.subject===row.subject),now);
          const promise=resolution(j.entries.filter(r=>r.kind==='promise'&&r.subject===row.subject),now);
          if(priorLabel.status==='current'&&priorLabel.head.id===row.supersedes&&
            priorLabel.head.value.booking!==row.value.booking&&row.value.bookedAt>priorLabel.head.value.bookedAt&&
            promise.status==='current'&&promise.head.value.orderRef===row.value.orderRef&&row.value.bookedAt>=promise.head.observedAt)
            recordDispatchTransition(state,row,row,now,priorLabel.head);
        }
        j.entries.push(row);return true;
      });
    },
    // Trusted local composition only: no caller-supplied source rows or HTTP
    // writer. Source and journal share the same authorized, optimistic snapshot.
    async captureRetainedOrders(session,now){
      if(!time(now)||now>=253402300799999)fail('MEMORY_RECORD_INVALID');
      return change(session,(j,state)=>{
        return addRetainedObservations(j,state,session.workspaceId,now);
      });
    },
    async read(session,now){const s=await store.get(session.workspaceId);owner(s,session);return projectBusinessMemory(s,now);},
    async proposeReconciliation(session,input,now){
      if(!exact(input,['sourceId','version'])||!key(input.sourceId)||!digest(input.version)||
        !time(now)||now>=253402300799999)fail('MEMORY_RECORD_INVALID');
      const {sourceId,version}=input;
      return change(session,(j,state)=>{
        const view=projectBusinessMemory(state,now).reconciliation;
        const candidate=view.candidates.find(c=>c.sourceId===sourceId&&c.version===version);
        if(!candidate)fail('MEMORY_RECONCILIATION_CONFLICT');
        if(candidate.proposalId)return false;
        if(j.entries.filter(r=>r.kind==='reconciliation_proposal').length>=reconciliationLimit)fail('MEMORY_CAPACITY');
        const id='reconciliation_'+hash([session.workspaceId,sourceId,version]);
        // Verified here describes the audited owner operation, never the
        // payment, handover, source authority or approval under review.
        j.entries.push(validate({id,workspaceId:session.workspaceId,kind:'reconciliation_proposal',subject:id,
          observedAt:now,receivedAt:now,expiresAt:null,supersedes:null,certainty:'verified',
          sourceRef:'local-reconciliation-proposal',sourceKind:'local_reconciliation_proposal',
          value:{sourceId,sourceVersion:version,domain:candidate.domain,collection:candidate.collection},
          audit:auditFor(session,'propose_reconciliation',sourceId,version)},session.workspaceId,now));
        return true;
      });
    },
    async reviewReconciliation(session,input,now){
      if(!exact(input,['proposalId','version'])||!key(input.proposalId)||!digest(input.version)||
        !time(now)||now>=253402300799999)fail('MEMORY_RECORD_INVALID');
      const {proposalId,version}=input;
      return change(session,(j,state)=>{
        const proposal=projectBusinessMemory(state,now).reconciliation.items.find(p=>p.id===proposalId&&p.version===version);
        if(!proposal||proposal.status==='superseded')fail('MEMORY_RECONCILIATION_CONFLICT');
        if(proposal.status==='reviewed')return false;
        if(!proposal.canReview)fail('MEMORY_RECONCILIATION_CONFLICT');
        const id='reconciliation_review_'+hash([session.workspaceId,proposalId,version]);
        j.entries.push(validate({id,workspaceId:session.workspaceId,kind:'reconciliation_review',subject:proposalId,
          observedAt:now,receivedAt:now,expiresAt:null,supersedes:null,certainty:'verified',
          sourceRef:'local-reconciliation-review',sourceKind:'local_reconciliation_review',value:{proposalId,proposalVersion:version},
          audit:auditFor(session,'review_reconciliation',proposalId,version)},session.workspaceId,now));
        return true;
      });
    },
    // Trusted local qualification only. Recording this receipt does not itself
    // alter payment or handover facts; the exact named source snapshot must be
    // captured separately before the reconciliation becomes effective.
    async recordSyntheticReconciliation(session,input,now){
      const guarded=input&&Object.hasOwn(input,'commitPermit');
      if(!exact(input,['proposalId','version','resolution','qualification','source',...(guarded?['commitPermit']:[])])||!key(input.proposalId)||!digest(input.version)||
        !input.resolution||typeof input.resolution!=='object'||!input.qualification||typeof input.qualification!=='object'||
        !input.source||typeof input.source!=='object'||Array.isArray(input.source)||
        !time(now)||now>=253402300799999)fail('MEMORY_RECORD_INVALID');
      input=Object.freeze({...input,source:Object.freeze({...input.source,
        ...(input.source.carrier?{carrier:Object.freeze({...input.source.carrier})}:{})})});
      if(isAdapterIssuedStagingQualification(input.qualification)&&!guarded)fail('MEMORY_STAGING_COMMIT_DENIED');
      const {proposalId,version}=input;
      let commitBasis=null;
      const beforeCommit=guarded?snapshot=>{
        if(!commitBasis)fail('MEMORY_STAGING_COMMIT_DENIED');
        assertProtectedStagingCommitPermit(input.commitPermit,{qualification:input.qualification,scope:commitBasis.scope},trustedNow=>{
          owner(snapshot,session);
          const current=projectBusinessMemory(snapshot,trustedNow).reconciliation.items.find(item=>item.id===proposalId&&item.version===version);
          const candidate=reconciliationCandidates(journal(snapshot).entries,session.workspaceId,trustedNow)
            .find(item=>item.sourceId===commitBasis.sourceId&&item.version===commitBasis.sourceVersion);
          if(!current||!candidate||!['reviewed','resolving','resolved'].includes(current.status)||commitBasis.sourceExpiresAt<=trustedNow)
            fail('MEMORY_RECONCILIATION_CONFLICT');
        });
      }:undefined;
      return change(session,(j,state)=>{
        const view=projectBusinessMemory(state,now),proposal=view.reconciliation.items.find(item=>item.id===proposalId&&item.version===version);
        if(!proposal||!['reviewed','resolving','resolved'].includes(proposal.status)||!proposal.resolutionEligible)
          fail('MEMORY_RECONCILIATION_CONFLICT');
        let source;
        if(proposal.domain==='payment'){
          if(!exact(input.source,['payment']))fail('MEMORY_SOURCE_INVALID');
          source=inspectSyntheticPaymentReceipts(session.workspaceId,input.source.payment,now);
          if(!source.scopeValid||!source.complete)fail('MEMORY_SOURCE_INVALID');
        }else{
          if(!exact(input.source,['carrier']))fail('MEMORY_SOURCE_INVALID');
          const c=input.source.carrier;
          if(!exact(c,['receipt','subject','provider','account','trackingRef'])||![c.subject,c.provider,c.account,c.trackingRef].every(key))
            fail('MEMORY_SOURCE_INVALID');
          const promise=resolution(j.entries.filter(r=>r.kind==='promise'&&r.subject===c.subject),now);
          const label=resolution(j.entries.filter(r=>r.kind==='label'&&r.subject===c.subject),now);
          if(promise.status!=='current'||label.status!=='current'||label.head.value.orderRef!==promise.head.value.orderRef||
            label.head.value.bookedAt<promise.head.observedAt)fail('MEMORY_SOURCE_INVALID');
          const l=label.head.value,expected={workspaceId:session.workspaceId,provider:c.provider,account:c.account,
            orderRef:l.orderRef,booking:l.booking,bookedAt:l.bookedAt,trackingRef:c.trackingRef};
          source={...inspectMemoryCarrierReceipt(c.receipt,expected,now),collection:hash([session.workspaceId,c.subject,c.provider,c.account])};
          if(!source.scopeValid||!(source.status==='verified'||['booking_cancelled','booking_refunded'].includes(source.reason)))
            fail('MEMORY_SOURCE_INVALID');
        }
        if(source.provider!==proposal.provider||source.account!==proposal.account||source.collection!==proposal.collection||
          source.sourceObservedAt<=proposal.sourceObservedAt||source.snapshotDigest===proposal.snapshotDigest||
          source.expiresAt<=now)fail('MEMORY_RECONCILIATION_CONFLICT');
        const qualificationScope={workspaceId:session.workspaceId,
          domain:proposal.domain,provider:proposal.provider,account:proposal.account,collection:proposal.collection,
          proposalId,proposalVersion:version,sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest};
        const qualified=inspectSyntheticProtectedStagingQualification(input.qualification,qualificationScope,now);
        if(qualified.status!=='verified')fail('MEMORY_RECONCILIATION_CONFLICT');
        if(guarded){
          commitBasis={scope:qualificationScope,sourceId:proposal.sourceId,sourceVersion:proposal.sourceVersion,sourceExpiresAt:source.expiresAt};
          beforeCommit(state);
        }
        const inspected=inspectSyntheticMemoryReconciliationReceipt(input.resolution,{workspaceId:session.workspaceId,
          domain:proposal.domain,provider:proposal.provider,account:proposal.account,collection:proposal.collection,
          proposalId,proposalVersion:version,sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest,
          coverage:proposal.resolutionCoverage});
        if(inspected.status!=='verified')fail('MEMORY_RECONCILIATION_CONFLICT');
        const value={proposalId,proposalVersion:version,domain:proposal.domain,collection:proposal.collection,
          sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest,coverageDigest:inspected.coverageDigest,
          qualificationKind:qualified.qualification,qualificationDigest:qualified.basisDigest,releaseCommit:qualified.releaseCommit};
        const existing=j.entries.find(row=>row.kind==='reconciliation_resolution'&&row.value.proposalId===proposalId);
        if(existing){
          if(hash(existing.value)===hash(value)&&existing.sourceRef==='synthetic-reconciliation:'+inspected.reference)return false;
          fail('MEMORY_RECONCILIATION_CONFLICT');
        }
        const id='reconciliation_resolution_'+hash([session.workspaceId,proposalId,version,source.sourceObservedAt,source.snapshotDigest,qualified.basisDigest]);
        j.entries.push(validate({id,workspaceId:session.workspaceId,kind:'reconciliation_resolution',subject:proposalId,
          observedAt:now,receivedAt:now,expiresAt:null,supersedes:null,certainty:'verified',
          sourceRef:'synthetic-reconciliation:'+inspected.reference,sourceKind:'local_synthetic_reconciliation',value,
          audit:auditFor(session,'apply_reconciliation',proposalId,version)},session.workspaceId,now));
        return true;
      },beforeCommit);
    },
    async correctRule(session,input,now){
      if(!exact(input,['ruleId','version','value'])||!key(input.ruleId)||!digest(input.version)||
        !exact(input.value,['code','owner','dueAt'])||!time(now)||now>=253402300799999)fail('MEMORY_RECORD_INVALID');
      const value=structuredClone(input.value),ruleId=input.ruleId,version=input.version;
      if(!['review_shipping','review_pricing','review_process'].includes(value.code)||!key(value.owner)||
        !time(value.dueAt)||value.dueAt>=253402300799999)fail('MEMORY_VALUE_INVALID');
      return change(session,(j,state)=>{
        const rule=projectBusinessMemory(state,now).ownerControls.rules.find(r=>r.id===ruleId&&r.version===version);
        if(!rule)fail('MEMORY_CORRECTION_CONFLICT');
        if(hash(rule.value)===hash(value))return false;
        const old=j.entries.find(r=>r.id===ruleId);
        if(now<=old.observedAt)fail('MEMORY_CORRECTION_INVALID');
        const row=validate({id:'rule_correction_'+hash([session.workspaceId,ruleId,version,value]),workspaceId:session.workspaceId,
          kind:'rule',subject:old.subject,observedAt:now,receivedAt:now,expiresAt:old.expiresAt,supersedes:old.id,
          certainty:'verified',sourceRef:'local-owner-correction',sourceKind:'verified_owner_decision',value,
          audit:auditFor(session,'correct_rule',old.id,version)},session.workspaceId,now);
        j.entries.push(row);return true;
      });
    },
    async acknowledge(session,{actionId,version,urgency},now){
      if(!digest(actionId)||!digest(version)||!['review','overdue','due_soon','upcoming'].includes(urgency)||
        !time(now)||now>=253402300799999)fail('MEMORY_RECORD_INVALID');
      return change(session,(j,state)=>{
        const p=projectBusinessMemory(state,now),a=p.actions.find(x=>x.actionId===actionId&&x.version===version&&x.urgency===urgency);
        if(!a||!a.promptDue)return false;
        const id='ack_'+hash([actionId,version,urgency]);
        if(j.entries.some(r=>r.id===id))return false;
        j.entries.push(validate({id,workspaceId:session.workspaceId,kind:'prompt',subject:actionId,observedAt:now,receivedAt:now,
          expiresAt:null,supersedes:null,certainty:'verified',sourceRef:'local-owner-review',sourceKind:'local_prompt_acknowledgement',
          value:{actionId,version,urgency},audit:auditFor(session,'acknowledge',actionId,version)},session.workspaceId,now));return true;
      });
    }
  });
}
