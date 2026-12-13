// Read-only preparation boundary for explicitly composed protected staging.
// No environment discovery, default reader, HTTP route, issuance or persistence.
import {createHash} from 'node:crypto';
import {projectBusinessMemory} from './business-memory.mjs';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {inspectSyntheticProtectedStagingQualification} from './business-memory-reconciliation-staging.mjs';
import {isProtectedStagingReconciliationAdapter,assertProtectedStagingCommitPermit} from './business-memory-reconciliation-staging-adapter.mjs';
import {MEMORY_PAYMENT_SOURCE_TTL_MS} from './business-memory-payment-source.mjs';

const key=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const commit=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<253402300799999;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,fields)=>plain(value)&&Reflect.ownKeys(value).length===fields.length&&fields.every(field=>{
 const descriptor=Object.getOwnPropertyDescriptor(value,field);return descriptor?.enumerable&&Object.hasOwn(descriptor,'value');
});
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
 Object.fromEntries(Object.keys(value).sort().map(field=>[field,canonical(value[field])])):value;
const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const fail=code=>{throw Object.assign(new Error(code),{code});};

export function isStagingProposalSelection(input) {
 return exact(input, ['proposalId', 'version', 'sourceObservedAt', 'snapshotDigest']) &&
  key(input.proposalId) && digest(input.version) && time(input.sourceObservedAt) && digest(input.snapshotDigest);
}

function owner(state,session){
 if(!state||state.workspace?.id!==session.workspaceId||!Array.isArray(state.users)||!evidenceInWorkspace(state,session.workspaceId))
  fail('MEMORY_SCOPE_DENIED');
 const matches=state.users.filter(user=>user.id===session.userId),user=matches[0];
 if(matches.length!==1||user.role!=='owner'||user.active!==true||user.passwordChangeRequired||user.sessionVersion!==session.sessionVersion)
  fail('MEMORY_OWNER_REQUIRED');
}

export function createMemoryStagingReadService(options){
 if(!exact(options,['context','store','adapter','clock']))fail('MEMORY_STAGING_SERVICE_INVALID');
 const {context,store,adapter,clock}=options;
 if(!exact(context,['environment','serviceId','releaseCommit'])||!Object.isFrozen(context)||
  context.environment!=='protected_staging'||!key(context.serviceId)||!commit(context.releaseCommit)||
  !store||typeof store.get!=='function'||!isProtectedStagingReconciliationAdapter(adapter)||typeof clock!=='function')
  fail('MEMORY_STAGING_SERVICE_INVALID');
 const composition=Object.freeze({...context});
 const readWorkspace=store.get.bind(store);
 const currentTime=()=>{try{const now=clock();if(!time(now))fail('MEMORY_STAGING_SERVICE_INVALID');return now;}
  catch{fail('MEMORY_STAGING_SERVICE_INVALID');}};
 async function authorizedSnapshot(session){
  // The store is an explicitly supplied capability. Never fall back to an
  // ambient database, secret, provider connection or mutable cached workspace.
  let state;
  try{state=await readWorkspace(session.workspaceId,{exactSnapshot:true});}catch{fail('MEMORY_STAGING_READ_UNAVAILABLE');}
  owner(state,session);return state;
 }
 function reviewed(state,input,now){
  const projection=projectBusinessMemory(state,now),proposal=projection.reconciliation.items.find(item=>item.id===input.proposalId&&item.version===input.version);
  if(!proposal||proposal.status!=='reviewed'||!proposal.resolutionEligible)fail('MEMORY_RECONCILIATION_CONFLICT');
  return proposal;
 }
 return Object.freeze({
  async read(session,input){
   if(!exact(session,['workspaceId','userId','sessionVersion'])||![session.workspaceId,session.userId].every(key)||
    !Number.isSafeInteger(session.sessionVersion)||session.sessionVersion<1)fail('MEMORY_SCOPE_DENIED');
   if(!isStagingProposalSelection(input))fail('MEMORY_RECORD_INVALID');
   const ownerSession=Object.freeze({...session}),selection=Object.freeze({...input}),startedAt=currentTime();
   const beforeState=await authorizedSnapshot(ownerSession);
   const admittedAt=currentTime();
   const before=reviewed(beforeState,selection,admittedAt);
   if(admittedAt<startedAt||selection.sourceObservedAt<=before.sourceObservedAt||selection.sourceObservedAt>admittedAt||
    selection.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS<=admittedAt||selection.snapshotDigest===before.snapshotDigest)
    fail('MEMORY_RECONCILIATION_CONFLICT');
   const scope=Object.freeze({workspaceId:ownerSession.workspaceId,domain:before.domain,provider:before.provider,account:before.account,
    collection:before.collection,proposalId:before.id,proposalVersion:before.version,sourceObservedAt:selection.sourceObservedAt,snapshotDigest:selection.snapshotDigest});
   const prepared=await adapter.read({context:composition,scope});
   const readCompletedAt=currentTime();if(readCompletedAt<admittedAt)fail('MEMORY_STAGING_SERVICE_INVALID');
   const afterState=await authorizedSnapshot(ownerSession);
   const finishedAt=currentTime();
   const after=reviewed(afterState,selection,finishedAt);
   if(finishedAt<readCompletedAt||hash(before)!==hash(after)||selection.sourceObservedAt+MEMORY_PAYMENT_SOURCE_TTL_MS<=finishedAt)
    fail('MEMORY_RECONCILIATION_CONFLICT');
   // Re-evaluate expiry after the final retained authority/source read. The
   // separate recording step must also enforce its opaque commit-time permit.
   const inspection=inspectSyntheticProtectedStagingQualification(prepared?.qualification,scope,finishedAt);
   if(inspection.status!=='verified'||inspection.serviceId!==composition.serviceId||inspection.releaseCommit!==composition.releaseCommit)
    fail('MEMORY_STAGING_QUALIFICATION_INVALID');
   assertProtectedStagingCommitPermit(prepared.commitPermit,{qualification:prepared.qualification,scope});
   return Object.freeze({schema:'business-memory-staging-preparation/v1',status:'prepared',
    qualification:prepared.qualification,commitPermit:prepared.commitPermit,
    inspection:Object.freeze({schema:inspection.schema,status:inspection.status,domain:scope.domain,reason:inspection.reason,qualification:inspection.qualification,
     liveBinding:inspection.liveBinding,serviceId:inspection.serviceId,releaseCommit:inspection.releaseCommit,
     productionReady:false,externalWrites:false}),productionReady:false,externalWrites:false});
  }
 });
}
