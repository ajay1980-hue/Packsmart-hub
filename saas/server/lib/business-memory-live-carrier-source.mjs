// Pure, bounded observations over retained Parcel2Go evidence. This module has
// no transport, credential decryption, execution capability or synthetic writer.
// Normalization is data, never proof that a provider request took place.
import {types, isDeepStrictEqual as same} from 'node:util';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {parcel2GoCanonicalHash as hash} from './parcel2go-live-canonical.mjs';

export const LIVE_CARRIER_STATE_SCHEMA = 'runvara-parcel2go-tracking-state/v1';
export const LIVE_CARRIER_NORMALIZER = 'parcel2go-tracking-normalizer/v1';
export const LIVE_CARRIER_FRESHNESS_MS = 86400000;
export const LIVE_CARRIER_LIMITS = Object.freeze({bindings:20, reads:20, events:100,
  responseBytes:262144, receiptBytes:32768, stateBytes:524288});
const W = 'packsmart-solutions';
const NORMALIZED_SCHEMA = 'runvara-parcel2go-normalized-tracking/v1';
const BINDING_SCHEMA = 'runvara-parcel2go-tracking-binding/v1';
const READ_SCHEMA = 'runvara-parcel2go-tracking-read/v1';
const APPROVAL_TYPE = 'protected_parcel2go_tracking';
const OPERATION_SCHEMA = 'runvara-parcel2go-tracking-operation/v1';
const SOURCE = 'parcel2go_authenticated_tracking/v1';
const contexts = new WeakMap();
const fail = (reason='source_invalid') => { throw Object.assign(new TypeError('Retained carrier evidence is unavailable.'),
  {code:'MEMORY_LIVE_CARRIER_INVALID', reason}); };
const plain = value => value !== null && typeof value === 'object' && !types.isProxy(value) &&
  !Array.isArray(value) && [Object.prototype,null].includes(Object.getPrototypeOf(value));
const exact = (value, keys) => plain(value) && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
  const d=Object.getOwnPropertyDescriptor(value,key); return d && d.enumerable && Object.hasOwn(d,'value');
});
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const ref = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 256 &&
  value === value.trim() && value.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(value);
const epoch = value => Number.isSafeInteger(value) && value >= 0 && value < 253402300800000;
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };

// Inspect every input value before reading properties. Unknown provider fields
// may be discarded, but cannot smuggle accessors, sparse arrays or prototypes.
function canonical(value, maxBytes, maxNodes=30000) {
  const ancestors=new Set(); let nodes=0;
  function visit(x, depth) {
    if (++nodes>maxNodes || depth>22) fail('source_bound_exceeded');
    if (x===null || typeof x==='boolean') return JSON.stringify(x);
    if (typeof x==='string') {
      if (x.length>maxBytes || !x.isWellFormed() || x.includes('\0')) fail();
      return JSON.stringify(x);
    }
    if (typeof x==='number') { if (!Number.isFinite(x) || Object.is(x,-0)) fail(); return JSON.stringify(x); }
    if (typeof x!=='object' || types.isProxy(x) || ancestors.has(x)) fail();
    const array=Array.isArray(x);
    if (array ? Object.getPrototypeOf(x)!==Array.prototype : !plain(x)) fail();
    const keys=Reflect.ownKeys(x).filter(k=>!(array&&k==='length'));
    if (keys.length>maxNodes-nodes || array && (keys.length!==x.length || x.length>maxNodes-nodes)) fail();
    for (const k of keys) {
      const d=Object.getOwnPropertyDescriptor(x,k);
      if (typeof k!=='string' || ['__proto__','prototype','constructor'].includes(k) || !d.enumerable || !Object.hasOwn(d,'value') ||
          array && (!/^(0|[1-9][0-9]*)$/.test(k) || Number(k)>=x.length)) fail();
    }
    ancestors.add(x);
    const result=array ? '['+keys.map(k=>visit(Object.getOwnPropertyDescriptor(x,k).value,depth+1)).join(',')+']' :
      '{'+keys.sort().map(k=>JSON.stringify(k)+':'+visit(Object.getOwnPropertyDescriptor(x,k).value,depth+1)).join(',')+'}';
    ancestors.delete(x);
    if (Buffer.byteLength(result)>maxBytes) fail('source_bound_exceeded');
    return result;
  }
  const result=visit(value,0);
  if (Buffer.byteLength(result)>maxBytes) fail('source_bound_exceeded');
  return result;
}
const clean = (value, maxBytes, maxNodes) => JSON.parse(canonical(value,maxBytes,maxNodes));

const STAGES = Object.freeze({DroppedOff:'drop_off_reported',Collected:'collection_reported',
  InTransit:'in_transit_reported',AtDepot:'at_depot_reported',DeliveryScheduled:'delivery_scheduled_reported',
  Delivered:'delivery_reported',MajorError:'carrier_issue_reported'});
