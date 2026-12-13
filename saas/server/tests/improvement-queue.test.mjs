import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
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

test('production and partially configured stores never opt in to rehearsal writes or controls', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'improvement-disabled-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  for (const [index, settings] of [{}, {NODE_ENV:'production'}, {NODE_ENV:'test', SUPABASE_URL:'https://example.invalid'},
      {NODE_ENV:'test', SUPABASE_SERVICE_ROLE_KEY:'synthetic'}].entries()) {
    const env = {...settings, SAAS_STATE_FILE:path.join(directory, index + '.json')};
    const store = createStore(env), workspaceId = 'fixture';
    const state = seedWorkspaceState({}, {workspaceId, email:'owner@example.test', passwordHash:'synthetic'});
    state.workRecords = dispatchFixture(workspaceId).workRecords;
    await store.save(workspaceId, state);
    const persisted = await store.get(workspaceId);
    assert.equal(Object.hasOwn(persisted, 'improvementFindings'), false);
    assert.equal(Object.hasOwn(persisted, 'improvementReviewAudit'), false);
    const before = await fs.readFile(env.SAAS_STATE_FILE, 'utf8');
    assert.throws(() => createImprovementQueue({store}), {code:'IMPROVEMENT_LOCAL_ONLY'});
    assert.throws(() => createLocalBusinessMemory({store, env:{NODE_ENV:'test'},
      schedulerEnabled:false, agentOpsEnabled:false}), {code:'MEMORY_LOCAL_ONLY'});
    await assert.rejects(store.save(workspaceId, persisted, {improvementDecision:{}}), {code:'IMPROVEMENT_LOCAL_ONLY'});
    assert.equal(await fs.readFile(env.SAAS_STATE_FILE, 'utf8'), before);
  }
});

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
    if (snapshot.improvementFindings?.items?.length) throw new Error('simulated stop');
  }}), /simulated stop/);
  const beforeRestart = await store.get(id);
  assert.deepEqual(beforeRestart.workRecords, []);
  assert.deepEqual(beforeRestart.improvementFindings.items, []);
  const restarted = createStore(env);
  const queue = createImprovementQueue({store:restarted});
  const recovered = await restarted.get(id);
  assert.deepEqual(recovered.improvementFindings, beforeRestart.improvementFindings);
  assert.deepEqual(recovered.workRecords, []);
  recovered.workRecords = state.workRecords;
  await restarted.save(id,recovered);
  const saved = await restarted.get(id);
  assert.equal(saved.improvementFindings.items.length,1);
  assert.equal(saved.improvementFindings.items[0].evidence.count,2);
  saved.workRecords[0].history.push({...saved.workRecords[0].history[0]});
  await restarted.save(id,saved);
  assert.deepEqual((await restarted.get(id)).improvementFindings.items,saved.improvementFindings.items);
  assert.equal((await first(queue,session)).brief,saved.improvementFindings.items[0].brief);
  const other = (await restarted.get(second.workspaceId)).improvementFindings;
  assert.equal(other.items.length, 1);
  assert.notEqual(other.items[0].evidence.findingId, saved.improvementFindings.items[0].evidence.findingId);
});

async function approveCurrent(queue, session) {
  const original = await first(queue, session);
  await queue.decide(session, 'review', select(original));
  await queue.decide(session, 'approve', select(original));
  return original;
}

// Simulate opening a snapshot written by a previous version, or damaged on disk.
// Ordinary application saves are expected to discard client-supplied projections.
async function changeDiskSnapshot(env, workspaceId, change) {
  const all = JSON.parse(await fs.readFile(env.SAAS_STATE_FILE, 'utf8'));
  change(all[workspaceId], all);
  await fs.writeFile(env.SAAS_STATE_FILE, JSON.stringify(all));
}

