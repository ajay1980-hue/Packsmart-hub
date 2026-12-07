import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryStagingReadService} from '../lib/business-memory-staging-service.mjs';
import {createProtectedStagingReconciliationAdapter} from '../lib/business-memory-reconciliation-staging-adapter.mjs';

const now=Date.UTC(2026,11,7,18),context=Object.freeze({environment:'protected_staging',serviceId:'sample-service',releaseCommit:'a'.repeat(40)});
const session={workspaceId:'sample-workspace',userId:'sample-owner',sessionVersion:1};
const selection={proposalId:'sample-proposal',version:'b'.repeat(64),sourceObservedAt:now-1000,snapshotDigest:'c'.repeat(64)};
function fixture({state,clock=()=>now}={}){
 let sourceReads=0,workspaceReads=0;
 const adapter=createProtectedStagingReconciliationAdapter({
  bindingReader:{authorityId:'binding-authority',sourceIdentity:'binding-source',verifierRef:'binding-verifier',accessMode:'read_only',
   read:async()=>{sourceReads++;throw Error('Unexpected binding read');}},
  readbackReader:{authorityId:'readback-authority',sourceIdentity:'readback-source',verifierRef:'readback-verifier',accessMode:'read_only',
   read:async()=>{sourceReads++;throw Error('Unexpected receipt read');}},clock});
 const store={get:async(workspaceId,options)=>{
  workspaceReads++;assert.equal(workspaceId,session.workspaceId);assert.deepEqual(options,{exactSnapshot:true});return structuredClone(state);
 }};
 return {adapter,store,clock,counts:()=>({sourceReads,workspaceReads})};
}

test('staging preparation requires explicit frozen protected-staging composition with no network defaults',()=>{
 const f=fixture();
 assert.throws(()=>createMemoryStagingReadService(),/MEMORY_STAGING_SERVICE_INVALID/);
 for(const bad of [undefined,{...context},Object.freeze({...context,environment:'production'}),Object.freeze({...context,environment:'local'}),
  Object.freeze({...context,url:'https://unrequested.example'}),Object.freeze({...context,token:'not-a-credential'}),
  Object.freeze({...context,releaseCommit:'main'})]){
  assert.throws(()=>createMemoryStagingReadService({context:bad,store:f.store,adapter:f.adapter,clock:f.clock}),/MEMORY_STAGING_SERVICE_INVALID/);
 }
 assert.throws(()=>createMemoryStagingReadService({context,store:f.store,clock:f.clock}),/MEMORY_STAGING_SERVICE_INVALID/);
 assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:0});
});

test('plain, copied and altered adapter objects cannot become trusted read capabilities',()=>{
 const f=fixture();
 for(const adapter of [{read:async()=>({status:'verified'})},{...f.adapter},Object.freeze({...f.adapter})])
  assert.throws(()=>createMemoryStagingReadService({context,store:f.store,adapter,clock:f.clock}),/MEMORY_STAGING_SERVICE_INVALID/);
 const service=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock:f.clock});
 assert.equal(Object.isFrozen(service),true);assert.deepEqual(Object.keys(service),['read']);
 assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:0});
});

test('request and session selectors cannot inject accounts, sources, execution permissions or alternate workspaces',async()=>{
 const f=fixture(),service=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock:f.clock});
 for(const bad of [null,[],{...session,role:'owner'},{...session,sessionVersion:0},{...session,userId:''}])
  await assert.rejects(service.read(bad,selection),/MEMORY_SCOPE_DENIED/);
 for(const bad of [null,[],{...selection,workspaceId:'other'},{...selection,provider:'shopify'},{...selection,account:'other'},
  {...selection,approved:true},{...selection,source:{}},{...selection,clock:()=>now},{...selection,version:'main'}])
  await assert.rejects(service.read(session,bad),/MEMORY_RECORD_INVALID/);
 assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:0});
});

test('missing and foreign workspace snapshots deny before invoking either independent source reader',async()=>{
 for(const state of [null,{workspace:{id:'other'},users:[]},{workspace:{id:session.workspaceId},users:null}]){
  const f=fixture({state}),service=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock:f.clock});
  await assert.rejects(service.read(session,selection),/MEMORY_SCOPE_DENIED/);
  assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:1});
 }
});

test('retained owner authority is required and a signed-in owner without an exact reviewed proposal cannot prepare evidence',async()=>{
 const owner={id:session.userId,role:'owner',active:true,passwordChangeRequired:false,sessionVersion:1};
 for(const users of [[{...owner,role:'admin'}],[{...owner,role:'staff'}],[{...owner,active:false}],
  [{...owner,passwordChangeRequired:true}],[{...owner,sessionVersion:2}],[owner,{...owner}]]){
  const f=fixture({state:{workspace:{id:session.workspaceId},users}});
  const service=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock:f.clock});
  await assert.rejects(service.read(session,selection),/MEMORY_OWNER_REQUIRED/);
  assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:1});
 }
 const f=fixture({state:{workspace:{id:session.workspaceId},users:[owner]}});
 const service=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock:f.clock});
 await assert.rejects(service.read(session,selection),/MEMORY_RECONCILIATION_CONFLICT/);
 assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:1});
});

test('an invalid explicitly injected clock fails before workspace or source access',async()=>{
 for(const clock of [()=>NaN,()=>-1,()=>Infinity,()=>String(now)]){
  const f=fixture({clock}),service=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock});
  await assert.rejects(service.read(session,selection),/MEMORY_STAGING_SERVICE_INVALID/);
  assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:0});
 }
});

test('injected clock and workspace-reader failures expose no private error text',async()=>{
 const privateText='private-fixture-path-or-credential';
 const f=fixture(),badClock=()=>{throw Error(privateText);};
 const clockService=createMemoryStagingReadService({context,store:f.store,adapter:f.adapter,clock:badClock});
 await assert.rejects(clockService.read(session,selection),error=>error.message==='MEMORY_STAGING_SERVICE_INVALID'&&!error.cause);
 const store={get:async()=>{throw Error(privateText);}};
 const storeService=createMemoryStagingReadService({context,store,adapter:f.adapter,clock:f.clock});
 await assert.rejects(storeService.read(session,selection),error=>error.message==='MEMORY_STAGING_READ_UNAVAILABLE'&&!error.cause);
 assert.deepEqual(f.counts(),{sourceReads:0,workspaceReads:0});
});
