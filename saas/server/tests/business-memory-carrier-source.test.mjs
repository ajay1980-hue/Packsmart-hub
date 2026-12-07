import test from 'node:test';
import assert from 'node:assert/strict';
import {createSyntheticMemoryCarrierReceipt as issue,inspectMemoryCarrierReceipt as inspect,
  MEMORY_CARRIER_RECEIPT_LIMIT,MEMORY_CARRIER_FRESHNESS_MS} from '../lib/business-memory-carrier-source.mjs';

const now=Date.UTC(2026,11,7,16),bookedAt=now-60000;
const expected={workspaceId:'sample-packsmart',provider:'parcel2go',account:'sandbox-account',orderRef:'sample-order',booking:'current-booking',bookedAt,trackingRef:'sample-tracking'};
function event(patch={}){return {id:'scan-one',workspaceId:expected.workspaceId,provider:expected.provider,account:expected.account,
  orderRef:expected.orderRef,booking:expected.booking,trackingRef:expected.trackingRef,observedAt:now-10000,stage:'carrier_collected',proofRef:'scan-proof-one',...patch};}
function input(patch={}){return {mode:'synthetic-carrier-receipt/v1',workspaceId:expected.workspaceId,provider:expected.provider,account:expected.account,
  capturedAt:now,booking:{orderRef:expected.orderRef,booking:expected.booking,bookedAt,trackingRef:expected.trackingRef,status:'active'},events:[event()],...patch};}
const read=(value=input(),binding=expected,at=now)=>inspect(issue(value),binding,at);