const MILESTONES = Object.freeze(['DroppedOff','Collected','InTransit','AtDepot','DeliveryScheduled','Delivered','EstimatedDeliveryDate']);
const TIME_QUALITIES = new Set(['explicit_offset','timezone_unknown','missing','invalid','precision_unsupported']);
function providerTime(value) {
  const result=(timeQuality,eventAt=null,raw=null)=>({eventAt,raw,timeQuality});
  if (value===undefined || value===null || value==='') return result('missing');
  if (typeof value!=='string' || value.length>64) fail('provider_time_type_invalid');
  const match=/^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d):(\d\d)(?:\.(\d{1,7}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(value);
  if (!match) return result('invalid');
  const [,ys,ms,ds,hs,mins,ss,fraction='',zone]=match;
  const [year,month,day,hour,minute,second]=[ys,ms,ds,hs??'00',mins??'00',ss??'00'].map(Number);
  if (month<1 || month>12 || day<1 || day>31 || hour>23 || minute>59 || second>59 || year<1970) return result('invalid');
  const local=new Date(0);local.setUTCFullYear(year,month-1,day);local.setUTCHours(hour,minute,second,Number((fraction+'000').slice(0,3)));
  if (local.getUTCFullYear()!==year || local.getUTCMonth()!==month-1 || local.getUTCDate()!==day) return result('invalid');
  if (!hs || !zone || zone==='-00:00') return result('timezone_unknown',null,value);
  let offset=0;
  if (zone!=='Z') {
    const zh=Number(zone.slice(1,3)),zm=Number(zone.slice(4,6));
    if (zh>14 || zm>59 || zh===14&&zm!==0) return result('invalid');
    offset=(zh*60+zm)*60000*(zone[0]==='+'?1:-1);
  }
  if (fraction.length>3 && /[1-9]/.test(fraction.slice(3))) return result('precision_unsupported',null,value);
  const at=local.getTime()-offset;
  if (!epoch(at)) return result('invalid');
  return result('explicit_offset',new Date(at).toISOString());
}
function validateTime(value) {
  if (!exact(value,['eventAt','raw','timeQuality']) || !TIME_QUALITIES.has(value.timeQuality)) fail();
  if (value.timeQuality==='explicit_offset') {
    if (!iso(value.eventAt) || value.raw!==null) fail();
  } else if (value.eventAt!==null || (['timezone_unknown','precision_unsupported'].includes(value.timeQuality)
      ? typeof value.raw!=='string' || !same(providerTime(value.raw),value) : value.raw!==null)) fail();
}
function code(value) {
  if (value===undefined || value===null) return null;
  if (Number.isSafeInteger(value) && value>=0) return String(value);
  if (typeof value!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value)) fail('provider_identifier_invalid');
  return value;
}
function bindingBasis(input) {
  const b=clean(input,16384,1000);
  if (!plain(b) || !uuid(b.generation) || typeof b.orderLineId!=='string' || !/^[1-9]\d{0,17}$/.test(b.orderLineId) ||
      !ref(b.parcelNumber) || b.parcelCount!==1 || !Object.hasOwn(b,'bookedAt') || !Object.hasOwn(b,'generationStartedAt') ||
      ![b.bookedAt,b.generationStartedAt].every(x=>x===null||iso(x)) ||
      b.bookedAt!==null&&b.generationStartedAt!==null&&Date.parse(b.generationStartedAt)<Date.parse(b.bookedAt)) fail('binding_invalid');
  return b;
}
function eventIdentity(event,generation) {
  return hash([generation,event.parcelNumber,event.courierId,
    event.timestamp.eventAt??event.timestamp.raw??event.timestamp.timeQuality,event.deliveryType]);
}
function eventContent(event) {return hash({statusCode:event.statusCode,statusCodeType:event.statusCodeType});}
function eventData(row,binding) {
  if (!plain(row)) fail('event_invalid');
  const parcelNumber=code(row.ParcelNumber),event={parcelNumber,courierId:code(row.CourierId),
    timestamp:providerTime(row.Timestamp),statusCode:code(row.StatusCode),statusCodeType:code(row.StatusCodeType),
    deliveryType:code(row.DeliveryType),placeholder:parcelNumber!==null&&parcelNumber===binding.orderLineId};
  return {...event,identity:eventIdentity(event,binding.generation),contentDigest:eventContent(event)};
}
function interpret(data,binding,fetchedAt) {
  const {events,reportedStage:stage,usesStages,isInError,milestoneTimes}=data;
  const kind=Object.hasOwn(STAGES,stage)?STAGES[stage]:'stage_unknown';
  const result=(qualification,reason,eventAt=null)=>({kind,qualification,reason,eventAt,
    handoverSupported:qualification==='dated_event'&&stage!=='DeliveryScheduled',
    deliveryReported:qualification==='dated_event'&&stage==='Delivered'});
  if (!events.length) return result('unknown','empty_results');
  const identities=new Map();
  for (const event of events) {
    if (identities.has(event.identity) && identities.get(event.identity)!==event.contentDigest) return result('conflict','conflicting_events');
    identities.set(event.identity,event.contentDigest);
  }
  if (binding.parcelNumber===binding.orderLineId) return result('unknown','parcel_identity_ambiguous');
  const physical=events.filter(x=>!x.placeholder&&x.parcelNumber!==null);
  if (physical.some(x=>x.parcelNumber!==binding.parcelNumber)) return result('conflict','parcel_mismatch');
  if (!physical.length) return result('unknown','parcel_missing');
  if (isInError===true || stage==='MajorError') return {...result('issue','carrier_issue'),kind:'carrier_issue_reported'};
  if (usesStages!==true || !Object.hasOwn(STAGES,stage)) return result('unknown','stage_unknown');
  if (stage==='DeliveryScheduled') return result('reported_only','scheduled_only');
  if (isInError!==false) return result('reported_only','error_flag_unknown');
  const milestone=milestoneTimes[stage];
  if (milestone?.timeQuality!=='explicit_offset') return result('reported_only',milestone?.timeQuality==='missing'
    ?'milestone_missing':milestone?.timeQuality==='timezone_unknown'?'timezone_unknown':'milestone_time_invalid');
  if (Date.parse(milestone.eventAt)>fetchedAt || physical.some(x=>x.timestamp.eventAt&&Date.parse(x.timestamp.eventAt)>fetchedAt)) return result('reported_only','future_event');
  if (physical.some(x=>x.timestamp.timeQuality!=='explicit_offset')) return result('reported_only',
    physical.some(x=>x.timestamp.timeQuality==='timezone_unknown')?'timezone_unknown':'event_time_invalid');
  const matching=physical.filter(x=>x.timestamp.eventAt===milestone.eventAt);
  if (!matching.length) return result('reported_only','milestone_event_unmatched');
  if (stage==='Delivered'&&!matching.some(x=>['Delivery','CollectionAndDelivery'].includes(x.deliveryType))) return result('reported_only','delivery_leg_unverified');
  if (binding.bookedAt===null || binding.generationStartedAt===null) return result('reported_only','booking_chronology_unknown');
  if (Date.parse(milestone.eventAt)<Math.max(Date.parse(binding.bookedAt),Date.parse(binding.generationStartedAt))) return result('reported_only','event_predates_booking');
  if (stage==='Delivered' && ['DroppedOff','Collected','InTransit','AtDepot'].some(key=>milestoneTimes[key].eventAt &&
      Date.parse(milestoneTimes[key].eventAt)>Date.parse(milestone.eventAt))) return result('conflict','milestone_chronology_conflict');
  if (stage!=='Delivered'&&milestoneTimes.Delivered.eventAt&&Date.parse(milestoneTimes.Delivered.eventAt)<=fetchedAt) return result('conflict','summary_stage_conflict');
  return result('dated_event','matching_reported_event',milestone.eventAt);
}
const normalizationFacts = data => Object.fromEntries(['schema','normalizerVersion','bindingGeneration','reportedStage',
  'usesStages','isInError','expectedParcelCount','observedParcelCount','events','milestoneTimes'].map(k=>[k,data[k]]));

