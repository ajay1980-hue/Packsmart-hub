import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';
import {buildOwnerReasoning} from '../lib/owner-reasoning.mjs';
import {carrierReceiptFixture, memoryFixtures} from './business-memory-fixtures.mjs';

const start = Date.UTC(2026, 11, 7, 18);

function open(env) {
  const store = createStore(env);
  const memory = createLocalBusinessMemory({env, store, schedulerEnabled:false, agentOpsEnabled:false});
  return {store, memory, queue:createImprovementQueue({store})};
}

async function seed({store, memory}, workspaceId) {
  const state = seedWorkspaceState({}, {workspaceId, email:workspaceId + '@example.test', passwordHash:'fixture-only'});
  await store.save(workspaceId, state);
  const session = {workspaceId, userId:state.users[0].id, sessionVersion:1};
  const {promise, label} = memoryFixtures(workspaceId, start);
  await memory.append(session, promise, start);
  await memory.append(session, label, start);
  return {session, label};
}

function carrierRead(session, label, capturedAt) {
  const source = carrierReceiptFixture(session.workspaceId, start, {capturedAt});
  const {booking, bookedAt} = label.value;
  const trackingRef = 'tracking-' + label.id;
  Object.assign(source.booking, {booking, bookedAt, trackingRef});
  Object.assign(source.events[0], {booking, trackingRef, observedAt:capturedAt,
    id:'scan-' + label.id, proofRef:'proof-' + label.id});
  return {carrier:{subject:label.subject, provider:source.provider, account:source.account,
    trackingRef, receipt:createSyntheticMemoryCarrierReceipt(source)}};
}

function replacement(previous, at) {
  return {...previous, id:'label-' + at, supersedes:previous.id, sourceRef:'proof-' + at,
    observedAt:at, receivedAt:at, value:{...previous.value, booking:'booking-' + at, bookedAt:at}};
}

async function view({store}, session, at) {
  const state = await store.get(session.workspaceId);
  const before = structuredClone(state);
  const result = buildOwnerReasoning(state, session.workspaceId, at);
  assert.deepEqual(structuredClone(state), before, 'reasoning must preserve the saved evidence and approvals');
  assert.equal(result.schema, 'owner-reasoning/v1');
  assert.equal(result.mode, 'review_only');
  assert.equal(result.executionAllowed, false);
  assert.equal(result.externalWrites, false);
  assert.equal(result.asOf, at);
  assert.notEqual(result.coverage, 'unavailable');
  assert.equal(result.headline, result.checks[0].title);
  const text = JSON.stringify(result);
  for (const value of [session.workspaceId, session.userId, 'fixture-only', '@example.test', 'dispatch-one',
    'SAMPLE-PARCEL', 'Dispatch-owner', 'synthetic-carrier', 'tracking-', 'proof-', 'memory-dispatch_']) {
    assert.ok(!text.includes(value), 'owner summary exposed a private reference');
  }
  assert.doesNotMatch(text, /[a-f0-9]{64}|"actions"|"actorUserId"|"sessionVersion"|"approvedBrief"/);
  return result;
}