for (const transition of ['more evidence', 'suppressed']) {
  test('a bare store invalidates approval at commit before any queue read: ' + transition, async t => {
    const {queue, env, session} = await setup(t);
    const original = await approveCurrent(queue, session);
    const id = session.workspaceId;
    const writer = createStore(env);
    const before = await writer.get(id);
    const oldRecords = before.workRecords;
    before.workRecords = transition === 'more evidence' ? dispatchFixture(id, 3).workRecords : [];
    await writer.save(id, before);
    const changed = await writer.get(id);
    const journal = changed.improvementReviewAudit;
    assert.deepEqual(journal.events.map(e => e.action), ['review', 'approve', 'invalidated']);
    const [, approval, invalidation] = journal.events;
    assert.equal(approval.approvedBrief, original.brief);
    assert.equal(Object.hasOwn(invalidation, 'approvedBrief'), false);
    assert.deepEqual(select(invalidation), select(original));
    assert.equal(invalidation.actorUserId, 'system');
    assert.equal(invalidation.sessionVersion, 0);
    assert.ok(invalidation.at >= approval.at);

    // A second bare writer restores the original evidence before the owner returns.
    const secondWriter = createStore(env);
    changed.workRecords = oldRecords;
    await secondWriter.save(id, changed);
    const freshQueue = createImprovementQueue({store:createStore(env)});
    const fresh = await first(freshQueue, session);
    assert.equal(fresh.status, 'open');
    assert.equal(fresh.brief, original.brief);
    assert.equal(fresh.generation, original.generation + 1);
    assert.notEqual(fresh.version, original.version);
    await assert.rejects(freshQueue.decide(session, 'approve', select(original)), refuses(409));
    await freshQueue.decide(session, 'review', select(fresh));
    await freshQueue.decide(session, 'approve', select(fresh));
  });
}

test('unrelated commits retain the same findings and work-history commits ignore caller-supplied findings and journal', async t => {
  const {queue, session, env} = await setup(t);
  const original = await approveCurrent(queue, session);
  const writer = createStore(env), id = session.workspaceId;
  const state = await writer.get(id);
  const expectedSnapshot = structuredClone(state.improvementFindings);
  const expectedJournal = structuredClone(state.improvementReviewAudit);
  state.workspace.name = 'Unrelated sample name';
  state.improvementFindings.items[0].brief = 'FORGED';
  delete state.improvementReviewAudit;
  await writer.save(id, state);
  const reused = await writer.get(id);
  assert.equal(reused.workspace.name, 'Unrelated sample name');
  assert.deepEqual(reused.improvementFindings, expectedSnapshot);
  assert.deepEqual(reused.improvementReviewAudit, expectedJournal);
  assert.equal((await first(queue, session)).status, 'approved');
  reused.workRecords = dispatchFixture(id, 3).workRecords;
  reused.improvementFindings.items = [];
  reused.improvementReviewAudit.events = [];
  await writer.save(id, reused);
  const derived = await writer.get(id);
  assert.equal(derived.improvementFindings.items.length, 1);
  assert.equal(derived.improvementFindings.items[0].evidence.count, 3);
  assert.equal(derived.improvementReviewAudit.events.at(-1).version, original.version);
  assert.equal(derived.improvementReviewAudit.events.at(-1).action, 'invalidated');
});

test('legacy, malformed, foreign and stale-generator findings are rebuilt from the correct workspace history', async t => {
  const {store, session, second, env} = await setup(t);
  const id = session.workspaceId;
  const expected = (await store.get(id)).improvementFindings;
  const other = (await store.get(second.workspaceId)).improvementFindings;
  for (const tampered of [
    null,
    { ...expected, items: 'not a list' },
    {...expected, items: [null]},
    {...expected, items: other.items},
    other,
    { ...expected, schema: 'retired-generator', items:[{brief:'STALE', evidence:{}}] },
    expected.items.map(item => ({...item, brief:'LEGACY'})),
    { ...expected, items: expected.items.map(item => ({ ...item, brief:'untrusted text' })) }
  ]) {
    await changeDiskSnapshot(env, id, state => { state.improvementFindings = tampered; });
    const freshStore = createStore(env);
    const freshQueue = createImprovementQueue({store:freshStore});
    const result = await first(freshQueue, session);
    assert.equal(result.brief, expected.items[0].brief);
    assert.equal(result.id, expected.items[0].evidence.findingId);
    await freshStore.save(id, await freshStore.get(id));
    assert.deepEqual((await freshStore.get(id)).improvementFindings, expected);
  }
});

