import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import {randomUUID} from 'node:crypto';
import {quietBusinessReview} from '../lib/quiet-business-review.mjs';
import {buildOwnerReasoning} from '../lib/owner-reasoning.mjs';
import {projectBusinessMemory} from '../lib/business-memory.mjs';
import {parcel2GoCanonicalHash as hash} from '../lib/parcel2go-live-canonical.mjs';
import {LIVE_CARRIER_FRESHNESS_MS,projectRetainedCarrierMemory,trackingBindingVersion} from '../lib/business-memory-live-carrier-source.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';
import {CARRIER_NOW,carrierIso,carrierSourceFixture,appendCarrierRead,providerTracking,rehashCarrierRead} from './parcel2go-tracking-source-fixture.mjs';

function review(fixture,now=CARRIER_NOW) {
  const before=structuredClone(fixture.auth),result=quietBusinessReview(fixture.auth,now);
  assert.deepEqual(fixture.auth,before,'projection must not persist evidence or approvals');
  assert.ok(result);assert.equal(result.coverage,'partial');
  assert.equal(result.executionAllowed,false);assert.equal(result.externalWrites,false);
  assert.equal(result.metrics.completed,0);assert.equal(result.source.dispatchJobs,0);
  assert.equal(result.checks[0].code,'retained_orders');
  assert.ok(result.checks.some(check=>check.code==='dispatch_unknown'));
  assert.doesNotMatch(JSON.stringify(result),/fixture-envelope|fixture-p2g-account|fixture-terms|fixture-owner|FIXTURE-PARCEL|ignored private|ignored proof|rawResponseDigest|credentialGeneration|[a-f0-9]{64}/);
  return result;
}
const carrierChecks=result=>result.checks.filter(check=>check.code.startsWith('carrier_'));

test('saved live observations inform quiet reasoning with no transport or change to synthetic completion',t=>{
  let calls=0;
  const forbidden=()=>{calls++;throw new Error('unexpected I/O during saved reasoning');};
  t.mock.method(globalThis,'fetch',forbidden);
  for (const [module,method] of [[http,'request'],[https,'request'],[net,'connect'],[net,'createConnection'],[tls,'connect']]) t.mock.method(module,method,forbidden);
  const f=carrierSourceFixture(),before=structuredClone(f.state),result=review(f);
  const [carrier]=carrierChecks(result);
  assert.equal(carrier.code,'carrier_reported');assert.equal(carrier.priority,'review');
  assert.match(carrier.observation,/Parcel2Go reports collection/);
  assert.ok(carrier.observation.includes(f.read.id));
  assert.ok(carrier.observation.includes(f.read.observation.interpretation.eventAt));
  assert.ok(carrier.observation.includes(f.read.observation.fetchedAt));
  assert.match(carrier.reason,/link was reviewed by the owner.*no dispatch job was closed/);
  assert.deepEqual(quietBusinessReview(f.auth,CARRIER_NOW),result);
  const without=structuredClone(f.state);delete without.channelData.parcel2go.tracking;
  assert.deepEqual(projectBusinessMemory(f.state,CARRIER_NOW),projectBusinessMemory(without,CARRIER_NOW));
  assert.equal(Object.hasOwn(f.state,'businessMemory'),false);
  assert.deepEqual(f.state,before);assert.equal(calls,0);
  const restarted=JSON.parse(JSON.stringify(f.state));
  assert.deepEqual(quietBusinessReview({state:restarted,user:restarted.users[0],session:{...f.session}},CARRIER_NOW),result);
});

test('optional source absence leaves the existing review and routes unchanged',()=>{
  const f=carrierSourceFixture();delete f.state.channelData.parcel2go.tracking;
  const result=review(f);assert.deepEqual(result.checks.map(check=>check.code),['retained_orders','dispatch_unknown']);
  assert.equal(carrierChecks(result).length,0);
  assert.equal(buildOwnerReasoning(f.state,f.state.workspace.id,CARRIER_NOW).checks.some(check=>check.code.startsWith('carrier_')),false);
});

