import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {parcel2GoCanonicalHash as hash} from '../lib/parcel2go-live-canonical.mjs';
import {normalizeParcel2GoTracking,assertNormalizedCarrierObservation,assertRetainedCarrierState,
  projectRetainedCarrierMemory,minimizeCarrierContext,trackingBindingVersion,LIVE_CARRIER_FRESHNESS_MS,
  LIVE_CARRIER_LIMITS} from '../lib/business-memory-live-carrier-source.mjs';
import {carrierSourceFixture,providerTracking,appendCarrierRead,rehashCarrierRead,CARRIER_NOW,carrierIso} from './parcel2go-tracking-source-fixture.mjs';

const normalize=(payload,binding,fetchedAt=CARRIER_NOW)=>normalizeParcel2GoTracking(payload,{binding,fetchedAt});
const view=(state,now=CARRIER_NOW)=>projectRetainedCarrierMemory(state,state.workspace.id,now);

for (const [stage,kind] of Object.entries({DroppedOff:'drop_off_reported',Collected:'collection_reported',
  InTransit:'in_transit_reported',AtDepot:'at_depot_reported',Delivered:'delivery_reported'})) {
  test(`literal ${stage} has a qualified event only with the exact parcel, milestone and chronology`,()=>{
    const {binding}=carrierSourceFixture(),payload=providerTracking(binding,CARRIER_NOW-60000,{stage,deliveryType:'CollectionAndDelivery'});
    const before=structuredClone(payload),result=normalize(payload,binding);
    assert.deepEqual(payload,before);assert.equal(result.interpretation.kind,kind);
    assert.equal(result.interpretation.qualification,'dated_event');assert.equal(result.interpretation.handoverSupported,true);
    assert.equal(result.interpretation.deliveryReported,stage==='Delivered');
    assert.deepEqual(assertNormalizedCarrierObservation(result,binding),result);
    assert.equal(Object.hasOwn(result,'transportAssurance'),false,'normalization must not mint authentication');
    assert.doesNotMatch(JSON.stringify(result),/ignored private|proof URL|Description|Details|InternalData/);
    assert.ok(Object.isFrozen(result.events[0].timestamp));
  });
}

test('scheduled, error, unknown and absent stage semantics never acquire physical-event authority',()=>{
  const {binding}=carrierSourceFixture();
  for (const [mutate,reason,qualification] of [
    [p=>{p.Stage='DeliveryScheduled';p.DeliveryScheduled=p.Collected;},'scheduled_only','reported_only'],
    [p=>{p.Stage='MajorError';},'carrier_issue','issue'],
    [p=>{p.IsInError=true;},'carrier_issue','issue'],
    [p=>{p.Stage='constructor';},'stage_unknown','unknown'],
    [p=>{p.Stage='Null';},'stage_unknown','unknown'],
    [p=>{delete p.Stage;},'stage_unknown','unknown'],
    [p=>{p.UsesStages=false;},'stage_unknown','unknown'],
    [p=>{delete p.IsInError;},'error_flag_unknown','reported_only']
  ]) {
    const payload=providerTracking(binding,CARRIER_NOW-1000);mutate(payload);
    const result=normalize(payload,binding).interpretation;
    assert.equal(result.reason,reason);assert.equal(result.qualification,qualification);assert.equal(result.handoverSupported,false);
  }
  const empty=normalize({Results:[],Stage:null,UsesStages:false,IsInError:false},binding);
  assert.equal(empty.interpretation.reason,'empty_results');
  const alias={Results:[{Parcel:'FIXTURE-PARCEL',Date:carrierIso(CARRIER_NOW-1000),Code:'collected'}],Stage:'Collected',UsesStages:true,IsInError:false};
  assert.equal(normalize(alias,binding).interpretation.reason,'parcel_missing','unverified field aliases are never inferred');
});

