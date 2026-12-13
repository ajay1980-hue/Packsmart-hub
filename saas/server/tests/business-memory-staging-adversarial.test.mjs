import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {issueSyntheticPaymentReceiptBatch,inspectSyntheticPaymentReceipts} from '../lib/business-memory-payment-source.mjs';
import {issueSyntheticMemoryReconciliationReceipt} from '../lib/business-memory-reconciliation-source.mjs';
import {createProtectedStagingReconciliationAdapter,assertProtectedStagingCommitPermit} from '../lib/business-memory-reconciliation-staging-adapter.mjs';
import {createMemoryStagingReadService} from '../lib/business-memory-staging-service.mjs';
import {issueSyntheticProtectedStagingQualification} from '../lib/business-memory-reconciliation-staging.mjs';

const now=Date.UTC(2026,11,7,23,30),release='9'.repeat(40);
const context=Object.freeze({environment:'protected_staging',serviceId:'sample-protected-staging',releaseCommit:release});
const hex=value=>value.repeat(64).slice(0,64);
const clone=value=>structuredClone(value);
function snapshot(workspaceId,at=now){
 const row={id:'same-capture',workspaceId,provider:'shopify',account:'same-synthetic-account',orderId:'same-order',transactionId:'same-transaction',
  kind:'capture',status:'succeeded',test:false,amountPence:3439,currency:'GBP',occurredAt:now-5000};
 return {schema:'business-memory-synthetic-payment-receipts/v1',workspaceId,
  source:{kind:'local_synthetic_payment_fixture',workspaceId,provider:'shopify',account:row.account,observedAt:at},
  receipts:[row,{...row,id:'same-refund',transactionId:'same-refund-transaction',kind:'refund',captureTransactionId:row.transactionId,occurredAt:now-1000}]};
}
async function setup(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'memory-staging-adversarial-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(directory,'state.json')};
 const store=createStore(env),options={env,store,schedulerEnabled:false,agentOpsEnabled:false};
 const memory=createLocalBusinessMemory(options),sessions={},proposals={};
 for(const workspaceId of ['sample-packsmart','sample-second']){
  const state=seedWorkspaceState({}, {workspaceId,email:workspaceId+'@example.test',passwordHash:'synthetic-only'});
  await store.save(workspaceId,state);
  const session={workspaceId,userId:state.users[0].id,sessionVersion:1};sessions[workspaceId]=session;
  await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(snapshot(workspaceId))},now);
  const candidate=(await memory.read(session,now)).reconciliation.candidates[0];
  await memory.proposeReconciliation(session,{sourceId:candidate.sourceId,version:candidate.version},now);
  const proposal=(await memory.read(session,now)).reconciliation.items[0];proposals[workspaceId]=proposal;
  await memory.reviewReconciliation(session,{proposalId:proposal.id,version:proposal.version},now);
 }
 return {env,store,options,memory,sessions,proposals,session:sessions['sample-packsmart'],proposal:proposals['sample-packsmart']};
}
function nextSource(session){
 const input=snapshot(session.workspaceId,now+100);input.receipts=input.receipts.slice(0,1);
 const batch=issueSyntheticPaymentReceiptBatch(input),source=inspectSyntheticPaymentReceipts(session.workspaceId,batch,now+200);
 return {batch,source};
}
const request=(proposal,source)=>({proposalId:proposal.id,version:proposal.version,sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest});
const scopeFor=(session,proposal,source)=>({workspaceId:session.workspaceId,domain:proposal.domain,provider:proposal.provider,account:proposal.account,
 collection:proposal.collection,proposalId:proposal.id,proposalVersion:proposal.version,sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest});