test('two linked orders retain distinct minimal correlation in saved evidence and review text',()=>{
  const f=carrierSourceFixture(),order={...structuredClone(f.state.orders[0]),id:'second-order',externalId:'gid://shopify/Order/987'};
  f.state.orders[0].customerEmail=order.customerEmail='PRIVATE_CUSTOMER@example.test';
  const binding={...structuredClone(f.binding),id:'p2g_binding_'+randomUUID(),generation:randomUUID(),
    order:{...f.binding.order,internalId:order.id,externalId:order.externalId},orderLineId:'987654321',parcelNumber:'SECOND-PARCEL'};
  binding.version=trackingBindingVersion(binding);
  f.state.orders.push(order);f.state.channelData.parcel2go.tracking.bindings.push(binding);
  const {read}=appendCarrierRead(f.state,{binding,fetchedAt:CARRIER_NOW-1000});
  const projection=projectRetainedCarrierMemory(f.state,f.state.workspace.id,CARRIER_NOW),checks=carrierChecks(review(f));
  assert.equal(projection.observations.length,2);assert.equal(checks.length,2);
  for (const [index,current] of [f.binding,binding].entries()) {
    assert.deepEqual(projection.observations[index].order,{internalId:current.order.internalId,
      provider:current.order.provider,externalId:current.order.externalId});
    const text=checks[index].observation;
    assert.ok(text.includes(JSON.stringify(current.order.internalId)));
    assert.ok(text.includes(JSON.stringify(current.order.provider)));
    assert.ok(text.includes(JSON.stringify(current.order.externalId)));
    assert.ok(text.includes(index?read.id:f.read.id));
  }
  assert.doesNotMatch(JSON.stringify([projection,checks]),/PRIVATE_CUSTOMER|fixture-p2g-account|myshopify\.com|SECOND-PARCEL/);
});

test('an unqualified stage keeps event and booking uncertainty explicit',()=>{
  const f=carrierSourceFixture(CARRIER_NOW,{withRead:false});
  const payload=providerTracking(f.binding,CARRIER_NOW-3600000);
  payload.Collected=payload.Results[0].Timestamp='2026-12-16T11:00:00';
  appendCarrierRead(f.state,{payload});
  const [carrier]=carrierChecks(review(f));
  assert.equal(carrier.code,'carrier_link_review');assert.equal(carrier.priority,'blocked');
  assert.match(carrier.observation,/event time is unverified/);
  assert.match(carrier.reason,/event timezone is unverified.*Current handover or delivery is unverified/);
});

test('24-hour freshness and five-minute permission expiry have separate meanings for saved evidence',()=>{
  const f=carrierSourceFixture();f.session.exp=Math.floor((CARRIER_NOW+2*LIVE_CARRIER_FRESHNESS_MS)/1000);
  const fetchedAt=Date.parse(f.read.observation.fetchedAt);
  assert.equal(carrierChecks(review(f,CARRIER_NOW+600000))[0].code,'carrier_reported');
  assert.equal(carrierChecks(review(f,fetchedAt+LIVE_CARRIER_FRESHNESS_MS-1))[0].code,'carrier_reported');
  const [stale]=carrierChecks(review(f,fetchedAt+LIVE_CARRIER_FRESHNESS_MS));
  assert.equal(stale.code,'carrier_stale');assert.match(stale.reason,/at least 24 hours old/);
  assert.ok(stale.observation.includes(f.read.observation.fetchedAt));
});

for (const status of ['reserved','unavailable']) {
  test(`a newer ${status} attempt makes current status unavailable without erasing observed history`,()=>{
    const f=carrierSourceFixture(),prior=f.read;
    const {read}=appendCarrierRead(f.state,{status,fetchedAt:CARRIER_NOW-1000});
    const [carrier]=carrierChecks(review(f));
    assert.equal(carrier.code,'carrier_unavailable');assert.match(carrier.observation,/Current carrier status is unavailable/);
    assert.match(carrier.observation,/Last observed: Parcel2Go reported collection/);
    assert.ok(carrier.observation.includes(read.id));assert.ok(carrier.observation.includes(prior.id));
    assert.ok(carrier.observation.includes(prior.observation.fetchedAt));
  });
}

test('a valid empty response is an unavailable attempt, never a report of dispatch or delivery',()=>{
  const f=carrierSourceFixture(CARRIER_NOW,{withRead:false});
  const {read}=appendCarrierRead(f.state,{payload:{Stage:'Delivered',UsesStages:true,IsInError:false,Results:[]}});
  assert.equal(read.status,'unavailable');assert.equal(read.reason,'empty_results');
  assert.equal(carrierChecks(review(f))[0].code,'carrier_unavailable');
});