test('the owner decision limit permits primary commits and records durable invalidation without losing the audit', async t => {
  const {queue, env, session} = await setup(t);
  const original = await approveCurrent(queue, session), id = session.workspaceId;
  // Generate a valid retained full journal from this synthetic workspace: 999
  // reviewed and invalidated generations, then a final active approval.
  await changeDiskSnapshot(env, id, state => {
    const journal = state.improvementReviewAudit;
    const [review, approval] = journal.events;
    const events = [];
    for (let generation = 0; generation <= 999; generation++) {
      const version = createHash('sha256').update(JSON.stringify([
        journal.schema, id, review.id, review.evidenceDigest, review.briefDigest, generation
      ])).digest('hex');
      events.push({...review, generation, version});
      if (generation < 999) events.push({...review, generation, version,
        action:'invalidated', actorUserId:'system', sessionVersion:0, at:approval.at});
      else events.push({...approval, generation, version});
    }
    assert.equal(events.length, 2000);
    assert.ok(Buffer.byteLength(JSON.stringify(events)) < 2 * 1024 * 1024);
    journal.events = events;
  });
  const writer = createStore(env);
  const atLimit = await first(queue, session);
  assert.equal(atLimit.status, 'approved');
  const state = await writer.get(id), retained = structuredClone(state.improvementReviewAudit.events);
  state.workRecords = [];
  await writer.save(id, state);
  const changed = await writer.get(id);
  assert.deepEqual(changed.workRecords, []);
  assert.equal(changed.improvementReviewAudit.events.at(-1).action, 'invalidated');
  assert.deepEqual(changed.improvementReviewAudit.events.slice(0, -1), retained);
  changed.workRecords = dispatchFixture(id).workRecords;
  await writer.save(id, changed);
  const fresh = await first(queue, session);
  assert.equal(fresh.brief, original.brief);
  assert.equal(fresh.status, 'open');
  assert.notEqual(fresh.version, atLimit.version);
  await assert.rejects(queue.decide(session, 'review', select(fresh)),
    error => error.code === 'IMPROVEMENT_AUDIT_FULL');
});

test('a corrupt journal remains preserved while primary work continues and the owner queue fails closed', async t => {
  const {queue, session, env} = await setup(t);
  const id = session.workspaceId;
  const corruption = {schema:'damaged', events:[{action:'approve', actorUserId:'unknown'}]};
  await changeDiskSnapshot(env, id, state => { state.improvementReviewAudit = corruption; });
  const writer = createStore(env);
  const state = await writer.get(id);
  state.workRecords = [];
  state.improvementReviewAudit = undefined;
  await writer.save(id, state);
  const current = await writer.get(id);
  assert.deepEqual(current.workRecords, []);
  assert.deepEqual(current.improvementReviewAudit, corruption);
  await assert.rejects(queue.read(session), error => error.code === 'IMPROVEMENT_AUDIT_INVALID');
});

for (const firstAccess of ['queue read', 'bare save']) {
  test('upgrade invalidates matching active legacy approval on first ' + firstAccess, async t => {
    const {queue, store, session, env} = await setup(t);
    const id = session.workspaceId;
    const original = await approveCurrent(queue, session);
    const oldJournal = structuredClone((await store.get(id)).improvementReviewAudit);
    await changeDiskSnapshot(env, id, state => {
      // A pre-upgrade bare writer could either wipe findings or leave an
      // unversioned array, with an A -> B -> A change invisible to the journal.
      if (firstAccess === 'queue read') delete state.improvementFindings;
      else state.improvementFindings = state.improvementFindings.items;
    });
    const bare = createStore(env);
    const openedQueue = createImprovementQueue({store:createStore(env)});
    if (firstAccess === 'bare save') await bare.save(id, await bare.get(id));
    else assert.equal((await first(openedQueue, session)).status, 'open');
    const current = await bare.get(id);
    const events = current.improvementReviewAudit.events;
    assert.deepEqual(events.slice(0, -1), oldJournal.events);
    assert.equal(events.at(-1).action, 'invalidated');
    assert.equal(events.at(-1).version, original.version);
    assert.equal(current.improvementFindings.schema, 'dispatch-improvement-findings/v1');
    assert.notEqual((await first(openedQueue, session)).version, original.version);
    await assert.rejects(openedQueue.decide(session, 'approve', select(original)), refuses(409));
  });
}