test('documented order-line placeholders are excluded from physical parcel coverage',()=>{
  const {binding}=carrierSourceFixture(),payload=providerTracking(binding,CARRIER_NOW-1000);
  payload.Results.unshift({ParcelNumber:binding.orderLineId,Timestamp:'2026-12-14T08:00:00',StatusCode:'OrderPlaced',CourierId:1,DeliveryType:'Collection'});
  const result=normalize(payload,binding);
  assert.equal(result.observedParcelCount,1);assert.equal(result.events.filter(x=>x.placeholder).length,1);
  assert.equal(result.interpretation.qualification,'dated_event');
  assert.equal(normalize({...payload,Results:[payload.Results[0]]},binding).interpretation.reason,'parcel_missing');
  const other={...payload.Results[1],ParcelNumber:'FOREIGN-PARCEL'};
  assert.equal(normalize({...payload,Results:[...payload.Results,other]},binding).interpretation.reason,'parcel_mismatch');
  assert.equal(normalize(payload,{...binding,parcelNumber:binding.orderLineId}).interpretation.reason,'parcel_identity_ambiguous');
});

test('reordering and identical redelivery are stable; differing status content at the same event identity is a conflict',()=>{
  const {binding}=carrierSourceFixture(),payload=providerTracking(binding,CARRIER_NOW-1000);
  const prior={...payload.Results[0],Timestamp:carrierIso(CARRIER_NOW-2000),StatusCode:'prior'};
  const a=normalize({...payload,Results:[prior,...payload.Results,...payload.Results]},binding);
  const b=normalize({...payload,Results:[...payload.Results,prior]},binding);
  assert.deepEqual(a,b);assert.equal(a.events.length,2);
  const conflict=normalize({...payload,Results:[...payload.Results,{...payload.Results[0],StatusCode:'contradiction'}]},binding);
  assert.equal(conflict.interpretation.reason,'conflicting_events');assert.equal(conflict.events.length,2);
  const later=normalize(payload,binding,CARRIER_NOW+1000);
  assert.equal(later.normalizedDigest,normalize(payload,binding).normalizedDigest);
  assert.notEqual(later.fetchedAt,normalize(payload,binding).fetchedAt);
});

test('timezone-less, invalid, future, precision-losing and unmatched times remain qualified reports',()=>{
  const {binding}=carrierSourceFixture();
  for (const timestamp of ['2026-12-16T10:00:00','2026-12-16T10:00:00-00:00','2026-02-31T10:00:00Z',
    '2026-12-16T10:00:00.1234567Z','2026-12-16T10:00:00+15:00',carrierIso(CARRIER_NOW+1000),'PRIVATE-NON-DATE']) {
    const payload=providerTracking(binding,CARRIER_NOW-1000);payload.Collected=payload.Results[0].Timestamp=timestamp;
    const out=normalize(payload,binding);assert.notEqual(out.interpretation.qualification,'dated_event',timestamp);
    assert.equal(out.interpretation.handoverSupported,false);
    assert.doesNotMatch(JSON.stringify(out),/PRIVATE-NON-DATE/);
  }
  const offset=providerTracking(binding,CARRIER_NOW-3600000);
  offset.Collected='2026-12-16T12:00:00+01:00';
  assert.equal(normalize(offset,binding).interpretation.qualification,'dated_event');
  offset.Collected='2026-12-16T10:00:00Z';
  assert.equal(normalize(offset,binding).interpretation.reason,'milestone_event_unmatched');
});