export function normalizeParcel2GoTracking(payload,{binding,fetchedAt}={}) {
  if (!epoch(fetchedAt)) fail('fetched_time_invalid');
  const b=bindingBasis(binding),source=clean(payload,LIVE_CARRIER_LIMITS.responseBytes);
  if (!plain(source) || !Array.isArray(source.Results) || source.Results.length>LIVE_CARRIER_LIMITS.events) fail('results_invalid');
  for (const key of ['UsesStages','IsInError']) if (Object.hasOwn(source,key)&&typeof source[key]!=='boolean') fail('provider_flag_invalid');
  const reportedStage=code(source.Stage),mapped=source.Results.map(row=>eventData(row,b));
  const events=[...new Map(mapped.map(event=>[event.identity+':'+event.contentDigest,event])).values()]
    .sort((a,b)=>a.identity.localeCompare(b.identity)||a.contentDigest.localeCompare(b.contentDigest));
  const data={schema:NORMALIZED_SCHEMA,normalizerVersion:LIVE_CARRIER_NORMALIZER,bindingGeneration:b.generation,
    reportedStage,usesStages:source.UsesStages??null,isInError:source.IsInError??null,expectedParcelCount:1,
    observedParcelCount:new Set(events.filter(x=>!x.placeholder&&x.parcelNumber!==null).map(x=>x.parcelNumber)).size,
    events,milestoneTimes:Object.fromEntries(MILESTONES.map(k=>[k,providerTime(source[k])]))};
  const result={...data,fetchedAt:new Date(fetchedAt).toISOString(),normalizedDigest:hash(normalizationFacts(data)),
    interpretation:interpret(data,b,fetchedAt)};
  canonical(result,LIVE_CARRIER_LIMITS.receiptBytes,5000);
  return freeze(result);
}

export function assertNormalizedCarrierObservation(value,binding) {
  const v=clean(value,LIVE_CARRIER_LIMITS.receiptBytes,5000),b=bindingBasis(binding);
  if (!exact(v,['schema','normalizerVersion','bindingGeneration','reportedStage','usesStages','isInError','expectedParcelCount',
      'observedParcelCount','events','milestoneTimes','fetchedAt','normalizedDigest','interpretation']) ||
      v.schema!==NORMALIZED_SCHEMA || v.normalizerVersion!==LIVE_CARRIER_NORMALIZER || v.bindingGeneration!==b.generation ||
      v.reportedStage!==code(v.reportedStage) || ![true,false,null].includes(v.usesStages) || ![true,false,null].includes(v.isInError) ||
      v.expectedParcelCount!==1 || !iso(v.fetchedAt) || !Array.isArray(v.events) || v.events.length>LIVE_CARRIER_LIMITS.events ||
      !exact(v.milestoneTimes,MILESTONES)) fail();
  const pairs=new Set(); let previous='';
  for (const event of v.events) {
    if (!exact(event,['parcelNumber','courierId','timestamp','statusCode','statusCodeType','deliveryType','placeholder','identity','contentDigest'])) fail();
    for (const key of ['parcelNumber','courierId','statusCode','statusCodeType','deliveryType']) if (event[key]!==code(event[key])) fail();
    validateTime(event.timestamp);
    if (event.placeholder!==(event.parcelNumber!==null&&event.parcelNumber===b.orderLineId) ||
        event.identity!==eventIdentity(event,b.generation) || event.contentDigest!==eventContent(event)) fail();
    const pair=event.identity+':'+event.contentDigest;
    if (pairs.has(pair) || previous&&pair.localeCompare(previous)<0) fail();
    pairs.add(pair);previous=pair;
  }
  for (const value of Object.values(v.milestoneTimes)) validateTime(value);
  if (v.observedParcelCount!==new Set(v.events.filter(x=>!x.placeholder&&x.parcelNumber!==null).map(x=>x.parcelNumber)).size ||
      v.normalizedDigest!==hash(normalizationFacts(v)) || !same(v.interpretation,interpret(v,b,Date.parse(v.fetchedAt)))) fail();
  return v;
}