test('owner reasoning follows verified dispatch reopens and only the current manual review across restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'owner-reasoning-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const env = {NODE_ENV:'test', SAAS_STATE_FILE:join(dir, 'state.json')};
  // Queue admission and audit timestamps use the process clock. Keep those
  // decisions on the synthetic carrier timeline, independent of the test date.
  let clock = start;
  t.mock.method(Date, 'now', () => clock);
  const app = open(env);
  const {session, label} = await seed(app, 'sample-packsmart');
  // Same order, owner display name and subject in a different workspace.
  const {session:second} = await seed(app, 'sample-second');
  const otherBefore = await app.store.get(second.workspaceId);
  let current = label;
  for (const [index, at] of [start, start + 2].entries()) {
    clock = at;
    const read = carrierRead(session, current, at);
    assert.ok(await app.memory.captureSyntheticSourceEvidence(session, read, at));
    assert.equal((await view(app, session, at)).metrics.completed, 1);
    clock = at + 1;
    current = replacement(current, clock);
    assert.equal(await app.memory.append(session, current, at + 1), true);
    const reopened = await view(app, session, at + 1);
    assert.equal(reopened.metrics.completed, 0);
    assert.equal(reopened.metrics.openActions, 1);
    assert.equal(reopened.metrics.dispatchFindings, index);
    assert.equal((await app.queue.read(session)).items.length, index);
    assert.equal(reopened.checks.find(row => row.code === 'handover').route, 'Operations');
    const repeats = reopened.checks.filter(row => row.code === 'reopened');
    assert.equal(repeats.length, index);
    if (repeats.length) {
      assert.match(repeats[0].route, /Operations/);
      assert.match(repeats[0].route, /Compliance/);
      assert.match(repeats[0].nextStep, /improvement queue/i);
    }
  }
  const [finding] = (await app.queue.read(session)).items;
  assert.equal(finding.evidence.count, 2);
  assert.equal(finding.status, 'open');
  const selection = {id:finding.id, version:finding.version};
  const conflict = {code:'IMPROVEMENT_VERSION_OR_DECISION_CONFLICT'};
  await assert.rejects(app.queue.decide(second, 'review', selection), conflict);
  await assert.rejects(app.queue.decide(session, 'approve', selection), conflict);
  await app.queue.decide(session, 'review', selection);
  const reviewed = await view(app, session, start + 3);
  assert.equal(reviewed.metrics.reviewed, 1);
  assert.equal(reviewed.metrics.approved, 0);
  assert.equal(reviewed.checks.find(row => row.code === 'improvement_review').priority, 'review');
  const approved = await app.queue.decide(session, 'approve', selection);
  assert.equal(approved.automaticSending, false);
  assert.equal(approved.delivery, 'manual_copy');
  const beforeRestart = await view(app, session, start + 3);
  assert.equal(beforeRestart.metrics.reviewed, 0);
  assert.equal(beforeRestart.metrics.approved, 1);
  assert.equal(beforeRestart.metrics.openActions, 1, 'a manual review cannot complete handover');
  assert.equal(beforeRestart.checks.find(row => row.code === 'improvement_review').priority, 'info');

  const restarted = open(env);
  assert.deepEqual(await view(restarted, session, start + 3), beforeRestart);
  clock = start + 4;
  assert.equal(await restarted.memory.append(session, current, start + 4), false);
  clock = start + 5;
  const latest = carrierRead(session, current, clock);
  assert.ok(await restarted.memory.captureSyntheticSourceEvidence(session, latest, clock));
  const saved = await restarted.store.get(session.workspaceId);
  clock = start + 6;
  assert.equal(await restarted.memory.captureSyntheticSourceEvidence(session, latest, clock), false);
  assert.deepEqual(await restarted.store.get(session.workspaceId), saved);
  const unchanged = await view(restarted, session, start + 6);
  assert.equal(unchanged.metrics.completed, 1);
  assert.ok(!unchanged.checks.some(row => row.code === 'handover'));
  assert.equal(unchanged.metrics.dispatchFindings, 1);
  assert.equal(unchanged.metrics.approved, 1);

  clock = start + 7;
  const changed = replacement(current, clock);
  await restarted.memory.append(session, changed, clock);
  const fresh = await view(restarted, session, start + 7);
  assert.equal(fresh.metrics.dispatchFindings, 1);
  assert.equal(fresh.metrics.approved, 0);
  assert.equal(fresh.metrics.reviewed, 0);
  assert.equal(fresh.checks.find(row => row.code === 'improvement_review').priority, 'review');
  const {items} = await restarted.queue.read(session);
  assert.equal(items.length, 1);
  assert.equal(items[0].evidence.count, 3);
  assert.equal(items[0].status, 'open');
  assert.notEqual(items[0].version, selection.version);
  await assert.rejects(restarted.queue.decide(session, 'approve', selection), conflict);
  const {improvementReviewAudit} = await restarted.store.get(session.workspaceId);
  assert.deepEqual(improvementReviewAudit.events.map(event => event.action), ['review','approve','invalidated']);
  const other = await view(restarted, second, start + 7);
  assert.equal(other.metrics.openActions, 1);
  assert.equal(other.metrics.dispatchFindings, 0);
  assert.equal(other.metrics.approved, 0);
  assert.ok(!other.checks.some(row => ['reopened', 'improvement_review'].includes(row.code)));
  assert.deepEqual((await restarted.queue.read(second)).items, []);
  assert.deepEqual(await restarted.store.get(second.workspaceId), otherBefore);
});
