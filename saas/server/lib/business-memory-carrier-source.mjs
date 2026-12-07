// Bounded local qualification of the existing dispatch handover semantics.
// This module has no live carrier reader. Opaque tokens are synthetic fixtures,
// not provider authentication; JSON, normalized orders and label purchases can
// never issue a receipt. No network, credential access or external writes.
import {createHash} from 'node:crypto';

export const MEMORY_CARRIER_RECEIPT_LIMIT=100;
export const MEMORY_CARRIER_FRESHNESS_MS=86400000;
const issued=new WeakMap();
const key=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<253402300799999;
const providers=new Set(['parcel2go','veeqo']);
const ranks=new Map([['drop_off_scanned',1],['carrier_collected',1],['carrier_in_transit',2],['delivered',3]]);
const preAdvice=new Set(['label_created','label_paid','fulfilled','pending']);
const negative=new Set(['cancelled','refunded','returned_to_sender','delivery_failed']);
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,keys)=>plain(value)&&Reflect.ownKeys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)&&
  Object.getOwnPropertyDescriptor(value,k)?.get===undefined&&Object.getOwnPropertyDescriptor(value,k)?.set===undefined);
const fail=()=>{throw Object.assign(new TypeError('Invalid synthetic carrier receipt'),{code:'MEMORY_CARRIER_RECEIPT_INVALID'});};
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const bindingFields=['workspaceId','provider','account','orderRef','booking','bookedAt','trackingRef'];
function validBinding(value){
  return exact(value,bindingFields)&&bindingFields.filter(k=>k!=='bookedAt'&&k!=='provider').every(k=>key(value[k]))&&providers.has(value.provider)&&time(value.bookedAt);
}

// Trusted local composition only. The explicit fixture mode is never a claim
// that the referenced provider account, payment or tracking feed is verified.
export function createSyntheticMemoryCarrierReceipt(input){
  if(!exact(input,['mode','workspaceId','provider','account','capturedAt','booking','events'])||
    input.mode!=='synthetic-carrier-receipt/v1'||!key(input.workspaceId)||!providers.has(input.provider)||!key(input.account)||!time(input.capturedAt)||
    !exact(input.booking,['orderRef','booking','bookedAt','trackingRef','status'])||
    !['orderRef','booking','trackingRef'].every(k=>key(input.booking[k]))||!time(input.booking.bookedAt)||
    !['active','cancelled','refunded'].includes(input.booking.status)||!Array.isArray(input.events)||input.events.length>MEMORY_CARRIER_RECEIPT_LIMIT)fail();
  // Validate the entire collection before retaining anything; never accept a
  // prefix when an unexamined tail may contain a foreign or contradictory row.
  for(const event of input.events){
    if(!exact(event,['id','workspaceId','provider','account','orderRef','booking','trackingRef','observedAt','stage','proofRef'])||
      !['id','workspaceId','account','orderRef','booking','trackingRef','stage','proofRef'].every(k=>key(event[k]))||
      !providers.has(event.provider)||!time(event.observedAt))fail();
  }
  // Read ordering and identical redelivery are not a new evidence version.
  // Keep differing same-ID rows so inspection can reject their contradiction.
  const events=[...new Map(input.events.map(event=>[hash(event),event])).entries()]
    .sort(([a],[b])=>a.localeCompare(b)).map(([,event])=>event);
  const snapshot=freeze(structuredClone({...input,events}));
  const token=Object.freeze({schema:'business-memory-synthetic-carrier-receipt/v1',reference:hash(snapshot)});
  issued.set(token,snapshot);return token;
}

// expected must be bound by trusted local composition to the freshly read
// workspace promise/current label, plus the chosen synthetic source account.
export function inspectMemoryCarrierReceipt(receipt,expected,now){
  const base={schema:'business-memory-carrier-inspection/v1',qualification:'synthetic_only',liveBinding:'unverified',productionReady:false,externalWrites:false,scopeValid:false};
  const result=(reason,extra={})=>Object.freeze({...base,status:'unverified',reason,...extra});
  const source=receipt&&typeof receipt==='object'?issued.get(receipt):null;
  if(!source)return result('trusted_synthetic_receipt_required');
  if(!validBinding(expected)||!time(now))return result('expected_binding_invalid');
  const binding={workspaceId:source.workspaceId,provider:source.provider,account:source.account,
    orderRef:source.booking.orderRef,booking:source.booking.booking,bookedAt:source.booking.bookedAt,trackingRef:source.booking.trackingRef};
  if(['workspaceId','provider','account'].some(k=>binding[k]!==expected[k]))return result('carrier_source_scope_mismatch');
  const identity=hash(expected),sourceRef='synthetic-carrier:'+receipt.reference;
  const provenance={scopeValid:true,identity,sourceRef,provider:source.provider,account:source.account,
    collection:hash([source.workspaceId,source.provider,source.account]),snapshotDigest:receipt.reference,
    capturedAt:source.capturedAt,sourceObservedAt:source.capturedAt,expiresAt:Math.min(source.capturedAt+MEMORY_CARRIER_FRESHNESS_MS,253402300799998)};
  const unavailable=reason=>result(reason,provenance);
  if(bindingFields.some(k=>binding[k]!==expected[k]))return unavailable('current_booking_binding_mismatch');
  if(source.capturedAt>now||source.booking.bookedAt>source.capturedAt)return unavailable('receipt_time_invalid');
  if(now-source.capturedAt>=MEMORY_CARRIER_FRESHNESS_MS)return unavailable('receipt_stale');
  if(source.booking.status!=='active')return unavailable('booking_'+source.booking.status);
  if(!source.events.length)return unavailable('carrier_scan_missing');
  const ids=new Map(),proofs=new Map(),events=[];
  for(const event of source.events){
    if(['workspaceId','provider','account','orderRef','booking','trackingRef'].some(k=>event[k]!==binding[k]))return unavailable('carrier_event_binding_mismatch');
    if(event.observedAt<binding.bookedAt||event.observedAt>source.capturedAt)return unavailable('carrier_event_time_invalid');
    const eventHash=hash(event),proofHash=hash({...event,id:null});
    if(ids.has(event.id)&&ids.get(event.id)!==eventHash||proofs.has(event.proofRef)&&proofs.get(event.proofRef)!==proofHash)return unavailable('carrier_event_conflict');
    if(ids.has(event.id))continue;
    ids.set(event.id,eventHash);proofs.set(event.proofRef,proofHash);events.push(event);
    if(negative.has(event.stage))return unavailable('carrier_'+event.stage);
    if(!ranks.has(event.stage)&&!preAdvice.has(event.stage))return unavailable('carrier_stage_unverified');
  }
  const scans=events.filter(event=>ranks.has(event.stage)).sort((a,b)=>a.observedAt-b.observedAt||a.id.localeCompare(b.id));
  if(!scans.length)return unavailable('carrier_scan_missing');
  for(let i=1;i<scans.length;i++){
    const previous=scans[i-1],current=scans[i];
    if(ranks.get(current.stage)<ranks.get(previous.stage)||current.observedAt===previous.observedAt&&current.stage!==previous.stage)
      return unavailable('carrier_stage_conflict');
  }
  const latest=scans.at(-1);
  return Object.freeze({...base,status:'verified',reason:'matching_synthetic_carrier_scan',...provenance,
    stage:latest.stage,observedAt:latest.observedAt,proofRef:latest.proofRef});
}