export function trackingBindingVersion(binding) {
  const b=clean(binding,16384,1000);
  return hash(Object.fromEntries(Object.entries(b).filter(([key])=>!['version','status'].includes(key))));
}

const BINDING_FIELDS = ['schema','id','workspaceId','order','connectionId','accountId','environment',
  'credentialAdmissionRequestId','credentialReceiptHash','credentialGeneration','orderLineId','parcelNumber','parcelCount',
  'generation','bookedAt','generationStartedAt','evidenceRef','linkAssurance','reviewedBy','reviewedAt','predecessorId','version','status'];
const OPERATION_FIELDS = ['schema','permission','workspaceId','requestId','ownerId','sessionVersion','sessionFingerprint','issuedAt',
  'bindingId','bindingVersion','connectionId','accountId','environment','credentialAdmissionRequestId','credentialReceiptHash',
  'credentialGeneration','termsReference','reviewBasisRevision','expiresAt','maxTokenRequests','maxTrackingRequests','maxSpendMinor',
  'maxAiRequests','bookingAllowed','labelsAllowed','messagesAllowed'];
const APPROVAL_FIELDS = ['id','type','workspaceId','action','reason','financialImpact','expectedBenefit','risk','source','payload',
  'evidence','agentId','requestedBy','revision','history','status','workStatus','createdAt','decidedAt','decidedBy',
  'executedExternally','executionStatus','requestIdentity','revocation'];
const READ_FIELDS = ['schema','id','requestId','workspaceId','provider','connectionId','accountId','environment','bindingId',
  'bindingVersion','bindingGeneration','credentialAdmissionRequestId','credentialReceiptHash','credentialGeneration','approvalId',
  'operationHash','predecessorRevision','actorId','sessionVersion','sessionFingerprint','reservedAt','finishedAt','status','reason',
  'retryAfter','source','transportAssurance','linkAssurance','rawResponseDigest','observation','receiptDigest'];