const denied=error=>typeof error?.code==='string'&&error.code.startsWith('MEMORY_');
function readers({bindingPatch={},readbackPatch={},beforeBinding,beforeReadback,clock=()=>now+200}={}){
 const calls=[];
 const bindingReader={authorityId:'configuration-authority',sourceIdentity:'configuration-source',verifierRef:'configuration-verifier',accessMode:'read_only',
  read:async input=>{
   calls.push({kind:'binding',input});await beforeBinding?.(input);
   return {schema:'business-memory-synthetic-staging-binding/v1',workspaceId:input.scope.workspaceId,...input.context,
    provider:input.scope.provider,account:input.scope.account,providerObjectId:'synthetic-provider-object',accessMode:'read_only',
    observedAt:now+110,expiresAt:now+10000,verifierRef:'configuration-verifier',evidenceDigest:hex('a'),...bindingPatch};
  }};
 const readbackReader={authorityId:'source-authority',sourceIdentity:'provider-read-source',verifierRef:'readback-verifier',accessMode:'read_only',
  read:async input=>{
   calls.push({kind:'readback',input});await beforeReadback?.(input);
   return {schema:'business-memory-synthetic-staging-readback/v1',workspaceId:input.scope.workspaceId,...input.context,
    provider:input.scope.provider,account:input.scope.account,providerObjectId:'synthetic-provider-object',collection:input.scope.collection,
    sourceObservedAt:input.scope.sourceObservedAt,snapshotDigest:input.scope.snapshotDigest,observedAt:now+150,expiresAt:now+10000,
    verifierRef:'readback-verifier',evidenceDigest:hex('b'),...readbackPatch};
  }};
 return {bindingReader,readbackReader,clock,calls};
}
function compose(store,config={}){
 const configured=readers(config),adapter=createProtectedStagingReconciliationAdapter({bindingReader:configured.bindingReader,
  readbackReader:configured.readbackReader,clock:configured.clock});
 const service=createMemoryStagingReadService({context,store,adapter,clock:configured.clock});
 return {...configured,adapter,service};
}
function resolutionRequest(session,proposal,batch,source,result){
 const resolution=issueSyntheticMemoryReconciliationReceipt({schema:'business-memory-synthetic-reconciliation/v1',
  ...scopeFor(session,proposal,source),covered:proposal.resolutionCoverage});
 return {proposalId:proposal.id,version:proposal.version,resolution,qualification:result.qualification,
  commitPermit:result.commitPermit,source:{payment:batch}};
}

test('timed-out staging reader receives cancellation and cannot issue a late qualification',async t=>{
 const {store, session, proposal} = await setup(t);
 const {source} = nextSource(session);
 const configured = readers();
 const started = Promise.withResolvers();
 const late = Promise.withResolvers();
 configured.bindingReader.read = (_request, {signal}) => {
  started.resolve(signal);
  return late.promise;
 };
 const adapter = createProtectedStagingReconciliationAdapter({
  bindingReader:configured.bindingReader, readbackReader:configured.readbackReader, clock:configured.clock
 });
 const service = createMemoryStagingReadService({context, store, adapter, clock:configured.clock});
 t.mock.timers.enable({apis:['setTimeout']});
 const attempt = service.read(session, request(proposal, source));
 const signal = await started.promise;
 const refused = assert.rejects(attempt, {code:'MEMORY_STAGING_ADAPTER_READ_FAILED'});
 t.mock.timers.tick(10000);
 await refused;
 assert.equal(signal.aborted, true);
 late.resolve({});
 await Promise.resolve();
 assert.equal(configured.calls.length, 0);
 t.mock.timers.reset();
});

test('duplicate and concurrent protected reads stay tenant scoped and leave both journals unchanged',async t=>{
 const {store,sessions,proposals}=await setup(t),{service,calls}=compose(store),before=JSON.stringify(await store.readAll());
 const outcomes=await Promise.all(Object.values(sessions).flatMap(session=>{
  const {source}=nextSource(session),input=request(proposals[session.workspaceId],source);
  return [service.read(session,input),service.read(session,input)];
 }));
 assert.equal(outcomes.length,4);assert.ok(outcomes.every(result=>result.qualification&&result.commitPermit));
 assert.equal(calls.length,8);assert.deepEqual(new Set(calls.map(call=>call.input.scope.workspaceId)),new Set(Object.keys(sessions)));
 assert.equal(JSON.stringify(await store.readAll()),before);
 for(const session of Object.values(sessions)){
  const other=session.workspaceId==='sample-packsmart'?'sample-second':'sample-packsmart';
  const {source}=nextSource(session);
  await assert.rejects(service.read(session,request(proposals[other],source)),denied);
 }
 assert.equal(calls.length,8,'foreign proposal IDs are rejected before either reader');
});

