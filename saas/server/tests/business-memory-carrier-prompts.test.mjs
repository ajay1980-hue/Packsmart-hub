import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {issueSyntheticPaymentReceiptBatch} from '../lib/business-memory-payment-source.mjs';
import {carrierReceiptFixture, memoryFixtures, paymentReceiptFixtures} from './business-memory-fixtures.mjs';

const now = Date.UTC(2026, 11, 7, 18);
const workspaceId = 'sample-packsmart';

async function setup(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'memory-carrier-prompts-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const env = {NODE_ENV:'test', SAAS_STATE_FILE:path.join(dir, 'state.json')};
  const store = createStore(env);
  const memory = createLocalBusinessMemory({store, env, schedulerEnabled:false, agentOpsEnabled:false});
  const state = seedWorkspaceState({}, {workspaceId, email:'owner@example.test', passwordHash:'fixture'});
  await store.save(workspaceId, state);
  const session = {workspaceId, userId:state.users[0].id, sessionVersion:1};
  const facts = memoryFixtures(workspaceId, now);
  await memory.append(session, facts.promise, now);
  await memory.append(session, facts.label, now);
  const snapshot = carrierReceiptFixture(workspaceId, now, {old:true});
  snapshot.events = [];
  const carrier = {subject:facts.promise.subject, provider:snapshot.provider, account:snapshot.account,
    trackingRef:snapshot.booking.trackingRef, receipt:createSyntheticMemoryCarrierReceipt(snapshot)};
  return {memory, store, session, facts, carrier};
}

test('one missing carrier scan produces one dispatch prompt while payment and reconciliation stay visible', async t => {
  const {memory, store, session, facts, carrier} = await setup(t);
  const {batch, paid} = paymentReceiptFixtures(workspaceId, now);
  // One payment receipt ID has two different amounts. This is a separate check.
  const payment = issueSyntheticPaymentReceiptBatch(batch([paid, {...paid, amountPence:paid.amountPence+1}]));
  await memory.captureSyntheticSourceEvidence(session, {carrier, payment}, now);
  const view = await memory.read(session, now);
  const {entries} = (await store.get(workspaceId)).businessMemory;
  const scan = entries.find(row => row.kind === 'handover');
  const carrierRead = entries.find(row => row.kind === 'receipt_observation' && row.value.domain === 'carrier');
  const paymentRead = entries.find(row => row.kind === 'receipt_observation' && row.value.domain === 'payment');
  assert.deepEqual(view.actions.map(action => action.code).sort(), ['check_handover', 'check_source_evidence']);
  const dispatch = view.actions.find(action => action.code === 'check_handover');
  const paymentAction = view.actions.find(action => action.code === 'check_source_evidence');
  assert.equal(dispatch.owner, facts.promise.value.owner);
  assert.equal(dispatch.dueAt, facts.promise.value.dueAt);
  assert.equal(dispatch.status, 'blocked');
  assert.equal(dispatch.executionAllowed, false);
  for (const row of [facts.promise, facts.label, scan, carrierRead]) assert.ok(dispatch.sources.includes(row.sourceRef));
  assert.deepEqual(paymentAction.sources, [paymentRead.sourceRef]);
  assert.equal(view.completed.length, 0);
  assert.deepEqual(view.reconciliation.candidates.map(row => row.sourceId).sort(), [carrierRead.id, paymentRead.id].sort());

  await memory.acknowledge(session, dispatch, now);
  const before = await memory.read(session, now);
  const journalBeforeReplay = (await store.get(workspaceId)).businessMemory;
  assert.equal(await memory.captureSyntheticSourceEvidence(session, {carrier, payment}, now+1), false);
  assert.deepEqual((await store.get(workspaceId)).businessMemory, journalBeforeReplay);
  const after = await memory.read(session, now+1);
  assert.deepEqual(after.actions, before.actions);
  assert.equal(after.actions.find(row => row.actionId === dispatch.actionId).promptDue, false);
  assert.equal(after.actions.find(row => row.actionId === paymentAction.actionId).promptDue, true);
  assert.deepEqual(after.reconciliation.candidates, before.reconciliation.candidates);
});

for (const reuseBookingId of [false, true]) {
  test('an earlier carrier read remains separately reviewable after ' +
      (reuseBookingId ? 'the booking time is corrected' : 'the booking is replaced'), async t => {
    const {memory, store, session, facts, carrier} = await setup(t);
    await memory.captureSyntheticSourceEvidence(session, {carrier}, now);
    const {entries} = (await store.get(workspaceId)).businessMemory;
    const receipt = entries.find(row => row.kind === 'receipt_observation');
    const replacement = structuredClone(facts.labelNew);
    if (reuseBookingId) replacement.value.booking = facts.label.value.booking;
    await memory.append(session, replacement, now+1);
    const view = await memory.read(session, now+1);
    const standalone = view.actions.find(row => row.code === 'check_source_evidence' && row.subject === receipt.subject);
    assert.ok(standalone, 'a different current booking basis cannot absorb the earlier source check');
    assert.deepEqual(standalone.sources, [receipt.sourceRef]);
    assert.ok(view.actions.some(action => action.subject === facts.promise.subject));
    assert.ok(view.reconciliation.candidates.some(row => row.sourceId === receipt.id));
    assert.equal(view.completed.length, 0);
  });
}

for (const reason of ['carrier_event_conflict', 'booking_cancelled']) {
  test('exact redelivery preserves an acknowledged ' + reason + ' and a newer positive scan cannot clear it', async t => {
    const {memory, store, session, carrier} = await setup(t);
    const sample = carrierReceiptFixture(workspaceId, now, {old:true});
    if (reason === 'booking_cancelled') sample.booking.status = 'cancelled';
    else sample.events.push({...sample.events[0], stage:'delivered'});
    const issue = () => ({...carrier, receipt:createSyntheticMemoryCarrierReceipt(sample)});
    await memory.captureSyntheticSourceEvidence(session, {carrier:issue()}, now);
    const view = await memory.read(session, now);
    assert.deepEqual(view.actions.map(row => row.code), ['check_handover']);
    assert.equal(view.completed.length, 0);
    const {entries} = (await store.get(workspaceId)).businessMemory;
    assert.equal(entries.find(row => row.kind === 'receipt_observation').value.reason, reason);
    const [action] = view.actions;
    assert.equal(await memory.acknowledge(session, action, now), true);
    const acknowledged = await memory.read(session, now);
    assert.equal(acknowledged.actions[0].promptDue, false);
    const journalBeforeReplay = (await store.get(workspaceId)).businessMemory;
    assert.equal(await memory.captureSyntheticSourceEvidence(session, {carrier:issue()}, now+1), false);
    assert.deepEqual((await store.get(workspaceId)).businessMemory, journalBeforeReplay);
    assert.deepEqual((await memory.read(session, now+1)).actions, acknowledged.actions);

    const newer = carrierReceiptFixture(workspaceId, now, {old:true, capturedAt:now+2});
    const positive = {...carrier, receipt:createSyntheticMemoryCarrierReceipt(newer)};
    await memory.captureSyntheticSourceEvidence(session, {carrier:positive}, now+2);
    const unresolved = await memory.read(session, now+2);
    assert.equal(unresolved.completed.length, 0);
    assert.equal(unresolved.reconciliation.candidateCount, 1);
    assert.equal(unresolved.actions[0].status, 'blocked');
    assert.equal(unresolved.actions[0].promptDue, true);
    assert.notEqual(unresolved.actions[0].version, action.version);
    assert.equal(await memory.captureSyntheticSourceEvidence(session, {carrier:positive}, now+3), false);
  });
}