const scopeTree = (root,workspaceId) => {
  const pending=[root];let count=0;
  while (pending.length) {
    const value=pending.pop();
    if (!value || typeof value!=='object') continue;
    if (++count>30000) fail('source_bound_exceeded');
    if (!Array.isArray(value) && !evidenceInWorkspace(value,workspaceId)) fail('scope_invalid');
    for (const child of Object.values(value)) if (child && typeof child==='object') pending.push(child);
  }
};
function validBinding(binding,workspaceId,now) {
  const b=bindingBasis(binding);
  if (!exact(b,BINDING_FIELDS) || b.schema!==BINDING_SCHEMA || b.workspaceId!==workspaceId ||
      !/^p2g_binding_[a-f0-9-]{36}$/.test(b.id) || !uuid(b.id.slice('p2g_binding_'.length)) ||
      !exact(b.order,['internalId','provider','account','externalId']) || !Object.values(b.order).every(identity) ||
      ![b.connectionId,b.accountId,b.reviewedBy].every(ref) || b.environment!=='live' ||
      !uuid(b.credentialAdmissionRequestId) || ![b.credentialReceiptHash,b.credentialGeneration,b.version].every(digest) ||
      typeof b.evidenceRef!=='string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(b.evidenceRef) ||
      b.linkAssurance!=='owner_reviewed' || !iso(b.reviewedAt) || Date.parse(b.reviewedAt)>now ||
      !['proposed','active','superseded'].includes(b.status) ||
      !(b.predecessorId===null || typeof b.predecessorId==='string'&&/^p2g_binding_[a-f0-9-]{36}$/.test(b.predecessorId)) ||
      b.version!==trackingBindingVersion(b)) fail('binding_invalid');
  for (const date of [b.bookedAt,b.generationStartedAt]) if (date!==null&&Date.parse(date)>Date.parse(b.reviewedAt)) fail('binding_time_invalid');
  scopeTree(b,workspaceId);
  return b;
}
function operation(value,binding,workspaceId,now) {
  if (!exact(value,OPERATION_FIELDS) || value.schema!==OPERATION_SCHEMA || value.permission!=='one_tracking_read_only' ||
      value.workspaceId!==workspaceId || !uuid(value.requestId) || !ref(value.ownerId) ||
      !Number.isSafeInteger(value.sessionVersion) || value.sessionVersion<1 || !digest(value.sessionFingerprint) ||
      !iso(value.issuedAt) || !iso(value.expiresAt) || Date.parse(value.issuedAt)>now ||
      Date.parse(value.expiresAt)<=Date.parse(value.issuedAt) || Date.parse(value.expiresAt)-Date.parse(value.issuedAt)>300000 ||
      !ref(value.termsReference) || !uuid(value.reviewBasisRevision) || value.bindingId!==binding.id || value.bindingVersion!==binding.version ||
      ['connectionId','accountId','environment','credentialAdmissionRequestId','credentialReceiptHash','credentialGeneration'].some(k=>value[k]!==binding[k]) ||
      value.requestId===value.credentialAdmissionRequestId || value.maxTokenRequests!==1 || value.maxTrackingRequests!==1 ||
      value.maxSpendMinor!==0 || value.maxAiRequests!==0 || value.bookingAllowed!==false || value.labelsAllowed!==false ||
      value.messagesAllowed!==false || value.ownerId!==binding.reviewedBy || Date.parse(value.issuedAt)<Date.parse(binding.reviewedAt)) fail('operation_invalid');
  return value;
}
function approval(value,bindings,workspaceId,now) {
  scopeTree(value,workspaceId);
  const fields=[...APPROVAL_FIELDS,...(Object.hasOwn(value,'decisionEvidence')?['decisionEvidence']:[])];
  if (!exact(value,fields) || value.type!==APPROVAL_TYPE || value.workspaceId!==workspaceId ||
      typeof value.id!=='string' || !/^approval_[a-f0-9-]{36}$/.test(value.id) || !uuid(value.id.slice(9)) ||
      value.financialImpact!==0 || value.source!=='parcel2go-tracking-review' || value.revision!==1 ||
      !Array.isArray(value.evidence) || value.evidence.length!==0 || value.executedExternally!==false ||
      value.executionStatus!=='not_connected' || !iso(value.createdAt) || Date.parse(value.createdAt)>now ||
      !exact(value.payload,['operation','operationHash','binding'])) fail('approval_invalid');
  for (const k of ['action','reason','expectedBenefit','risk']) if (typeof value[k]!=='string' || value[k].length<1 || value[k].length>1000) fail('approval_invalid');
  const binding=bindings.get(value.payload.binding?.id);
  if (!binding) fail('approval_binding_missing');
  const snapshot=validBinding(value.payload.binding,workspaceId,now),op=operation(value.payload.operation,binding,workspaceId,now);
  if (snapshot.version!==binding.version || value.payload.operationHash!==hash(op) || value.requestedBy!==op.ownerId ||
      value.agentId!==op.ownerId || Date.parse(value.createdAt)<Date.parse(op.issuedAt) || Date.parse(value.createdAt)>=Date.parse(op.expiresAt)) fail('approval_invalid');
  const request=value.requestIdentity;
  if (!exact(request,['schema','requestId','workspaceId','actorId','contentSha256']) || request.schema!=='runvara-approval-request/v1' ||
      request.requestId!==op.requestId || request.workspaceId!==workspaceId || request.actorId!==op.ownerId ||
      request.contentSha256!==hash({type:value.type,payload:value.payload})) fail('approval_invalid');
  const history=[];
  if (value.status==='pending') {
    if (value.decidedAt!==null || value.decidedBy!==null || Object.hasOwn(value,'decisionEvidence') || value.workStatus!=='REQUIRES APPROVAL') fail('approval_invalid');
  } else {
    if (!['approved','rejected'].includes(value.status) || !iso(value.decidedAt) || Date.parse(value.decidedAt)<Date.parse(value.createdAt) ||
        Date.parse(value.decidedAt)>=Date.parse(op.expiresAt) || Date.parse(value.decidedAt)>now || value.decidedBy!==op.ownerId ||
        value.workStatus!==(value.status==='approved'?'BLOCKED':'COMPLETED')) fail('approval_invalid');
    const expected={schema:'runvara-parcel2go-tracking-decision/v1',operationHash:value.payload.operationHash,
      sessionFingerprint:op.sessionFingerprint,ownerId:op.ownerId,workspaceId,revision:1,decision:value.status,at:value.decidedAt};
    if (!same(value.decisionEvidence,expected)) fail('approval_invalid');
    history.push({revision:1,status:value.status,actor:op.ownerId,at:value.decidedAt});
  }
  if (value.revocation!==null) {
    const rev=value.revocation;
    if (!exact(rev,['schema','requestId','operationHash','workspaceId','actorId','sessionFingerprint','at']) ||
        rev.schema!=='runvara-parcel2go-tracking-revocation/v1' || rev.requestId!==op.requestId ||
        rev.operationHash!==value.payload.operationHash || rev.workspaceId!==workspaceId || rev.actorId!==op.ownerId ||
        rev.sessionFingerprint!==op.sessionFingerprint || !iso(rev.at) || Date.parse(rev.at)>now ||
        Date.parse(rev.at)<Date.parse(value.decidedAt??value.createdAt)) fail('approval_revocation_invalid');
    history.push({revision:1,status:'revoked',actor:op.ownerId,at:rev.at});
  }
  if (!same(value.history,history)) fail('approval_history_invalid');
  return value;
}
function readRecord(read,bindings,approvals,workspaceId,now) {
  if (!exact(read,READ_FIELDS) || read.schema!==READ_SCHEMA || !uuid(read.requestId) || read.id!=='p2g_read_'+read.requestId ||
      read.workspaceId!==workspaceId || read.provider!=='parcel2go' || read.environment!=='live' ||
      !uuid(read.predecessorRevision) || !iso(read.reservedAt) || Date.parse(read.reservedAt)>now ||
      !['reserved','completed','unavailable','revoked'].includes(read.status) ||
      typeof read.reason!=='string' || !/^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(read.reason) ||
      read.linkAssurance!=='owner_reviewed' || !(read.retryAfter===null||iso(read.retryAfter)) ||
      read.receiptDigest!==hash(Object.fromEntries(Object.entries(read).filter(([k])=>k!=='receiptDigest')))) fail('read_invalid');
  const binding=bindings.get(read.bindingId),a=approvals.get(read.approvalId),op=a?.payload.operation;
  if (!binding || !a || a.status!=='approved' || a.requestIdentity.requestId!==read.requestId ||
      ['connectionId','accountId','environment','credentialAdmissionRequestId','credentialReceiptHash','credentialGeneration'].some(k=>read[k]!==binding[k]) ||
      read.bindingVersion!==binding.version || read.bindingGeneration!==binding.generation || read.operationHash!==a.payload.operationHash ||
      read.actorId!==op.ownerId || read.sessionVersion!==op.sessionVersion || read.sessionFingerprint!==op.sessionFingerprint ||
      Date.parse(read.reservedAt)<Date.parse(a.decidedAt) || Date.parse(read.reservedAt)>=Date.parse(op.expiresAt) ||
      a.revocation&&Date.parse(read.reservedAt)>Date.parse(a.revocation.at)) fail('read_binding_invalid');
  if (read.status==='reserved') {
    if (read.finishedAt!==null || read.reason!=='awaiting_result' || read.retryAfter!==null) fail('read_invalid');
  } else if (!iso(read.finishedAt) || Date.parse(read.finishedAt)<Date.parse(read.reservedAt) || Date.parse(read.finishedAt)>now) fail('read_time_invalid');
  if (read.retryAfter!==null && (read.finishedAt===null || Date.parse(read.retryAfter)<Date.parse(read.reservedAt))) fail('read_invalid');
  if (read.status==='completed') {
    if (read.reason!=='received' || read.source!==SOURCE || read.transportAssurance!=='authenticated_live_http' ||
        !digest(read.rawResponseDigest) || read.retryAfter!==null || Date.parse(read.finishedAt)>=Date.parse(op.expiresAt) ||
        a.revocation&&Date.parse(read.finishedAt)>=Date.parse(a.revocation.at)) fail('read_provenance_invalid');
    const observation=assertNormalizedCarrierObservation(read.observation,binding);
    if (Date.parse(observation.fetchedAt)<Date.parse(read.reservedAt) || Date.parse(observation.fetchedAt)>Date.parse(read.finishedAt) ||
        observation.interpretation.reason==='empty_results') fail('read_provenance_invalid');
  } else if ([read.source,read.transportAssurance,read.rawResponseDigest,read.observation].some(x=>x!==null)) fail('read_provenance_invalid');
  if (read.status==='revoked' && (read.reason!=='permission_revoked' || !a.revocation || read.finishedAt!==a.revocation.at)) fail('read_invalid');
  canonical(read,LIVE_CARRIER_LIMITS.receiptBytes,6000);
  scopeTree(read,workspaceId);
  return read;
}