test('booking generation and delivery leg remain independent of retrieval and link-review times',()=>{
  const {binding}=carrierSourceFixture(),at=CARRIER_NOW-86400000;
  const result=normalize(providerTracking(binding,at),binding);
  assert.ok(Date.parse(binding.reviewedAt)>at);assert.equal(result.interpretation.qualification,'dated_event');
  const replacement={...binding,generation:randomUUID(),generationStartedAt:carrierIso(CARRIER_NOW-60000)};
  assert.equal(normalize(providerTracking(replacement,at),replacement).interpretation.reason,'event_predates_booking');
  assert.equal(normalize(providerTracking(binding,at),{...binding,bookedAt:null,generationStartedAt:null}).interpretation.reason,'booking_chronology_unknown');
  const delivery=providerTracking(binding,CARRIER_NOW-1000,{stage:'Delivered',deliveryType:'Collection'});
  assert.equal(normalize(delivery,binding).interpretation.reason,'delivery_leg_unverified');
  delivery.Results[0].DeliveryType='Delivery';assert.equal(normalize(delivery,binding).interpretation.deliveryReported,true);
  delivery.Collected=carrierIso(CARRIER_NOW-500);
  assert.equal(normalize(delivery,binding).interpretation.reason,'milestone_chronology_conflict');
});

test('complete response and normalized evidence bounds reject overflow, invalid types and active objects',()=>{
  const {binding}=carrierSourceFixture(),payload=providerTracking(binding,CARRIER_NOW-1000);
  assert.doesNotThrow(()=>normalize({...payload,Results:Array(100).fill(payload.Results[0])},binding));
  for (const value of [
    {...payload,Results:Array(101).fill(payload.Results[0])},
    {...payload,Results:{}},{...payload,UsesStages:'true'},
    {...payload,InternalData:'x'.repeat(LIVE_CARRIER_LIMITS.responseBytes)},
    {...payload,Results:[{...payload.Results[0],Timestamp:{value:'wrong'}}]},
    {...payload,Results:[{...payload.Results[0],CourierId:Infinity}]},
    new Proxy(payload,{get(){assert.fail('proxy read');}})
  ]) assert.throws(()=>normalize(value,binding),{code:'MEMORY_LIVE_CARRIER_INVALID'});
  const accessor={...payload};Object.defineProperty(accessor,'InternalData',{enumerable:true,get(){assert.fail('getter read');}});
  assert.throws(()=>normalize(accessor,binding),{code:'MEMORY_LIVE_CARRIER_INVALID'});
  const corrupt=structuredClone(normalize(payload,binding));corrupt.interpretation.deliveryReported=true;
  assert.throws(()=>assertNormalizedCarrierObservation(corrupt,binding),{code:'MEMORY_LIVE_CARRIER_INVALID'});
});

test('retained carrier projection is pure, reproducible across JSON restart, and distinct from local synthetic memory',()=>{
  const {state}=carrierSourceFixture(),before=structuredClone(state),first=view(state);
  assert.deepEqual(state,before);assert.equal(first.mode,'saved_live_evidence');assert.equal(first.coverage,'partial');
  assert.equal(first.executionAllowed,false);assert.equal(first.externalWrites,false);assert.equal(first.observations[0].status,'current');
  assert.equal(first.observations[0].linkAssurance,'owner_reviewed');
  assert.deepEqual(view(JSON.parse(JSON.stringify(state))),first);
  assert.doesNotMatch(JSON.stringify(first),/fixture-envelope|fixture-admission|Description|Details|rawResponseDigest/);
  assert.equal(Object.hasOwn(state,'businessMemory'),false);
  const minimized={workspace:state.workspace,orders:state.orders,channelData:state.channelData,approvals:state.approvals,
    carrierContext:minimizeCarrierContext(state,state.workspace.id)};
  assert.deepEqual(view(minimized),first);
  assert.equal(view({...minimized,carrierContext:{schema:'runvara-carrier-context/v1'}}).coverage,'unavailable');
});

test('original approval expiry and a later owner change do not erase a valid historical observation',()=>{
  const {state,read}=carrierSourceFixture();
  state.users=[{id:'new-owner',role:'owner',active:true,sessionVersion:1}];
  const later=CARRIER_NOW+600000;
  assert.equal(view(state,later).observations[0].status,'current');
  assert.equal(view(state,Date.parse(read.observation.fetchedAt)+LIVE_CARRIER_FRESHNESS_MS-1).observations[0].status,'current');
  assert.equal(view(state,Date.parse(read.observation.fetchedAt)+LIVE_CARRIER_FRESHNESS_MS).observations[0].status,'stale');
  assert.equal(view(state,Date.parse(read.observation.fetchedAt)+LIVE_CARRIER_FRESHNESS_MS).observations[0].handoverSupported,false);
});