test('new store and service instances reconstruct reviewed basis by reading again, not by trusting copied tokens',async t=>{
 const {store,env,session,proposal}=await setup(t),first=compose(store),{source}=nextSource(session);
 const old=await first.service.read(session,request(proposal,source));
 const restarted=compose(createStore(env)),next=await restarted.service.read(session,request(proposal,source));
 assert.equal(restarted.calls.length,2);assert.notEqual(next.commitPermit,old.commitPermit);
 const scope=scopeFor(session,proposal,source);
 for(const permit of [clone(old.commitPermit),JSON.parse(JSON.stringify(old.commitPermit)),{}])
  assert.throws(()=>assertProtectedStagingCommitPermit(permit,{qualification:old.qualification,scope}),denied);
 assert.throws(()=>assertProtectedStagingCommitPermit(old.commitPermit,{qualification:clone(old.qualification),scope}),denied);
 const moduleUrl=new URL('../lib/business-memory-reconciliation-staging-adapter.mjs',import.meta.url).href;
 const restartedProcess=execFileSync(process.execPath,['--input-type=module','-e',
  `import {readFileSync} from 'node:fs';import {assertProtectedStagingCommitPermit} from ${JSON.stringify(moduleUrl)};`+
  `const input=JSON.parse(readFileSync(0,'utf8'));try{assertProtectedStagingCommitPermit(input.permit,input.expected);process.exitCode=1;}`+
  `catch(error){process.stdout.write(error.code??'unknown');}`],
  {input:JSON.stringify({permit:old.commitPermit,expected:{qualification:old.qualification,scope}}),encoding:'utf8',stdio:['pipe','pipe','pipe']});
 assert.equal(restartedProcess,'MEMORY_STAGING_COMMIT_DENIED','serialized capabilities cannot regain authority in a new process');
});

test('plain or copied adapters cannot supply a forged qualification through the service',async t=>{
 const {store}=await setup(t),{adapter}=compose(store);
 for(const fake of [{read:adapter.read},{...adapter},{read:async()=>({qualification:{status:'verified'}})}])
  assert.throws(()=>createMemoryStagingReadService({context,store,adapter:fake,clock:()=>now+200}),denied);
});

test('production context, unknown configuration and unbounded request fields are rejected before either reader',async t=>{
 const {store,session,proposal}=await setup(t),{adapter,service,calls}=compose(store),{source}=nextSource(session);
 for(const selected of [Object.freeze({...context,environment:'production'}),Object.freeze({...context,apiKey:'synthetic-secret'}),
  Object.freeze({...context,releaseCommit:'main'}),{...context}])
  assert.throws(()=>createMemoryStagingReadService({context:selected,store,adapter,clock:()=>now+200}),denied);
 const valid=request(proposal,source);
 for(const input of [{...valid,workspaceId:'sample-second'},{...valid,approved:true},{...valid,context},
  {...valid,proposalId:'a'.repeat(1000)},{...valid,sourceObservedAt:now},{...valid,snapshotDigest:'unknown'}])
  await assert.rejects(service.read(session,input),denied);
 assert.equal(calls.length,0);
});

test('adapter roles must have distinct authority, source identity, verifier and callback references',()=>{
 for(const field of ['authorityId','sourceIdentity','verifierRef','read']){
  const r=readers();r.readbackReader[field]=r.bindingReader[field];
  assert.throws(()=>createProtectedStagingReconciliationAdapter({bindingReader:r.bindingReader,readbackReader:r.readbackReader,clock:r.clock}),denied);
 }
 for(const accessMode of ['write','read_write','admin']){
  const r=readers();r.bindingReader.accessMode=accessMode;
  assert.throws(()=>createProtectedStagingReconciliationAdapter({bindingReader:r.bindingReader,readbackReader:r.readbackReader,clock:r.clock}),denied);
 }
});

test('secret-shaped metadata, write-capable metadata and colluding verifier evidence fail without echoing reader content',async t=>{
 const {store,session,proposal}=await setup(t),{source}=nextSource(session),input=request(proposal,source),secret='SYNTHETIC_SECRET_DO_NOT_ECHO';
 for(const config of [{bindingPatch:{apiKey:secret}},{readbackPatch:{password:secret}},
  {bindingPatch:{accessMode:'read_write'}},{readbackPatch:{verifierRef:'configuration-verifier'}},{readbackPatch:{evidenceDigest:hex('a')}},
  {beforeBinding:async()=>{throw new Error(secret);}}]){
  const {service}=compose(store,config);
  await assert.rejects(service.read(session,input),error=>{assert.ok(denied(error));assert.equal(String(error).includes(secret),false);return true;});
 }
 assert.equal(JSON.stringify(await store.readAll()).includes(secret),false);
});

