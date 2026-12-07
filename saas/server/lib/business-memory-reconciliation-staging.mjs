// Synthetic protected-staging qualification for one reconciliation source.
// These opaque process-local tokens model independently verified non-secret
// metadata. They are not credentials or proof of a live production binding.
import {createHash} from 'node:crypto';

export const MEMORY_STAGING_METADATA_TTL_MS=300000;
const bindings=new WeakMap(),readbacks=new WeakMap(),qualifications=new WeakMap();
// Track provenance for the lifetime of the tokens, including qualifications
// reissued from the same adapter observations.
const guardedObservations = new WeakSet();
const guardedQualifications = new WeakSet();
export function requireStagingCommitPermit(binding, readback) {
  if (!bindings.has(binding) || !readbacks.has(readback)) fail();
  guardedObservations.add(binding);
  guardedObservations.add(readback);
}
export function requiresStagingCommitPermit(qualification) {
  return guardedQualifications.has(qualification);
}
const key=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const commit=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<253402300799999;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,fields)=>plain(value)&&Reflect.ownKeys(value).length===fields.length&&fields.every(field=>Object.hasOwn(value,field)&&
  Object.getOwnPropertyDescriptor(value,field)?.get===undefined&&Object.getOwnPropertyDescriptor(value,field)?.set===undefined);
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(field=>[field,canonical(value[field])])):value;
const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const fail=()=>{throw Object.assign(new TypeError('Invalid synthetic protected-staging qualification'),{code:'MEMORY_STAGING_QUALIFICATION_INVALID'});};
const bindingFields=['schema','workspaceId','environment','serviceId','releaseCommit','provider','account','providerObjectId',
  'accessMode','observedAt','expiresAt','verifierRef','evidenceDigest'];
const readbackFields=['schema','workspaceId','environment','serviceId','releaseCommit','provider','account','providerObjectId',
  'collection','sourceObservedAt','snapshotDigest','observedAt','expiresAt','verifierRef','evidenceDigest'];
const scopeFields=['workspaceId','domain','provider','account','collection','proposalId','proposalVersion','sourceObservedAt','snapshotDigest'];

function lifetime(input){
  return time(input.observedAt)&&time(input.expiresAt)&&input.expiresAt>input.observedAt&&
    input.expiresAt-input.observedAt<=MEMORY_STAGING_METADATA_TTL_MS;
}
function token(schema,map,snapshot){
  const value=freeze(structuredClone(snapshot)),receipt=Object.freeze({schema,reference:hash(value)});
  map.set(receipt,value);return receipt;
}

export function issueSyntheticProtectedStagingBinding(input){
  if(!exact(input,bindingFields)||input.schema!=='business-memory-synthetic-staging-binding/v1'||
    !key(input.workspaceId)||input.environment!=='protected_staging'||![input.serviceId,input.provider,input.account,
      input.providerObjectId,input.verifierRef].every(key)||!commit(input.releaseCommit)||input.accessMode!=='read_only'||
    !digest(input.evidenceDigest)||!lifetime(input))fail();
  return token('business-memory-synthetic-staging-binding-receipt/v1',bindings,input);
}

export function issueSyntheticProtectedStagingReadback(input){
  if(!exact(input,readbackFields)||input.schema!=='business-memory-synthetic-staging-readback/v1'||
    !key(input.workspaceId)||input.environment!=='protected_staging'||![input.serviceId,input.provider,input.account,
      input.providerObjectId,input.verifierRef].every(key)||!commit(input.releaseCommit)||
    ![input.collection,input.snapshotDigest,input.evidenceDigest].every(digest)||!time(input.sourceObservedAt)||
    input.sourceObservedAt>input.observedAt||!lifetime(input))fail();
  return token('business-memory-synthetic-staging-readback-receipt/v1',readbacks,input);
}

export function issueSyntheticProtectedStagingQualification(input){
  if(!exact(input,['binding','readback','scope','now'])||!time(input.now)||!exact(input.scope,scopeFields))fail();
  const binding=bindings.get(input.binding),readback=readbacks.get(input.readback),scope=input.scope;
  if(!binding||!readback||!key(scope.workspaceId)||!['payment','carrier'].includes(scope.domain)||
    ![scope.provider,scope.account,scope.proposalId].every(key)||
    ![scope.collection,scope.proposalVersion,scope.snapshotDigest].every(digest)||!time(scope.sourceObservedAt)||
    binding.observedAt>input.now||readback.observedAt>input.now||binding.expiresAt<=input.now||readback.expiresAt<=input.now||
    readback.observedAt<binding.observedAt||binding.verifierRef===readback.verifierRef||binding.evidenceDigest===readback.evidenceDigest)fail();
  for(const field of ['workspaceId','environment','serviceId','releaseCommit','provider','account','providerObjectId'])
    if(binding[field]!==readback[field])fail();
  for(const field of ['workspaceId','provider','account','collection','sourceObservedAt','snapshotDigest'])
    if(readback[field]!==scope[field])fail();
  const basisDigest=hash({binding,readback,scope}),snapshot={...scope,environment:binding.environment,serviceId:binding.serviceId,
    releaseCommit:binding.releaseCommit,providerObjectId:binding.providerObjectId,bindingObservedAt:binding.observedAt,
    readbackObservedAt:readback.observedAt,expiresAt:Math.min(binding.expiresAt,readback.expiresAt),basisDigest};
  const receipt = token('business-memory-synthetic-staging-qualification-receipt/v1',qualifications,snapshot);
  if (guardedObservations.has(input.binding) || guardedObservations.has(input.readback)) {
    guardedQualifications.add(receipt);
  }
  return receipt;
}

export function inspectSyntheticProtectedStagingQualification(receipt,expected,now){
  const base={schema:'business-memory-staging-qualification-inspection/v1',qualification:'synthetic_protected_staging',
    liveBinding:'staging_metadata_only',productionReady:false,externalWrites:false,status:'unverified'};
  const snapshot=receipt&&typeof receipt==='object'?qualifications.get(receipt):null;
  if(!snapshot)return Object.freeze({...base,reason:'trusted_staging_qualification_required'});
  if(!time(now)||!exact(expected,scopeFields)||!key(expected.workspaceId)||!['payment','carrier'].includes(expected.domain)||
    ![expected.provider,expected.account,expected.proposalId].every(key)||
    ![expected.collection,expected.proposalVersion,expected.snapshotDigest].every(digest)||!time(expected.sourceObservedAt))
    return Object.freeze({...base,reason:'expected_staging_scope_invalid'});
  if(scopeFields.some(field=>snapshot[field]!==expected[field]))return Object.freeze({...base,reason:'staging_scope_mismatch'});
  if(snapshot.bindingObservedAt>now||snapshot.readbackObservedAt>now)
    return Object.freeze({...base,reason:'staging_metadata_not_yet_observed'});
  if(snapshot.expiresAt<=now)return Object.freeze({...base,reason:'staging_metadata_expired'});
  return Object.freeze({...base,status:'verified',reason:'matching_independent_staging_metadata',reference:receipt.reference,
    basisDigest:snapshot.basisDigest,releaseCommit:snapshot.releaseCommit,serviceId:snapshot.serviceId,
    bindingObservedAt:snapshot.bindingObservedAt,readbackObservedAt:snapshot.readbackObservedAt,expiresAt:snapshot.expiresAt});
}