for (const status of ['reserved','unavailable']) {
  test(`a later ${status} attempt suppresses current success but retains the last observation as history`,()=>{
    const {state,read}=carrierSourceFixture(),old=read.id;
    appendCarrierRead(state,{status,fetchedAt:CARRIER_NOW-1000});
    const observed=view(state).observations[0];
    assert.equal(observed.status,'unavailable');assert.equal(observed.handoverSupported,false);assert.equal(observed.history.sourceRef,old);
    assert.equal(observed.reason,status==='reserved'?'attempt_indeterminate':'latest_read_unavailable');
  });
}

test('an unresolved earlier issue or conflict cannot be cleared by fetching a later positive',()=>{
  for (const kind of ['issue','conflict']) {
    const {state,binding}=carrierSourceFixture(CARRIER_NOW,{withRead:false});
    const payload=providerTracking(binding,CARRIER_NOW-3600000);
    if (kind==='issue') payload.IsInError=true;
    else payload.Results.push({...payload.Results[0],StatusCode:'contradiction'});
    appendCarrierRead(state,{binding,payload,fetchedAt:CARRIER_NOW-10000});
    appendCarrierRead(state,{binding,fetchedAt:CARRIER_NOW-1000});
    const result=view(state).observations[0];assert.equal(result.status,'conflict');assert.equal(result.reason,'earlier_issue_unresolved');
    assert.equal(result.handoverSupported,false);
  }
});

test('event conflicts across receipts remain unresolved after later identical reads and expiry',()=>{
  const {state,binding}=carrierSourceFixture(CARRIER_NOW,{withRead:false});
  const payload=providerTracking(binding,CARRIER_NOW-3600000);
  appendCarrierRead(state,{binding,payload,fetchedAt:CARRIER_NOW-15000});
  const changed=structuredClone(payload);changed.Results[0].StatusCode='changed-status';
  appendCarrierRead(state,{binding,payload:changed,fetchedAt:CARRIER_NOW-10000});
  appendCarrierRead(state,{binding,payload,fetchedAt:CARRIER_NOW-1000});
  for (const now of [CARRIER_NOW,CARRIER_NOW+LIVE_CARRIER_FRESHNESS_MS]) {
    const result=view(state,now).observations[0];
    assert.equal(result.status,'conflict');assert.equal(result.reason,'retained_event_conflict');
    assert.equal(result.handoverSupported,false);assert.equal(result.deliveryReported,false);
  }
});

test('a same-generation delivery or later event cannot silently regress to a current positive',()=>{
  for (const earlierDelivered of [true,false]) {
    const {state,binding}=carrierSourceFixture(CARRIER_NOW,{withRead:false});
    const prior=providerTracking(binding,CARRIER_NOW-3600000,earlierDelivered?{stage:'Delivered',deliveryType:'Delivery'}:{});
    appendCarrierRead(state,{binding,payload:prior,fetchedAt:CARRIER_NOW-10000});
    appendCarrierRead(state,{binding,payload:providerTracking(binding,CARRIER_NOW-7200000),fetchedAt:CARRIER_NOW-1000});
    const result=view(state).observations[0];
    assert.equal(result.status,'conflict');assert.equal(result.reason,earlierDelivered?'carrier_stage_regression':'carrier_event_regression');
    assert.equal(result.handoverSupported,false);assert.equal(result.deliveryReported,false);
  }
});

test('current order or credential generation changes cannot relabel historical evidence',()=>{
  const f=carrierSourceFixture();f.state.orders[0].externalId='replacement-order';
  assert.equal(view(f.state).observations[0].status,'link_review');
  const g=carrierSourceFixture();g.connection.encryptedCredentials='new-fixture-envelope';
  g.admission.connectionHash=hash(g.connection);
  const result=view(g.state).observations[0];assert.equal(result.status,'link_review');assert.ok(result.history);
  assert.equal(result.handoverSupported,false);
});

