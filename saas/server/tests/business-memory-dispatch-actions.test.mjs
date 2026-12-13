import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {buildOwnerReasoning} from '../lib/owner-reasoning.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {carrierReceiptFixture, memoryFixtures} from './business-memory-fixtures.mjs';

const now = Date.UTC(2026, 11, 7, 18);
const subject = 'dispatch-one';
async function setup(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'memory-dispatch-actions-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const env = {NODE_ENV:'test', SAAS_STATE_FILE:path.join(directory, 'state.json')};
  const memoryFor = store => createLocalBusinessMemory({env, store, schedulerEnabled:false, agentOpsEnabled:false});
  const store = createStore(env), memory = memoryFor(store);
  const workspaceId = 'sample-packsmart';
  const state = seedWorkspaceState({}, {workspaceId, email:'sample@example.test', passwordHash:'sample-only'});
  await store.save(workspaceId, state);
  const session = {workspaceId, userId:state.users[0].id, sessionVersion:1};
  const facts = memoryFixtures(workspaceId, now);
  for (const fact of [facts.promise, facts.label, facts.labelNew]) await memory.append(session, fact, now);
  return {memory, session, facts, restart:() => memoryFor(createStore(env)), snapshot:() => store.get(workspaceId)};
}

function dispatchAction(display) {
  assert.equal(display.completed.filter(row => row.subject === subject).length, 0);
  const matches = display.actions.filter(row => row.subject === subject);
  assert.equal(matches.length, 1);
  return matches[0];
}

test('acknowledging a reminder cannot remove the outstanding handover from the owner brief', async t => {
  const {memory, session, snapshot} = await setup(t);
  const waiting = dispatchAction(await memory.read(session, now));
  assert.equal(await memory.acknowledge(session, waiting, now), true);
  assert.equal(dispatchAction(await memory.read(session, now)).promptDue, false);
  const brief = buildOwnerReasoning(await snapshot(), session.workspaceId, now);
  assert.equal(brief.coverage, 'partial');
  assert.equal(brief.checks.find(row => row.code === 'handover')?.priority, 'blocked');
  assert.equal(brief.metrics.completed, 0);
});

test('redelivered scan on a documented superseded label keeps the current handover acknowledgement quiet', async t => {
  const {memory, session, facts, restart} = await setup(t);
  const waiting = dispatchAction(await memory.read(session, now));
  assert.equal(waiting.code, 'handover');
  await memory.acknowledge(session, waiting, now);
  await memory.append(session, facts.oldScan, now + 1);
  assert.equal(await memory.append(session, facts.oldScan, now + 2), false);
  const afterRestart = dispatchAction(await restart().read(session, now + 2));
  assert.equal(afterRestart.version, waiting.version);
  assert.equal(afterRestart.promptDue, false);
  assert.equal(afterRestart.code, 'handover');
});

for (const [name, change] of [
  ['unknown booking', {booking:'unknown-booking'}],
  ['different order with a reused old booking ID', {orderRef:'SECOND-ORDER', booking:'old-label'}]
]) {
  test(name + ' on this dispatch requires one evidence-backed owner check', async t => {
    const {memory, session, facts, restart} = await setup(t);
    const waiting = dispatchAction(await memory.read(session, now));
    await memory.acknowledge(session, waiting, now);
    const mismatch = {...facts.oldScan, id:'unmatched-scan', sourceRef:'proof-unmatched-scan',
      value:{...facts.oldScan.value, ...change}};
    await memory.append(session, mismatch, now + 1);
    const blocked = dispatchAction(await memory.read(session, now + 1));
    assert.equal(blocked.code, 'check_handover');
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.executionAllowed, false);
    assert.equal(blocked.promptDue, true);
    assert.equal(blocked.owner, facts.promise.value.owner);
    assert.equal(blocked.dueAt, facts.promise.value.dueAt);
    for (const fact of [facts.promise, facts.labelNew, mismatch]) assert.ok(blocked.sources.includes(fact.sourceRef));
    assert.equal(await memory.acknowledge(session, waiting, now + 2), false);
    await memory.acknowledge(session, blocked, now + 2);
    assert.equal(await memory.append(session, mismatch, now + 3), false);
    const quiet = dispatchAction(await restart().read(session, now + 3));
    assert.equal(quiet.version, blocked.version);
    assert.equal(quiet.promptDue, false);
  });
}