// Persistent data is revalidated after every restart. No current login is
// needed to prove who approved an historical read; current applicability is
// checked separately against the present order/connection/binding generation.
export function assertRetainedCarrierState(state,workspaceId,now) {
  if (!plain(state) || !epoch(now) || state.workspace?.id!==workspaceId ||
      !evidenceInWorkspace(state,workspaceId) || !evidenceInWorkspace(state.workspace,workspaceId)) fail('scope_invalid');
  const value=state.channelData?.parcel2go?.tracking;
  if (value===undefined) return null;
  if (workspaceId!==W) fail('scope_invalid');
  const tracking=clean(value,LIVE_CARRIER_LIMITS.stateBytes);
  scopeTree(tracking,workspaceId);
  // These current authoritative collections may not smuggle a foreign scope
  // through a valid-looking link. The quiet owner boundary additionally checks
  // the full workspace; its stricter invariant is never relaxed here.
  for (const [key,bytes,nodes] of [['orders',2097152,40000],['connections',131072,5000],['parcel2goLiveQuoteRuns',131072,5000]]) {
    if (state[key]!==undefined) scopeTree(clean(state[key],bytes,nodes),workspaceId);
  }
  if (!exact(tracking,['schema','workspaceId','bindings','reads']) || tracking.schema!==LIVE_CARRIER_STATE_SCHEMA ||
      tracking.workspaceId!==workspaceId || !Array.isArray(tracking.bindings) || tracking.bindings.length>LIVE_CARRIER_LIMITS.bindings ||
      !Array.isArray(tracking.reads) || tracking.reads.length>LIVE_CARRIER_LIMITS.reads) fail('source_invalid');
  const bindings=new Map(),generations=new Set(),activeOrders=new Set(),parcelOrders=new Map();
  for (const value of tracking.bindings) {
    const b=validBinding(value,workspaceId,now);
    if (bindings.has(b.id) || generations.has(b.generation)) fail('binding_conflict');
    if (b.predecessorId!==null) {
      const prior=bindings.get(b.predecessorId);
      if (!prior || prior.order.internalId!==b.order.internalId || !same(prior.order,b.order) || Date.parse(prior.reviewedAt)>Date.parse(b.reviewedAt)) fail('binding_history_invalid');
    }
    if (b.status==='active') {
      if (activeOrders.has(b.order.internalId)) fail('binding_conflict');
      activeOrders.add(b.order.internalId);
    }
    const parcelKey=JSON.stringify([b.connectionId,b.accountId,b.orderLineId,b.parcelNumber]);
    if (parcelOrders.has(parcelKey)&&parcelOrders.get(parcelKey)!==b.order.internalId) fail('binding_conflict');
    parcelOrders.set(parcelKey,b.order.internalId);generations.add(b.generation);bindings.set(b.id,b);
  }
  if (!Array.isArray(state.approvals) || state.approvals.length>5000) fail('approval_invalid');
  const approvals=new Map(),requests=new Set(),referenced=new Set();
  for (const value of state.approvals.filter(x=>x?.type===APPROVAL_TYPE)) {
    const a=approval(clean(value,32768,5000),bindings,workspaceId,now);
    if (approvals.has(a.id) || requests.has(a.requestIdentity.requestId) || state.approvals.filter(x=>x?.id===a.id).length!==1) fail('approval_conflict');
    approvals.set(a.id,a);requests.add(a.requestIdentity.requestId);referenced.add(a.payload.binding.id);
  }
  for (const b of bindings.values()) if (!referenced.has(b.id) || b.status!=='proposed'&&
      ![...approvals.values()].some(a=>a.payload.binding.id===b.id&&a.status==='approved')) fail('binding_approval_missing');
  const readIds=new Set(),readRequests=new Set();let last=-1;
  for (const value of tracking.reads) {
    const read=readRecord(value,bindings,approvals,workspaceId,now);
    if (readIds.has(read.id) || readRequests.has(read.requestId) || Date.parse(read.reservedAt)<last) fail('read_conflict');
    last=Date.parse(read.reservedAt);readIds.add(read.id);readRequests.add(read.requestId);
  }
  return tracking;
}