test('revocation after completion preserves history; completion at or after revocation does not qualify',()=>{
  const {state,approval:a,read}=carrierSourceFixture();
  const at=carrierIso(Date.parse(read.finishedAt)+1),op=a.payload.operation;
  a.revocation={schema:'runvara-parcel2go-tracking-revocation/v1',requestId:op.requestId,operationHash:a.payload.operationHash,
    workspaceId:state.workspace.id,actorId:op.ownerId,sessionFingerprint:op.sessionFingerprint,at};
  a.history.push({revision:1,status:'revoked',actor:op.ownerId,at});
  assert.equal(view(state).observations[0].status,'current');
  a.revocation.at=read.finishedAt;a.history.at(-1).at=read.finishedAt;
  assert.equal(view(state).coverage,'unavailable');
});

for (const fault of ['receipt','operation','approval-missing','approval-type','decision','claim','sandbox','binding','plain-receipt','copied-id']) {
  test(`retained ${fault} corruption cannot manufacture a current live fact`,()=>{
    const {state,binding,read,approval:a}=carrierSourceFixture();
    if (fault==='receipt') read.observation.interpretation.deliveryReported=true;
    if (fault==='operation') a.payload.operation.maxTrackingRequests=2;
    if (fault==='approval-missing') state.approvals=[];
    if (fault==='approval-type') a.type='protected_parcel2go_quote';
    if (fault==='decision') a.decisionEvidence.ownerId='different-owner';
    if (fault==='claim') read.reservedAt=carrierIso(Date.parse(a.decidedAt)-1);
    if (fault==='sandbox') read.environment='sandbox';
    if (fault==='binding') binding.parcelNumber='OTHER-PARCEL';
    if (fault==='plain-receipt') {read.source='synthetic-carrier';read.transportAssurance=null;}
    if (fault==='copied-id') state.channelData.parcel2go.tracking.reads.push(structuredClone(read));
    rehashCarrierRead(read);
    assert.throws(()=>assertRetainedCarrierState(state,state.workspace.id,CARRIER_NOW),{code:'MEMORY_LIVE_CARRIER_INVALID'});
    assert.equal(view(state).coverage,'unavailable');assert.equal(view(state).observations.length,0);
  });
}

test('foreign nested source scope is distinguished from a correctly scoped malformed optional source',()=>{
  const foreign=carrierSourceFixture();foreign.read.observation.events[0].tenantId='other-tenant';rehashCarrierRead(foreign.read);
  assert.equal(view(foreign.state).scopeValid,false);
  const malformed=carrierSourceFixture();malformed.read.observation.events='bad';rehashCarrierRead(malformed.read);
  assert.equal(view(malformed.state).scopeValid,true);assert.equal(view(malformed.state).coverage,'unavailable');
  for (const target of ['order','connection','approval']) {
    const f=carrierSourceFixture();const row=target==='order'?f.state.orders[0]:target==='connection'?f.connection:f.approval;
    row.nested={workspace_id:'other-tenant'};
    assert.equal(view(f.state).scopeValid,false,target);
  }
});

test('optional source absence preserves other tenants and no caller can enlarge the retained collection bound',()=>{
  const state={workspace:{id:'another-workspace'},workRecords:[]};assert.equal(view(state).coverage,'not_supplied');
  const f=carrierSourceFixture();f.state.channelData.parcel2go.tracking.bindings=Array(21).fill(f.binding);
  assert.equal(view(f.state).coverage,'unavailable');
  const g=carrierSourceFixture();g.state.channelData.parcel2go.tracking.reads=Array(21).fill(g.read);
  assert.equal(view(g.state).coverage,'unavailable');
  const h=carrierSourceFixture();h.binding.extra='unreviewed';h.binding.version=trackingBindingVersion(h.binding);
  assert.equal(view(h.state).coverage,'unavailable');
});