test('correcting the current booking time renews an acknowledged check for the same uncertain scan', async t => {
  const {memory, session, facts, restart} = await setup(t);
  const uncertain = {...facts.scan, id:'ambiguous-scan', sourceRef:'unverified-tracking-read',
    supersedes:null, certainty:'uncertain'};
  await memory.append(session, uncertain, now);
  const first = dispatchAction(await memory.read(session, now));
  assert.equal(first.code, 'check_handover');
  assert.equal(await memory.acknowledge(session, first, now), true);
  const nextLabel = {...facts.labelNew, id:'corrected-current-label', sourceRef:'corrected-booking-receipt',
    supersedes:facts.labelNew.id, observedAt:now + 1, receivedAt:now + 1,
    value:{...facts.labelNew.value, bookedAt:now + 1}};
  await memory.append(session, nextLabel, now + 1);
  const next = dispatchAction(await restart().read(session, now + 1));
  assert.equal(next.code, 'check_handover');
  assert.notEqual(next.version, first.version);
  assert.equal(next.promptDue, true);
  assert.ok(next.sources.includes(nextLabel.sourceRef));
  assert.ok(next.sources.includes(uncertain.sourceRef));
  assert.equal(await memory.acknowledge(session, first, now + 1), false);
});

test('completion exposes event, carrier-read and local capture times from the matching current booking', async t => {
  const {memory, session, restart} = await setup(t);
  const snapshot = carrierReceiptFixture(session.workspaceId, now, {capturedAt:now - 1000});
  const carrier = {subject, provider:snapshot.provider, account:snapshot.account, trackingRef:snapshot.booking.trackingRef,
    receipt:createSyntheticMemoryCarrierReceipt(snapshot)};
  await memory.captureSyntheticSourceEvidence(session, {carrier}, now);
  assert.equal(await memory.captureSyntheticSourceEvidence(session, {carrier}, now + 1), false);
  const projected = await restart().read(session, now + 1);
  assert.equal(projected.actions.filter(action => action.subject === subject).length, 0);
  assert.equal(projected.completed.length, 1);
  const [done] = projected.completed;
  assert.equal(done.subject, subject);
  assert.equal(done.source, 'synthetic-carrier:' + carrier.receipt.reference);
  assert.equal(done.eventObservedAt, snapshot.events[0].observedAt);
  assert.equal(done.sourceObservedAt, snapshot.capturedAt);
  assert.equal(done.observedAt, now);
});

test('legacy matching scan keeps its recorded observation time without inventing a source-read timestamp', async t => {
  const {memory, session, facts} = await setup(t);
  await memory.append(session, {...facts.scan, supersedes:null}, now);
  const display = await memory.read(session, now);
  assert.equal(display.completed.length, 1);
  const [done] = display.completed;
  assert.equal(done.source, facts.scan.sourceRef);
  assert.equal(done.observedAt, facts.scan.observedAt);
  assert.equal(Object.hasOwn(done, 'sourceObservedAt'), false);
  assert.equal(Object.hasOwn(done, 'eventObservedAt'), false);
});

test('restoring an earlier booking ID cannot resurrect its legacy handover after an intervening replacement', async t => {
  const {memory, session, facts, restart} = await setup(t);
  await memory.append(session, {...facts.scan, supersedes:null}, now);
  assert.equal((await memory.read(session, now)).completed.length, 1);
  const replaced = {...facts.labelNew, id:'intervening-label', sourceRef:'proof-intervening',
    observedAt:now + 1, receivedAt:now + 1, supersedes:facts.labelNew.id,
    value:{...facts.labelNew.value, booking:'different-label', bookedAt:now + 1}};
  await memory.append(session, replaced, now + 1);
  assert.equal((await memory.read(session, now + 1)).completed.length, 0);
  const restored = {...facts.labelNew, id:'restored-label', sourceRef:'proof-restored',
    observedAt:now + 2, receivedAt:now + 2, supersedes:replaced.id};
  await memory.append(session, restored, now + 2);
  const display = await restart().read(session, now + 3);
  const pending = dispatchAction(display);
  assert.equal(pending.code, 'check_handover');
  assert.ok(pending.sources.includes(restored.sourceRef));
  assert.ok(pending.sources.includes(facts.scan.sourceRef));

  const late = {...facts.scan, id:'late-old-observation', sourceRef:'proof-before-rebooking',
    observedAt:facts.scan.observedAt + 1, receivedAt:now + 3, supersedes:facts.scan.id};
  await memory.append(session, late, now + 3);
  assert.equal((await memory.read(session, now + 3)).completed.length, 0, 'late arrival alone cannot turn an old scan into fresh proof');

  const fresh = {...facts.scan, id:'fresh-restored-booking-scan', sourceRef:'proof-after-rebooking',
    observedAt:now + 4, receivedAt:now + 4, supersedes:late.id};
  await memory.append(session, fresh, now + 4);
  const afterFreshScan = await restart().read(session, now + 4);
  assert.equal(afterFreshScan.completed.length, 1);
  assert.equal(afterFreshScan.completed[0].source, fresh.sourceRef);
});