test('release, service, account and exact selected source metadata cannot drift between independent reads',async t=>{
 const {store,session,proposal}=await setup(t),{source}=nextSource(session),input=request(proposal,source);
 for(const readbackPatch of [{releaseCommit:'8'.repeat(40)},{serviceId:'different-staging'},{providerObjectId:'different-object'},
  {account:'different-account'},{workspaceId:'sample-second'},{collection:hex('e')},
  {snapshotDigest:hex('f')},{sourceObservedAt:source.sourceObservedAt-1}]){
  const {service}=compose(store,{readbackPatch});await assert.rejects(service.read(session,input),denied);
 }
});

test('expired, future and expiry-during-read metadata cannot issue a usable permit',async t=>{
 const {store,session,proposal}=await setup(t),{source}=nextSource(session),input=request(proposal,source);
 for(const config of [{bindingPatch:{expiresAt:now+150}},{readbackPatch:{observedAt:now+201}},
  {bindingPatch:{observedAt:now+201}},{readbackPatch:{sourceObservedAt:now+300}}])
  await assert.rejects(compose(store,config).service.read(session,input),denied);
 let current=now+200;
 const {service}=compose(store,{clock:()=>current,beforeReadback:async()=>{current=now+10001;}});
 await assert.rejects(service.read(session,input),denied);
});

test('reader input is deeply frozen and attempts to mutate selected workspace or release cannot affect another read',async t=>{
 const {store,session,proposal}=await setup(t),{source}=nextSource(session);
 const {service}=compose(store,{beforeBinding:async input=>{
  assert.equal(Object.isFrozen(input),true);assert.equal(Object.isFrozen(input.context),true);assert.equal(Object.isFrozen(input.scope),true);
  assert.throws(()=>{input.scope.workspaceId='sample-second';},TypeError);
  assert.throws(()=>{input.context.releaseCommit='8'.repeat(40);},TypeError);
 }});
 const result=await service.read(session,request(proposal,source));assert.ok(result.qualification);
});

test('revoked owner and stale session fail before reads and if authority changes during an independent read',async t=>{
 for(const phase of ['before','during'])for(const patch of [{active:false},{role:'staff'},{sessionVersion:2}]){
  const {store,session,proposal}=await setup(t),{source}=nextSource(session);
  const revoke=async()=>{const state=await store.get(session.workspaceId);Object.assign(state.users[0],patch);await store.save(session.workspaceId,state);};
  if(phase==='before')await revoke();
  const {service,calls}=compose(store,{...(phase==='during'?{beforeReadback:revoke}:{})});
  await assert.rejects(service.read(session,request(proposal,source)),denied);
  if(phase==='before')assert.equal(calls.length,0);
  assert.equal((await store.get(session.workspaceId)).businessMemory.entries.some(row=>row.kind==='reconciliation_resolution'),false);
 }
});

test('source basis changed during the read makes the returned provider observation unusable for the old proposal',async t=>{
 const {store,memory,session,proposal}=await setup(t),{source}=nextSource(session);
 const {service}=compose(store,{beforeReadback:async()=>{
  await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(snapshot(session.workspaceId,now+50))},now+50);
 }});
 await assert.rejects(service.read(session,request(proposal,source)),denied);
 assert.equal((await store.get(session.workspaceId)).businessMemory.entries.some(row=>row.kind==='reconciliation_resolution'),false);
});

test('copied or omitted commit permits cannot turn a prepared adapter qualification into a journal write',async t=>{
 const {store,memory,session,proposal}=await setup(t),{batch,source}=nextSource(session),{service}=compose(store);
 const result=await service.read(session,request(proposal,source)),input=resolutionRequest(session,proposal,batch,source,result);
 const before=JSON.stringify(await store.readAll());
 const {commitPermit,...withoutPermit}=input;
 for(const forged of [withoutPermit,{...input,commitPermit:clone(commitPermit)},{...input,commitPermit:{}}])
  await assert.rejects(memory.recordSyntheticReconciliation(session,forged,now+200),denied);
 assert.equal(JSON.stringify(await store.readAll()),before);
});

