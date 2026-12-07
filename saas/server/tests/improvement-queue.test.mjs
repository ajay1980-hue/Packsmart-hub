import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';
import {dispatchFixture} from './improvement-evidence-fixtures.mjs';

async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'improvement-review-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const env = {NODE_ENV:'test', SAAS_STATE_FILE:path.join(directory, 'state.json')};
  const store = createStore(env);
  const sessions = [];
  for (const workspaceId of ['sample-packsmart', 'sample-second']) {
    const state = seedWorkspaceState({}, {workspaceId, email:workspaceId + '@example.test', passwordHash:'fixture'});
    state.workRecords = dispatchFixture(workspaceId).workRecords;
    await store.save(workspaceId, state);
    sessions.push({workspaceId, userId:state.users[0].id, sessionVersion:1});
  }
  return {store, queue:createImprovementQueue({store}), session:sessions[0], second:sessions[1], env};
}

const select = ({id, version}) => ({id, version});
const first = async (queue, session) => (await queue.read(session)).items[0];
const refuses = (status) => error => error.status === status;

test('only the retained owner can review and explicitly approve one exact manual handoff', async t => {
  const {store, queue, session, second} = await setup(t);
  const before = await store.get(session.workspaceId);
  const item = await first(queue, session);
  const input = select(item);
  await assert.rejects(queue.decide(second, 'review', input), refuses(409));
  await assert.rejects(queue.decide(session, 'approve', input), refuses(409));
  await assert.rejects(queue.decide({...session, sessionVersion:2}, 'review', input), refuses(403));
  await queue.decide(session, 'review', input);
  const results = await Promise.all([queue.decide(session, 'approve', input), queue.decide(session, 'approve', input)]);
  for (const result of results) {
    assert.equal(result.items[0].status, 'approved');
    assert.equal(result.automaticSending, false);
  }
  const saved = await store.get(session.workspaceId);
  const events = saved.improvementReviewAudit.events;
  assert.deepEqual(events.map(event => event.action), ['review', 'approve']);
  assert.equal(events[1].actorUserId, session.userId);
  assert.equal(events[1].approvedBrief, item.brief);
  for (const key of ['workRecords','orders','connections','settings','shippingProviders','approvals','businessMemory'])
    assert.deepEqual(saved[key], before[key], key);
  assert.equal((await store.get(second.workspaceId)).improvementReviewAudit, undefined);
  await queue.decide(session, 'dismiss', input);
  await assert.rejects(queue.decide(session, 'approve', input), refuses(409));
});

test('after a source disappears and returns, old review and approval links stay stale through restart', async t => {
  const {store, queue, session, env} = await setup(t);
  const original = await first(queue, session);
  await queue.decide(session, 'review', select(original));
  await queue.decide(session, 'approve', select(original));
  const saved = await store.get(session.workspaceId);
  const originalWork = structuredClone(saved.workRecords);
  saved.workRecords = [];
  await store.save(session.workspaceId, saved);
  assert.deepEqual((await queue.read(session)).items, []);
  assert.deepEqual((await queue.read(session)).items, []);
  const removed = await store.get(session.workspaceId);
  assert.deepEqual(removed.improvementReviewAudit.events.map(event=>event.action), ['review','approve','invalidated']);
  removed.workRecords = originalWork;
  await store.save(session.workspaceId, removed);
  const restored = createImprovementQueue({store:createStore(env)});
  const fresh = await first(restored, session);
  assert.equal(fresh.id, original.id);
  assert.equal(fresh.brief, original.brief);
  assert.equal(fresh.status, 'open');
  assert.notEqual(fresh.version, original.version);
  await assert.rejects(restored.decide(session, 'review', select(original)), refuses(409));
  await restored.decide(session, 'review', select(fresh));
  await assert.rejects(restored.decide(session, 'approve', select(original)), refuses(409));
  await restored.decide(session, 'approve', select(fresh));
});

test('new evidence invalidates a reviewed version on a stale decision and requires fresh owner review', async t => {
  const {store, queue, session} = await setup(t);
  const original = await first(queue, session);
  await queue.decide(session, 'review', select(original));
  const saved = await store.get(session.workspaceId);
  saved.workRecords = dispatchFixture(session.workspaceId, 3).workRecords;
  await store.save(session.workspaceId, saved);
  await assert.rejects(queue.decide(session, 'approve', select(original)), refuses(409));
  const fresh = await first(queue, session);
  assert.equal(fresh.status,'open');
  assert.notEqual(fresh.version,original.version);
  assert.notEqual(fresh.brief,original.brief);
  await assert.rejects(queue.decide(session,'approve',select(fresh)),refuses(409));
});

test('revocation during an optimistic write aborts the owner decision', async t => {
  const {store, queue, session} = await setup(t);
  const item = await first(queue, session);
  const write = store.save.bind(store);
  let race = true;
  store.save = async (workspaceId, state, options) => {
    if (race) {
      race = false;
      const changed = await store.get(workspaceId);
      changed.users[0].sessionVersion++;
      await write(workspaceId,changed);
    }
    return write(workspaceId,state,options);
  };
  await assert.rejects(queue.decide(session,'review',select(item)), refuses(403));
  assert.equal((await store.get(session.workspaceId)).improvementReviewAudit, undefined);
});

test('dispatch save materialises a brief before review and recovers after interrupted commit and replay', async t => {
  const {store, session, second, env} = await setup(t);
  const id = session.workspaceId;
  const state = await store.get(id);
  state.workRecords = [];
  await store.save(id, state);
  state.workRecords = dispatchFixture(id).workRecords;
  await assert.rejects(store.save(id,state,{beforeCommit(snapshot) {
    if (snapshot.improvementFindings?.length) throw new Error('simulated stop');
  }}), /simulated stop/);
  const restarted = createStore(env);
  const queue = createImprovementQueue({store:restarted});
  const recovered = await restarted.get(id);
  assert.deepEqual(recovered.improvementFindings, []);
  assert.deepEqual(recovered.workRecords, []);
  recovered.workRecords = state.workRecords;
  await restarted.save(id,recovered);
  const saved = await restarted.get(id);
  assert.equal(saved.improvementFindings.length,1);
  assert.equal(saved.improvementFindings[0].evidence.count,2);
  saved.workRecords[0].history.push({...saved.workRecords[0].history[0]});
  await restarted.save(id,saved);
  assert.deepEqual((await restarted.get(id)).improvementFindings,saved.improvementFindings);
  assert.equal((await first(queue,session)).brief,saved.improvementFindings[0].brief);
  assert.equal((await restarted.get(second.workspaceId)).improvementFindings,undefined);
});