test('one commit records one timestamp and only system invalidation fields for every affected finding', async t => {
  const {store, queue, session, env} = await setup(t);
  const id = session.workspaceId, state = await store.get(id);
  state.workRecords.push({...state.workRecords[0], id:'dispatch-fixture-43'});
  await store.save(id, state);
  const items = (await queue.read(session)).items;
  assert.equal(items.length, 2);
  for (const item of items) {
    await queue.decide(session, 'review', select(item));
    await queue.decide(session, 'approve', select(item));
  }
  const bare = createStore(env);
  const before = await bare.get(id);
  before.workRecords = [];
  await bare.save(id, before);
  const after = await bare.get(id);
  const invalid = after.improvementReviewAudit.events.filter(event => event.action === 'invalidated');
  assert.equal(invalid.length, 2);
  assert.equal(invalid[0].at, invalid[1].at);
  for (const event of invalid) {
    assert.deepEqual(Object.keys(event).sort(), [
      'workspaceId','id','generation','version','evidenceDigest','briefDigest',
      'at','actorUserId','action','sessionVersion'
    ].sort());
    const original = items.find(item => item.id === event.id);
    assert.equal(event.version, original.version);
    assert.equal(event.actorUserId, 'system');
    assert.equal(event.sessionVersion, 0);
  }
});

test('the two MiB owner limit also leaves room for required invalidations', async t => {
  const {queue, session, env} = await setup(t);
  const id = session.workspaceId;
  await approveCurrent(queue, session);
  const hash = text => createHash('sha256').update(text).digest('hex');
  const limit = 2 * 1024 * 1024;
  await changeDiskSnapshot(env, id, state => {
    const journal = state.improvementReviewAudit;
    const [review, approval] = journal.events;
    // A historical, already-invalidated brief consumes the byte budget while
    // the last two decisions remain current. Only five entries are needed.
    const makeEvents = text => {
      const historical = {...review, id:hash('historical-finding'), briefDigest:hash(text)};
      historical.version = hash(JSON.stringify([journal.schema, id, historical.id,
        historical.evidenceDigest, historical.briefDigest, historical.generation]));
      return [historical, {...historical, action:'approve', approvedBrief:text},
        {...historical, action:'invalidated', actorUserId:'system', sessionVersion:0}, review, approval];
    };
    journal.events = makeEvents('');
    const remaining = limit - Buffer.byteLength(JSON.stringify(journal));
    journal.events = makeEvents('x'.repeat(remaining));
    assert.equal(Buffer.byteLength(JSON.stringify(journal)), limit);
  });
  assert.equal((await first(queue, session)).status, 'approved');
  const writer = createStore(env);
  const state = await writer.get(id);
  state.workRecords = dispatchFixture(id, 3).workRecords;
  await writer.save(id, state);
  const saved = await writer.get(id);
  assert.ok(Buffer.byteLength(JSON.stringify(saved.improvementReviewAudit)) > limit);
  assert.equal(saved.improvementReviewAudit.events.at(-1).action, 'invalidated');
  const fresh = await first(queue, session);
  assert.equal(fresh.status, 'open');
  await assert.rejects(queue.decide(session,'review',select(fresh)), error => error.code === 'IMPROVEMENT_AUDIT_FULL');
});

test('owner decisions cannot consume the invalidation byte reserve', async t => {
  const {queue, session, env} = await setup(t);
  await approveCurrent(queue, session);
  await changeDiskSnapshot(env, session.workspaceId, state => {
    state.improvementReviewAudit.events[0].unexpectedPadding = 'x'.repeat(2 * 1024 * 1024);
  });
  await assert.rejects(queue.read(session), error => error.code === 'IMPROVEMENT_AUDIT_INVALID');
});
