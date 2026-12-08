// Provider-neutral boundary for injected, separately authorized read-only
// metadata capabilities. No provider transport, credential or environment lookup
// lives here. Reader independence is a trusted composition assertion, not
// cryptographic proof that two callbacks are organizationally independent.
// Existing tokens deliberately remain synthetic protected-staging qualification.
import {createHash} from 'node:crypto';
import {issueSyntheticProtectedStagingBinding,issueSyntheticProtectedStagingReadback,
  issueSyntheticProtectedStagingQualification,inspectSyntheticProtectedStagingQualification,
  requireStagingCommitPermit,requiresStagingCommitPermit,MEMORY_STAGING_METADATA_TTL_MS} from './business-memory-reconciliation-staging.mjs';

const adapters=new WeakSet(),permits=new WeakMap(),internalErrors=new WeakSet();
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(x);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const commit=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<253402300799999;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const exact=(x,keys)=>plain(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)&&
  Object.getOwnPropertyDescriptor(x,k)?.get===undefined&&Object.getOwnPropertyDescriptor(x,k)?.set===undefined);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const sha=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const error=code=>{const value=Object.assign(new Error(code),{code});internalErrors.add(value);return value;};
const fail=(code='MEMORY_STAGING_ADAPTER_INVALID')=>{throw error(code);};
const clockTime=clock=>{try{const now=clock();if(!time(now))fail();return now;}catch{fail('MEMORY_STAGING_ADAPTER_CLOCK_INVALID');}};
const credentialLike=x=>typeof x==='string'&&/^(?:sk[-_]|rk[-_]|pk[-_]|Bearer\b|Basic\b|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ[A-Za-z0-9_-]*\.)/.test(x);
const safeKey=x=>key(x)&&!credentialLike(x);
export {safeKey as isStagingMetadataIdentifier};
const scopeFields=['workspaceId','domain','provider','account','collection','proposalId','proposalVersion','sourceObservedAt','snapshotDigest'];
const contextFields=['environment','serviceId','releaseCommit'];
const sharedFields=['workspaceId','environment','serviceId','releaseCommit','provider','account','providerObjectId'];
const bindingFields=['schema',...sharedFields,'accessMode','observedAt','expiresAt','verifierRef','evidenceDigest'];
const readbackFields=['schema',...sharedFields,'collection','sourceObservedAt','snapshotDigest','observedAt','expiresAt','verifierRef','evidenceDigest'];

function validScope(scope){
  return exact(scope,scopeFields)&&[scope.workspaceId,scope.provider,scope.account,scope.proposalId].every(safeKey)&&
    ['payment','carrier'].includes(scope.domain)&&[scope.collection,scope.proposalVersion,scope.snapshotDigest].every(digest)&&time(scope.sourceObservedAt);
}
// Availability checks and proposal reads admit the same source metadata.
// Only the latter has an exact provider/account and reviewed snapshot to match.
export function validatedStagingSourceMetadata(raw, role, context, workspaceId, verifierRef, now) {
  try {
    if ((role !== 'binding' && role !== 'readback') || !time(now) || !exact(context, contextFields)) fail();
    const fields = role === 'binding' ? bindingFields : readbackFields;
    if (!exact(raw, fields) || Object.keys(raw).length !== fields.length) fail();
    if (raw.schema !== 'business-memory-synthetic-staging-' + role + '/v1' ||
        ![raw.workspaceId, raw.serviceId, raw.provider, raw.account, raw.providerObjectId, raw.verifierRef].every(safeKey) ||
        raw.environment !== 'protected_staging' || !commit(raw.releaseCommit) || !digest(raw.evidenceDigest) ||
        raw.workspaceId !== workspaceId || raw.verifierRef !== verifierRef ||
        contextFields.some(field => raw[field] !== context[field])) fail();
    if (!time(raw.observedAt) || !time(raw.expiresAt) || raw.observedAt > now || raw.expiresAt <= now ||
        raw.expiresAt - raw.observedAt > MEMORY_STAGING_METADATA_TTL_MS) fail();
    if (role === 'binding') {
      if (raw.accessMode !== 'read_only') fail();
    } else if (!digest(raw.collection) || !digest(raw.snapshotDigest) ||
               !time(raw.sourceObservedAt) || raw.sourceObservedAt > raw.observedAt) fail();
    return structuredClone(raw);
  } catch {
    fail();
  }
}
function metadata(raw, role, request, reader, now) {
  const {scope} = request;
  const record = validatedStagingSourceMetadata(raw, role, request.context, scope.workspaceId, reader.verifierRef, now);
  if (record.provider !== scope.provider || record.account !== scope.account) fail();
  if (role === 'readback' && ['collection', 'sourceObservedAt', 'snapshotDigest'].some(field => record[field] !== scope[field])) fail();
  return record;
}
async function readMetadata(reader,request){
  const controller=new AbortController();let timer;
  try{
    return await Promise.race([
      Promise.resolve().then(()=>reader.read(request,{signal:controller.signal})),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(error('MEMORY_STAGING_ADAPTER_READ_TIMEOUT'));},10000);})
    ]);
  }catch{fail('MEMORY_STAGING_ADAPTER_READ_FAILED');}
  finally{clearTimeout(timer);controller.abort();}
}