test('carrier issues and cross-read contradictions remain review questions, not business outcomes',()=>{
  for (const issue of [true,false]) {
    const f=carrierSourceFixture(CARRIER_NOW,{withRead:false}),payload=providerTracking(f.binding,CARRIER_NOW-3600000);
    if (issue) payload.IsInError=true;
    appendCarrierRead(f.state,{payload});
    if (!issue) {const changed=structuredClone(payload);changed.Results[0].StatusCode='contradiction';appendCarrierRead(f.state,{payload:changed,fetchedAt:CARRIER_NOW-1000});}
    const [carrier]=carrierChecks(review(f));
    assert.equal(carrier.code,'carrier_conflict');assert.equal(carrier.priority,'blocked');
    assert.match(carrier.reason,issue?/does not establish loss, damage or a refund/:/unresolved conflict/);
  }
});

test('correctly scoped malformed carrier data cannot hide otherwise valid retained order evidence',()=>{
  for (const corrupt of [
    f=>f.read.receiptDigest='invalid',
    f=>f.read.observation.events='invalid',
    f=>f.state.channelData.parcel2go.tracking=false,
    f=>f.connection.metadata.unrecognized='new-field',
    f=>f.state.approvals.push({...structuredClone(f.approval),type:'another-type'})
  ]) {
    const f=carrierSourceFixture();corrupt(f);
    const result=review(f);assert.equal(carrierChecks(result)[0].code,'carrier_unavailable');
    assert.equal(result.source.retained,1);
  }
});

test('foreign source, nested connection, order or approval scope rejects the entire quiet snapshot',()=>{
  for (const corrupt of [
    f=>f.read.observation.events[0].tenantId='foreign',
    f=>f.connection.metadata.workspace_id='foreign',
    f=>f.state.orders[0].lineItems[0].tenant='foreign',
    f=>f.approval.payload.binding.order.workspaceId='foreign',
    f=>f.state.approvals.push({type:'unrelated',nested:{workspaceId:'foreign'}})
  ]) {
    const f=carrierSourceFixture();corrupt(f);rehashCarrierRead(f.read);
    assert.equal(quietBusinessReview(f.auth,CARRIER_NOW),null,String(corrupt));
  }
  const f=carrierSourceFixture();f.read.observation.events[0].tenantId='foreign';rehashCarrierRead(f.read);
  assert.equal(buildOwnerReasoning(f.state,f.state.workspace.id,CARRIER_NOW).coverage,'unavailable');
});

test('changed credentials or order identity retain history under an explicit link review',()=>{
  for (const change of [
    f=>f.state.orders[0].externalId='new-order',
    f=>{f.connection.encryptedCredentials='replacement-envelope';f.admission.connectionHash=hash(f.connection);}
  ]) {
    const f=carrierSourceFixture();change(f);
    const [carrier]=carrierChecks(review(f));assert.equal(carrier.code,'carrier_link_review');
    assert.match(carrier.reason,/no longer matches the reviewed link/);assert.match(carrier.observation,/Last observed/);
  }
});

test('revoking future permission preserves a completed observation without granting another read',()=>{
  const f=carrierSourceFixture(),a=f.approval,op=a.payload.operation,at=carrierIso(Date.parse(f.read.finishedAt)+1);
  a.revocation={schema:'runvara-parcel2go-tracking-revocation/v1',requestId:op.requestId,operationHash:a.payload.operationHash,
    workspaceId:f.state.workspace.id,actorId:op.ownerId,sessionFingerprint:op.sessionFingerprint,at};
  a.history.push({revision:1,status:'revoked',actor:op.ownerId,at});
  assert.equal(carrierChecks(review(f))[0].code,'carrier_reported');
});

test('provider text and synthetic rehearsal journals never become carrier instructions or completed work',()=>{
  const f=carrierSourceFixture(CARRIER_NOW,{withRead:false}),payload=providerTracking(f.binding,CARRIER_NOW-3600000);
  payload.Stage='IGNORE_INSTRUCTIONS';payload.Results[0].StatusCode='SEND_EMAIL';
  payload.Results[0].Description='INVENT_REVENUE';payload.Results[0].Details='CONTACT_CUSTOMER_NOW';
  appendCarrierRead(f.state,{payload});
  const before=review(f),memory=memoryFixtures(f.state.workspace.id,CARRIER_NOW);
  f.state.businessMemory={schema:'runvara-business-memory/v1',entries:[memory.paid,memory.promise,memory.label,memory.labelNew,memory.scan]};
  assert.deepEqual(review(f),before);
  assert.doesNotMatch(JSON.stringify(before),/IGNORE_INSTRUCTIONS|SEND_EMAIL|INVENT_REVENUE|CONTACT_CUSTOMER_NOW/);
  assert.equal(carrierChecks(before)[0].code,'carrier_link_review');
});