test('exact current booking carrier scan qualifies synthetic handover only',()=>{
  const result=read();assert.equal(result.status,'verified');assert.equal(result.stage,'carrier_collected');
  assert.equal(result.scopeValid,true);assert.equal(result.qualification,'synthetic_only');assert.equal(result.liveBinding,'unverified');
  assert.equal(result.productionReady,false);assert.equal(result.externalWrites,false);
  assert.equal(result.sourceObservedAt,now);assert.equal(result.expiresAt,now+MEMORY_CARRIER_FRESHNESS_MS);
});
test('plain objects, copied tokens, source labels and production modes cannot grant receipt authority',()=>{
  const token=issue(input());
  for(const value of [input(),JSON.parse(JSON.stringify(token)),{source:'verified_carrier_tracking'},null]){
    const result=inspect(value,expected,now);assert.equal(result.status,'unverified');assert.equal(result.scopeValid,false);
    assert.equal(result.reason,'trusted_synthetic_receipt_required');
  }
  assert.throws(()=>issue(input({mode:'live'})),/Invalid synthetic carrier receipt/);
});
test('whole input is bounded and rejects unknown fields, missing fields and hidden customer payload',()=>{
  assert.throws(()=>issue(input({events:Array.from({length:MEMORY_CARRIER_RECEIPT_LIMIT+1},()=>event())})),/Invalid/);
  for(const value of [input({customerEmail:'private@example.test'}),input({events:[event({raw:{customer:'private'}})]}),input({booking:{...input().booking,secret:'private'}})])assert.throws(()=>issue(value),/Invalid/);
  const missing=input();delete missing.events[0].proofRef;assert.throws(()=>issue(missing),/Invalid/);
  const accessor=input();Object.defineProperty(accessor,'account',{get(){throw new Error('Must not read getter');},enumerable:true});
  assert.throws(()=>issue(accessor),/Invalid synthetic carrier receipt/);
});
test('workspace, provider and account source isolation rejects scope without retaining foreign provenance',()=>{
  for(const patch of [{workspaceId:'other-workspace'},{provider:'veeqo'},{account:'other-account'}]){
    const result=read(input(patch));assert.equal(result.scopeValid,false);assert.equal(result.reason,'carrier_source_scope_mismatch');
    assert.equal(result.sourceRef,undefined);assert.equal(result.account,undefined);
  }
});
test('old booking, order, tracking and booked time cannot clear current dispatch',()=>{
  for(const patch of [{booking:'old-booking'},{orderRef:'other-order'},{trackingRef:'old-tracking'},{bookedAt:bookedAt-1}]){
    const result=read(input({booking:{...input().booking,...patch}}));assert.equal(result.status,'unverified');
    assert.equal(result.scopeValid,true);assert.equal(result.reason,'current_booking_binding_mismatch');
    assert.equal(result.identity,read().identity,'invalid same-source receipt can invalidate the exact current binding');
  }
});
test('any mismatched event blocks the complete snapshot rather than accepting an earlier good scan',()=>{
  for(const patch of [{workspaceId:'other'},{provider:'veeqo'},{account:'other'},{orderRef:'other'},{booking:'old'},{trackingRef:'old'}]){
    const result=read(input({events:[event(),event({id:'tail',proofRef:'tail-proof',...patch})]}));
    assert.equal(result.status,'unverified');assert.equal(result.reason,'carrier_event_binding_mismatch');
  }
});
test('paid or created label, FULFILLED state and an absent scan never prove posting',()=>{
  for(const stage of ['label_paid','label_created','fulfilled','pending']){
    assert.equal(read(input({events:[event({stage})]})).reason,'carrier_scan_missing');
  }
  assert.equal(read(input({events:[]})).reason,'carrier_scan_missing');
});
test('cancelled and refunded bookings override carrier events',()=>{
  for(const status of ['cancelled','refunded']){
    const result=read(input({booking:{...input().booking,status}}));assert.equal(result.status,'unverified');assert.equal(result.reason,'booking_'+status);
  }
});
test('negative and unsupported scan stages cannot preserve an earlier successful handover',()=>{
  for(const stage of ['cancelled','refunded','returned_to_sender','delivery_failed','unknown','FULFILLED']){
    const result=read(input({events:[event(),event({id:'later',proofRef:'later-proof',observedAt:now-1,stage})]}));
    assert.equal(result.status,'unverified');assert.notEqual(result.reason,'matching_synthetic_carrier_scan');
  }
});
test('future snapshots, future scans and scans before booking fail closed',()=>{
  assert.equal(read(input({capturedAt:now+1})).reason,'receipt_time_invalid');
  for(const observedAt of [bookedAt-1,now+1]){
    const result=read(input({events:[event(),event({id:'bad-time',proofRef:'bad-time-proof',observedAt})]}));assert.equal(result.reason,'carrier_event_time_invalid');
  }
  assert.equal(read(input({booking:{...input().booking,bookedAt:now+1}}),{...expected,bookedAt:now+1}).reason,'receipt_time_invalid');
});
test('stale source does not refresh when the same opaque receipt is read again',()=>{
  const token=issue(input());const first=inspect(token,expected,now+MEMORY_CARRIER_FRESHNESS_MS-1);
  assert.equal(first.status,'verified');const stale=inspect(token,expected,now+MEMORY_CARRIER_FRESHNESS_MS);
  assert.equal(stale.reason,'receipt_stale');assert.equal(stale.capturedAt,now);assert.equal(stale.snapshotDigest,first.snapshotDigest);
});
test('identical duplicate events are quiet and out-of-order delivery selects latest event time',()=>{
  const collected=event(),delivered=event({id:'scan-delivered',proofRef:'delivered-proof',stage:'delivered',observedAt:now-1});
  const baseline=read(input({events:[collected,delivered]}));
  for(const events of [[delivered,collected,collected],[collected,delivered],[delivered,collected]]){
    const result=read(input({events}));assert.equal(result.status,'verified');assert.equal(result.stage,'delivered');assert.equal(result.observedAt,now-1);
    assert.equal(result.snapshotDigest,baseline.snapshotDigest);assert.equal(result.sourceRef,baseline.sourceRef);
  }
});
test('changed duplicate event identity or reused proof reference is contradictory',()=>{
  for(const patch of [{stage:'delivered'},{id:'second-id',stage:'delivered'}]){
    const result=read(input({events:[event(),event(patch)]}));assert.equal(result.reason,'carrier_event_conflict');
  }
});
test('same-time conflicting scans and later stage regression block completion',()=>{
  for(const events of [
    [event(),event({id:'different',proofRef:'different',stage:'delivered'})],
    [event({stage:'delivered'}),event({id:'different',proofRef:'different',stage:'carrier_in_transit',observedAt:now-1})]
  ])assert.equal(read(input({events})).reason,'carrier_stage_conflict');
});
test('receipt captures immutable data and exposes no raw tracking or account payload in its token',()=>{
  const raw=input(),token=issue(raw);raw.events[0].stage='unknown';raw.booking.status='cancelled';
  assert.equal(inspect(token,expected,now).status,'verified');assert.ok(Object.isFrozen(token));
  assert.deepEqual(Object.keys(token).sort(),['reference','schema']);assert.doesNotMatch(JSON.stringify(token),/sample-tracking|sandbox-account|scan-proof-one/);
});
test('expected binding is strict and valid Veeqo synthetic receipts remain explicitly unverified live',()=>{
  const token=issue(input());assert.equal(inspect(token,{...expected,workspace:'other'},now).reason,'expected_binding_invalid');
  const value=input({provider:'veeqo',events:[event({provider:'veeqo'})]});const result=read(value,{...expected,provider:'veeqo'});
  assert.equal(result.status,'verified');assert.equal(result.liveBinding,'unverified');
});