function currentContext(state,workspaceId) {
  if (state.carrierContext!==undefined) {
    const context=contexts.get(state.carrierContext);
    if (!context || context.workspaceId!==workspaceId) fail('current_context_invalid');
    if (context.unavailable) fail(context.unavailable);
    return context;
  }
  const connections=clean(state.connections??[],131072,5000),runs=clean(state.parcel2goLiveQuoteRuns??[],131072,5000);
  if (!Array.isArray(connections) || connections.length>100 || !Array.isArray(runs) || runs.length>100) fail('current_context_invalid');
  scopeTree(connections,workspaceId);scopeTree(runs,workspaceId);
  const selected=connections.filter(x=>x?.provider==='parcel2go-live');
  const live=selected.map(c=>{
    if (!plain(c) || !ref(c.id) || connections.filter(x=>x?.id===c.id).length!==1 ||
        !exact(c.metadata,['account','environment','admissionRequestId']) || c.metadata.environment!=='live' ||
        !ref(c.metadata.account) || !uuid(c.metadata.admissionRequestId) || typeof c.encryptedCredentials!=='string' ||
        c.encryptedCredentials.length<1 || c.encryptedCredentials.length>32768) fail('current_context_invalid');
    const admissions=runs.filter(r=>r?.requestId===c.metadata.admissionRequestId);
    if (admissions.length!==1) fail('current_context_invalid');
    const a=admissions[0],binding={workspaceId,connectionId:c.id,accountId:c.metadata.account,environment:'live'},generation=hash(c);
    if (a.operation!=='admit_credentials' || a.status!=='completed' || a.connectionId!==c.id || a.accountId!==c.metadata.account ||
        a.environment!=='live' || !ref(a.termsReference) || !digest(a.admissionSessionFingerprint) || a.connectionHash!==generation ||
        a.fingerprint!==hash(['live-credential-admission/v1',binding,a.admissionSessionFingerprint])) fail('current_context_invalid');
    return {connectionId:c.id,accountId:c.metadata.account,environment:'live',credentialAdmissionRequestId:a.requestId,
      credentialReceiptHash:hash(a),credentialGeneration:generation,termsReference:a.termsReference};
  });
  const accounts=connections.filter(x=>plain(x)&&typeof x.provider==='string').map(x=>({provider:x.provider,
    account:x.metadata?.shopDomain??x.metadata?.account??null}));
  const settings=clean(state.connectionSettings??{},32768,1000);scopeTree(settings,workspaceId);
  return freeze({workspaceId,live,accounts,disconnected:settings['parcel2go-live']?.disconnected===true||settings.parcel2go?.disconnected===true});
}

// A detached reasoning input needs current hashes, never the encrypted envelope.
// This unforgeable, ephemeral handle is not persisted or returned to the UI.
export function minimizeCarrierContext(state,workspaceId) {
  if (!plain(state) || state.workspace?.id!==workspaceId || !evidenceInWorkspace(state,workspaceId)) fail('scope_invalid');
  const handle=Object.freeze({schema:'runvara-carrier-context/v1'});
  let context;
  try {context=currentContext(state,workspaceId);}
  catch (error) {context=Object.freeze({workspaceId,unavailable:error.reason==='scope_invalid'?'scope_invalid':'current_context_invalid'});}
  contexts.set(handle,context);return handle;
}

