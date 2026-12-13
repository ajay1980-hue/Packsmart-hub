import test from 'node:test';
import assert from 'node:assert/strict';
import {issueSyntheticMemoryReconciliationReceipt,inspectSyntheticMemoryReconciliationReceipt,
  MEMORY_RECONCILIATION_COVERAGE_LIMIT} from '../lib/business-memory-reconciliation-source.mjs';

const digest=value=>value.repeat(64).slice(0,64);
const now=Date.UTC(2026,11,7,22);
const coverage=[
 {id:'receipt-one',version:digest('a'),sourceObservedAt:now-3000,snapshotDigest:digest('b')},
 {id:'payment-one',version:digest('c'),sourceObservedAt:now-2000,snapshotDigest:digest('d')}
];
const input=extra=>({schema:'business-memory-synthetic-reconciliation/v1',workspaceId:'sample-packsmart',domain:'payment',
 provider:'shopify',account:'synthetic-store',collection:digest('e'),proposalId:'proposal-one',proposalVersion:digest('f'),
 sourceObservedAt:now,snapshotDigest:digest('1'),covered:coverage,...extra});
const expected=source=>({workspaceId:source.workspaceId,domain:source.domain,provider:source.provider,account:source.account,
 collection:source.collection,proposalId:source.proposalId,proposalVersion:source.proposalVersion,
 sourceObservedAt:source.sourceObservedAt,snapshotDigest:source.snapshotDigest,coverage:source.covered});

test('opaque receipt verifies only the exact synthetic reconciliation basis',()=>{
 const source=input(),receipt=issueSyntheticMemoryReconciliationReceipt(source),result=inspectSyntheticMemoryReconciliationReceipt(receipt,expected(source));
 assert.equal(result.status,'verified');assert.equal(result.qualification,'synthetic_only');
 assert.equal(result.productionReady,false);assert.equal(result.liveBinding,'unverified');assert.match(result.coverageDigest,/^[a-f0-9]{64}$/);
});

test('plain, copied and source-label objects cannot grant reconciliation authority',()=>{
 const source=input(),receipt=issueSyntheticMemoryReconciliationReceipt(source);
 for(const candidate of [source,structuredClone(receipt),JSON.parse(JSON.stringify(receipt)),{schema:receipt.schema,reference:receipt.reference}])
  assert.equal(inspectSyntheticMemoryReconciliationReceipt(candidate,expected(source)).status,'unverified');
});

test('workspace, provider, account, collection, proposal and target snapshot bindings are exact',()=>{
 const source=input(),receipt=issueSyntheticMemoryReconciliationReceipt(source);
 for(const patch of [{workspaceId:'sample-second'},{domain:'carrier'},{provider:'veeqo'},{account:'other-store'},
  {collection:digest('2')},{proposalId:'proposal-two'},{proposalVersion:digest('3')},{sourceObservedAt:now+1},{snapshotDigest:digest('4')}])
  assert.equal(inspectSyntheticMemoryReconciliationReceipt(receipt,{...expected(source),...patch}).status,'unverified');
});

test('coverage is complete, order independent and rejects changed or omitted disputed records',()=>{
 const source=input({covered:[...coverage].reverse()}),receipt=issueSyntheticMemoryReconciliationReceipt(source);
 assert.equal(inspectSyntheticMemoryReconciliationReceipt(receipt,{...expected(source),coverage}).status,'verified');
 for(const changed of [coverage.slice(0,1),[...coverage,{...coverage[0],id:'third'}],coverage.map((row,index)=>index?row:{...row,version:digest('9')})])
  assert.equal(inspectSyntheticMemoryReconciliationReceipt(receipt,{...expected(source),coverage:changed}).status,'unverified');
});

test('issuer rejects unknown fields, duplicate coverage, future/equal covered observations and oversized input',()=>{
 const invalid=[{...input(),secret:'no'},{...input(),covered:[]},{...input(),covered:[coverage[0],coverage[0]]},
  {...input(),covered:[{...coverage[0],sourceObservedAt:now}]},
  {...input(),covered:Array.from({length:MEMORY_RECONCILIATION_COVERAGE_LIMIT+1},(_,index)=>({...coverage[0],id:'row-'+index}))}];
 for(const value of invalid)assert.throws(()=>issueSyntheticMemoryReconciliationReceipt(value),/Invalid synthetic reconciliation receipt/);
});

test('issued receipt snapshots are immutable and expose no covered records',()=>{
 const source=input(),expectedSnapshot=structuredClone(source),receipt=issueSyntheticMemoryReconciliationReceipt(source);
 source.covered[0].version=digest('9');source.account='changed';
 assert.deepEqual(Object.keys(receipt).sort(),['reference','schema']);assert.equal(Object.isFrozen(receipt),true);
 assert.equal(inspectSyntheticMemoryReconciliationReceipt(receipt,expected(expectedSnapshot)).status,'verified');
});
