import test from 'node:test';
import assert from 'node:assert/strict';
import {issueSyntheticProtectedStagingBinding,issueSyntheticProtectedStagingReadback,
  issueSyntheticProtectedStagingQualification,inspectSyntheticProtectedStagingQualification,
  MEMORY_STAGING_METADATA_TTL_MS} from '../lib/business-memory-reconciliation-staging.mjs';

const now=Date.UTC(2026,11,7,23),hex=value=>value.repeat(64).slice(0,64),release='3'.repeat(40);
const bindingInput=patch=>({schema:'business-memory-synthetic-staging-binding/v1',workspaceId:'sample-packsmart',
  environment:'protected_staging',serviceId:'packsmart-ops-staging',releaseCommit:release,provider:'shopify',account:'synthetic-store',
  providerObjectId:'store-metadata-one',accessMode:'read_only',observedAt:now-2000,expiresAt:now+120000,
  verifierRef:'config-verifier',evidenceDigest:hex('a'),...patch});
const readbackInput=patch=>({schema:'business-memory-synthetic-staging-readback/v1',workspaceId:'sample-packsmart',
  environment:'protected_staging',serviceId:'packsmart-ops-staging',releaseCommit:release,provider:'shopify',account:'synthetic-store',
  providerObjectId:'store-metadata-one',collection:hex('b'),sourceObservedAt:now-1000,snapshotDigest:hex('c'),
  observedAt:now-500,expiresAt:now+120000,verifierRef:'source-verifier',evidenceDigest:hex('d'),...patch});
const scope=patch=>({workspaceId:'sample-packsmart',domain:'payment',provider:'shopify',account:'synthetic-store',
  collection:hex('b'),proposalId:'proposal-one',proposalVersion:hex('e'),sourceObservedAt:now-1000,snapshotDigest:hex('c'),...patch});
function qualify({binding={},readback={},basis=scope(),at=now}={}){
 const b=issueSyntheticProtectedStagingBinding(bindingInput(binding)),r=issueSyntheticProtectedStagingReadback(readbackInput(readback));
 return issueSyntheticProtectedStagingQualification({binding:b,readback:r,scope:basis,now:at});
}

test('independent read-only staging metadata qualifies one exact reconciliation scope',()=>{
 const expected=scope(),receipt=qualify({basis:expected}),result=inspectSyntheticProtectedStagingQualification(receipt,expected,now);
 assert.equal(result.status,'verified');assert.equal(result.qualification,'synthetic_protected_staging');
 assert.equal(result.productionReady,false);assert.equal(result.liveBinding,'staging_metadata_only');
 assert.equal(result.releaseCommit,release);assert.match(result.basisDigest,/^[a-f0-9]{64}$/);
});

test('copied tokens and caller JSON cannot claim staging qualification',()=>{
 const expected=scope(),receipt=qualify({basis:expected});
 for(const value of [structuredClone(receipt),JSON.parse(JSON.stringify(receipt)),{schema:receipt.schema,reference:receipt.reference},expected])
  assert.equal(inspectSyntheticProtectedStagingQualification(value,expected,now).status,'unverified');
});

test('binding and readback must agree on workspace, release, service and provider object',()=>{
 for(const patch of [{workspaceId:'sample-second'},{serviceId:'other-service'},{releaseCommit:'4'.repeat(40)},
  {provider:'veeqo'},{account:'other-account'},{providerObjectId:'other-object'}])
  assert.throws(()=>qualify({readback:patch}),/Invalid synthetic protected-staging qualification/);
});

test('two distinct verifier references and evidence records are compulsory',()=>{
 assert.throws(()=>qualify({readback:{verifierRef:'config-verifier'}}),/Invalid synthetic protected-staging qualification/);
 assert.throws(()=>qualify({readback:{evidenceDigest:hex('a')}}),/Invalid synthetic protected-staging qualification/);
});

test('scope, source snapshot and expiry bindings are exact',()=>{
 const expected=scope(),receipt=qualify({basis:expected});
 for(const patch of [{workspaceId:'sample-second'},{domain:'carrier'},{provider:'veeqo'},{account:'other-account'},
  {collection:hex('1')},{proposalId:'proposal-two'},{proposalVersion:hex('2')},{sourceObservedAt:now-999},{snapshotDigest:hex('3')}])
  assert.equal(inspectSyntheticProtectedStagingQualification(receipt,{...expected,...patch},now).status,'unverified');
 assert.equal(inspectSyntheticProtectedStagingQualification(receipt,expected,now+120000).reason,'staging_metadata_expired');
 assert.equal(inspectSyntheticProtectedStagingQualification(receipt,expected,now-1000).reason,'staging_metadata_not_yet_observed');
});

test('issuer rejects secrets, write access, excessive lifetime and malformed observation order',()=>{
 for(const value of [{...bindingInput(),secret:'never'},{...bindingInput(),accessMode:'write'},
  {...bindingInput(),expiresAt:now-2000+MEMORY_STAGING_METADATA_TTL_MS+1}])
  assert.throws(()=>issueSyntheticProtectedStagingBinding(value),/Invalid synthetic protected-staging qualification/);
 for(const value of [{...readbackInput(),apiKey:'never'},{...readbackInput(),sourceObservedAt:now},
  {...readbackInput(),expiresAt:now-500+MEMORY_STAGING_METADATA_TTL_MS+1}])
  assert.throws(()=>issueSyntheticProtectedStagingReadback(value),/Invalid synthetic protected-staging qualification/);
});

test('readback must be observed after the binding and both must be fresh at composition',()=>{
 assert.throws(()=>qualify({readback:{observedAt:now-2500}}),/Invalid synthetic protected-staging qualification/);
 assert.throws(()=>qualify({at:now+120000}),/Invalid synthetic protected-staging qualification/);
});

test('opaque qualification exposes no account, provider object or verifier metadata',()=>{
 const receipt=qualify();assert.deepEqual(Object.keys(receipt).sort(),['reference','schema']);assert.equal(Object.isFrozen(receipt),true);
 assert.doesNotMatch(JSON.stringify(receipt),/shopify|synthetic-store|verifier|store-metadata/);
});