function applicable(binding,state,context) {
  if (binding.status!=='active' || context.disconnected || context.live.length!==1) return false;
  const connection=context.live[0];
  if (['connectionId','accountId','environment','credentialAdmissionRequestId','credentialReceiptHash','credentialGeneration'].some(k=>binding[k]!==connection[k])) return false;
  const orders=clean(state.orders??[],2097152,40000);
  if (!Array.isArray(orders) || orders.length>5000) fail('order_context_invalid');
  scopeTree(orders,binding.workspaceId);
  const matches=orders.filter(x=>x?.id===binding.order.internalId);
  if (matches.length!==1) return false;
  const row=matches[0],accountRows=context.accounts.filter(x=>x.provider===row.provider),connected=accountRows.length===1?accountRows[0].account:null;
  const account=row.shopDomain??row.accountId??row.account??connected;
  if (row.provider!==binding.order.provider || !identity(row.externalId) || row.externalId!==binding.order.externalId || account!==binding.order.account ||
      accountRows.length>1 || connected!==null&&connected!==binding.order.account) return false;
  return orders.filter(x=>x?.provider===row.provider && x.externalId===binding.order.externalId &&
    (x.shopDomain??x.accountId??x.account??connected)===binding.order.account).length===1;
}
function retainedConflict(completed) {
  const events=new Map();let latestEvent=-1,deliverySeen=false;
  for (const read of completed) {
    const observation=read.observation,meaning=observation.interpretation;
    for (const event of observation.events) {
      if (events.has(event.identity)&&events.get(event.identity)!==event.contentDigest) return 'retained_event_conflict';
      events.set(event.identity,event.contentDigest);
    }
    // A later retrieval cannot resolve an earlier delivery or event by quietly
    // replacing it with an older, positive report for the same generation.
    if (deliverySeen&&Object.hasOwn(STAGES,observation.reportedStage)&&
        !['Delivered','MajorError'].includes(observation.reportedStage)) return 'carrier_stage_regression';
    if (meaning.qualification==='dated_event') {
      const eventAt=Date.parse(meaning.eventAt);
      if (eventAt<latestEvent) return 'carrier_event_regression';
      latestEvent=eventAt;deliverySeen ||= meaning.deliveryReported;
    }
  }
  return null;
}
function observationFor(binding,reads,state,context,now) {
  const latest=reads.at(-1),completed=reads.filter(x=>x.status==='completed'),last=completed.at(-1);
  const history=last?{sourceRef:last.id,reportedStage:last.observation.reportedStage,kind:last.observation.interpretation.kind,
    eventAt:last.observation.interpretation.eventAt,fetchedAt:last.observation.fetchedAt}:null;
  const order={internalId:binding.order.internalId,provider:binding.order.provider,externalId:binding.order.externalId};
  const base={bindingId:binding.id,order,sourceRef:latest?.id??null,linkAssurance:'owner_reviewed',
    status:'unavailable',reason:'read_missing',kind:'stage_unknown',reportedStage:null,eventAt:null,
    fetchedAt:null,qualification:'unknown',handoverSupported:false,deliveryReported:false,history};
  if (!applicable(binding,state,context)) return {...base,status:'link_review',reason:'current_binding_changed'};
  if (!latest) return base;
  if (latest.status!=='completed') return {...base,reason:latest.status==='reserved'?'attempt_indeterminate':
    latest.status==='revoked'?'attempt_revoked':'latest_read_unavailable'};
  const data=latest.observation,meaning=data.interpretation;
  const current={...base,kind:meaning.kind,reportedStage:data.reportedStage,eventAt:meaning.eventAt,
    fetchedAt:data.fetchedAt,qualification:meaning.qualification,reason:meaning.reason};
  if (completed.slice(0,-1).some(r=>['issue','conflict'].includes(r.observation.interpretation.qualification)))
    return {...current,status:'conflict',reason:'earlier_issue_unresolved'};
  const conflict=retainedConflict(completed);
  if (conflict) return {...current,status:'conflict',reason:conflict};
  if (meaning.qualification==='conflict') return {...current,status:'conflict'};
  if (meaning.qualification==='issue') return {...current,status:'issue'};
  if (now-Date.parse(data.fetchedAt)>=LIVE_CARRIER_FRESHNESS_MS) return {...current,status:'stale',reason:'receipt_stale'};
  if (meaning.qualification!=='dated_event') return {...current,status:'qualified'};
  return {...current,status:'current',handoverSupported:meaning.handoverSupported,deliveryReported:meaning.deliveryReported};
}

export function projectRetainedCarrierMemory(state,workspaceId,now=Date.now()) {
  const base={schema:'runvara-carrier-memory/v1',mode:'saved_live_evidence',coverage:'not_supplied',
    asOf:epoch(now)?now:0,observations:[],scopeValid:true,executionAllowed:false,externalWrites:false};
  try {
    const tracking=assertRetainedCarrierState(state,workspaceId,now);
    if (!tracking) return freeze(base);
    const context=currentContext(state,workspaceId),observations=[];
    const latestBindings=new Map();
    for (const binding of tracking.bindings) if (binding.status!=='superseded') {
      const prior=latestBindings.get(binding.order.internalId);
      if (!prior || binding.status==='active' || prior.status!=='active') latestBindings.set(binding.order.internalId,binding);
    }
    for (const binding of latestBindings.values()) observations.push(observationFor(binding,
      tracking.reads.filter(r=>r.bindingId===binding.id),state,context,now));
    return freeze({...base,coverage:'partial',observations});
  } catch (error) {
    return freeze({...base,coverage:'unavailable',scopeValid:error.reason!=='scope_invalid'});
  }
}