export function isProtectedStagingReconciliationAdapter(value){return value!==null&&typeof value==='object'&&adapters.has(value);}
export {requiresStagingCommitPermit as isAdapterIssuedStagingQualification};

export function createProtectedStagingReconciliationAdapter(options){
  try{
    if(!exact(options,['bindingReader','readbackReader','clock'])||typeof options.clock!=='function')fail();
    const readerFields=['authorityId','sourceIdentity','verifierRef','accessMode','read'];
    for(const r of [options.bindingReader,options.readbackReader])if(!exact(r,readerFields)||
      ![r.authorityId,r.sourceIdentity,r.verifierRef].every(safeKey)||r.accessMode!=='read_only'||typeof r.read!=='function')fail();
    const a=options.bindingReader,b=options.readbackReader;
    if(a.read===b.read||['authorityId','sourceIdentity','verifierRef'].some(k=>a[k]===b[k]))fail();
    const firstIds=new Set([a.authorityId,a.sourceIdentity,a.verifierRef]);
    if([b.authorityId,b.sourceIdentity,b.verifierRef].some(id=>firstIds.has(id)))fail();
    // Configuration cannot be swapped while an awaited reader is running.
    const bindingReader=Object.freeze({...a}),readbackReader=Object.freeze({...b}),clock=options.clock;
    const adapter=Object.freeze({async read(input){
      try{
        if(!exact(input,['context','scope'])||!exact(input.context,contextFields)||!validScope(input.scope)||
          input.context.environment!=='protected_staging'||!safeKey(input.context.serviceId)||!commit(input.context.releaseCommit))fail();
        const request=freeze(structuredClone(input)),startedAt=clockTime(clock);
        if(request.scope.sourceObservedAt>startedAt)fail();
        const binding=metadata(await readMetadata(bindingReader,request),'binding',request,bindingReader,clockTime(clock));
        const readback=metadata(await readMetadata(readbackReader,request),'readback',request,readbackReader,clockTime(clock));
        if(sharedFields.some(field=>binding[field]!==readback[field])||binding.evidenceDigest===readback.evidenceDigest)fail();
        const now=clockTime(clock);
        if(now<startedAt)fail();
        // Bind configured source identities into the evidence, after rejecting
        // a repeated raw digest. These private identities are never returned.
        binding.evidenceDigest=sha([bindingReader.authorityId,bindingReader.sourceIdentity,binding.evidenceDigest]);
        readback.evidenceDigest=sha([readbackReader.authorityId,readbackReader.sourceIdentity,readback.evidenceDigest]);
        const bindingToken=issueSyntheticProtectedStagingBinding(binding),readbackToken=issueSyntheticProtectedStagingReadback(readback);
        requireStagingCommitPermit(bindingToken,readbackToken);
        const qualification=issueSyntheticProtectedStagingQualification({binding:bindingToken,readback:readbackToken,scope:request.scope,now});
        const inspected=inspectSyntheticProtectedStagingQualification(qualification,request.scope,now);
        if(inspected.status!=='verified')fail();
        const commitPermit=Object.freeze({schema:'business-memory-staging-commit-permit/v1'});
        permits.set(commitPermit,{qualification,scope:request.scope,clock,issuedAt:now,expiresAt:inspected.expiresAt});
        const {expiresAt,...inspection}=inspected;
        return Object.freeze({binding:bindingToken,readback:readbackToken,qualification,commitPermit,inspection:Object.freeze(inspection)});
      }catch(e){
        const code=internalErrors.has(e)&&['MEMORY_STAGING_ADAPTER_READ_FAILED','MEMORY_STAGING_ADAPTER_CLOCK_INVALID'].includes(e.code)?e.code:'MEMORY_STAGING_ADAPTER_INVALID';
        throw error(code);
      }
    }});
    adapters.add(adapter);return adapter;
  }catch{fail();}
}

// Synchronous store commit guards may use validateAt to recheck their own exact
// source/proposal view at this trusted time. The permit exposes no clock or TTL.
export function assertProtectedStagingCommitPermit(permit,expected,validateAt){
  try{
    const retained=permit&&typeof permit==='object'?permits.get(permit):null;
    if(!retained||!exact(expected,['qualification','scope'])||!validScope(expected.scope)||
      retained.qualification!==expected.qualification||sha(retained.scope)!==sha(expected.scope)||
      validateAt!==undefined&&typeof validateAt!=='function')fail();
    const now=clockTime(retained.clock);
    if(now<retained.issuedAt||now>=retained.expiresAt||
      inspectSyntheticProtectedStagingQualification(retained.qualification,retained.scope,now).status!=='verified')fail();
    if(validateAt){const result=validateAt(now);if(result&&typeof result.then==='function'){Promise.resolve(result).catch(()=>{});fail();}}
    return true;
  }catch{fail('MEMORY_STAGING_COMMIT_DENIED');}
}