test('reissuing an adapter qualification from its valid metadata tokens cannot downgrade the mandatory commit guard',async t=>{
 const {store,memory,session,proposal}=await setup(t),{batch,source}=nextSource(session),{adapter}=compose(store);
 const scope=scopeFor(session,proposal,source),result=await adapter.read({context,scope});
 const reissued=issueSyntheticProtectedStagingQualification({binding:result.binding,readback:result.readback,scope,now:now+200});
 assert.notEqual(reissued,result.qualification);assert.equal(reissued.reference,result.qualification.reference);
 const {commitPermit,...input}=resolutionRequest(session,proposal,batch,source,{...result,qualification:reissued});
 const before=JSON.stringify(await store.readAll());
 await assert.rejects(memory.recordSyntheticReconciliation(session,input,now+200),error=>error.code==='MEMORY_STAGING_COMMIT_DENIED');
 assert.equal(JSON.stringify(await store.readAll()),before);
});

test('concurrent duplicate prepared records append once without executing or counting the proposed replacement source',async t=>{
 const {store,memory,session,proposal}=await setup(t),{batch,source}=nextSource(session),{service}=compose(store);
 const result=await service.read(session,request(proposal,source)),input=resolutionRequest(session,proposal,batch,source,result);
 const recorded=await Promise.all([memory.recordSyntheticReconciliation(session,input,now+200),memory.recordSyntheticReconciliation(session,input,now+200)]);
 assert.deepEqual(recorded.sort(),[false,true]);
 const state=await store.get(session.workspaceId),p=await memory.read(session,now+200);
 assert.equal(state.businessMemory.entries.filter(row=>row.kind==='reconciliation_resolution').length,1);
 assert.equal(p.marketing.observedPaid,0);assert.equal(p.completed.length,0);
 assert.ok(p.actions.every(row=>row.executionAllowed===false));
});

test('a prepared permit cannot outlive owner revocation before record or during the optimistic save',async t=>{
 for(const phase of ['before','during']){
  const {store,memory,session,proposal}=await setup(t),{batch,source}=nextSource(session),{service}=compose(store);
  const result=await service.read(session,request(proposal,source)),input=resolutionRequest(session,proposal,batch,source,result);
  const save=store.save.bind(store);let revoked=false;
  const revoke=async()=>{const state=await store.get(session.workspaceId);state.users[0].sessionVersion++;await save(session.workspaceId,state);revoked=true;};
  if(phase==='before')await revoke();
  else store.save=async(...args)=>{if(!revoked)await revoke();return save(...args);};
  await assert.rejects(memory.recordSyntheticReconciliation(session,input,now+200),error=>error.code==='MEMORY_OWNER_REQUIRED');
  assert.equal(revoked,true);
  assert.equal((await store.get(session.workspaceId)).businessMemory.entries.some(row=>row.kind==='reconciliation_resolution'),false);
 }
});

test('trusted clock expiry between preparation and record rejects a caller supplied earlier clock and appends nothing',async t=>{
 const {store,memory,session,proposal}=await setup(t),{batch,source}=nextSource(session);let current=now+200;
 const {service}=compose(store,{clock:()=>current}),result=await service.read(session,request(proposal,source));
 const input=resolutionRequest(session,proposal,batch,source,result),before=JSON.stringify(await store.readAll());
 current=now+10001;
 await assert.rejects(memory.recordSyntheticReconciliation(session,input,now+200),error=>error.code==='MEMORY_STAGING_COMMIT_DENIED');
 assert.equal(JSON.stringify(await store.readAll()),before);
});

test('expiry inside the delayed persistence boundary fails before commit with no reconciliation row appended',async t=>{
 const {store,memory,session,proposal}=await setup(t),{batch,source}=nextSource(session);let current=now+200;
 const {service}=compose(store,{clock:()=>current}),result=await service.read(session,request(proposal,source));
 const input=resolutionRequest(session,proposal,batch,source,result),before=JSON.stringify(await store.readAll()),save=store.save.bind(store);
 let attempted=false;
 store.save=async(...args)=>{attempted=true;current=now+10001;return save(...args);};
 await assert.rejects(memory.recordSyntheticReconciliation(session,input,now+200),error=>error.code==='MEMORY_STAGING_COMMIT_DENIED');
 assert.equal(attempted,true);assert.equal(JSON.stringify(await store.readAll()),before);
});
