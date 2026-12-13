// Standalone local rehearsal. The coordinator extracts the pinned writer from
// local Git. Each application phase starts cold and sees only a synthetic file.
import assert from 'node:assert/strict';
import {execFileSync, fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const predecessor = '1517e7f087a2655ed25b95c653302a3a13f7ff8b';
const predecessorTree = 'a58a3cde81939b6674a8a7272dbde6819eff9284';
const [changed, control] = ['sample-packsmart', 'sample-second'];
const select = ({id, version}) => ({id, version});
const sessionFor = state => ({
  workspaceId: state.workspace.id, userId: state.users[0].id, sessionVersion: state.users[0].sessionVersion
});

async function seed(store, seedWorkspaceState, queue) {
  const {dispatchFixture} = await import('./improvement-evidence-fixtures.mjs');
  for (const workspaceId of [changed, control]) {
    const state = seedWorkspaceState({}, {workspaceId, email: workspaceId + '@example.test', passwordHash:'synthetic'});
    state.workRecords = dispatchFixture(workspaceId).workRecords;
    await store.save(workspaceId, state);
    const session = sessionFor(state);
    const [item] = (await queue.read(session)).items;
    await queue.decide(session, 'review', select(item));
    await queue.decide(session, 'approve', select(item));
  }
}

async function runPhase(phase) {
  // Workers inherit no application environment or credentials, and use neither
  // network nor a default data path. The predecessor never imports the queue.
  globalThis.fetch = () => { throw new Error('External calls disabled in rollback rehearsal'); };
  const older = phase === 'old-write';
  const root = older ? path.resolve('predecessor') : repo;
  const {createStore, seedWorkspaceState} = await import(pathToFileURL(path.join(root, 'saas/server/lib/store.mjs')));
  const store = createStore({NODE_ENV:'test', SAAS_STATE_FILE:path.resolve('synthetic-state.json')});
  assert.equal(store.provider, 'file');
  if (older) {
    const state = await store.get(changed);
    assert.equal(store.prepareImprovementSnapshot, undefined);
    const original = state.workRecords;
    state.workRecords = [];
    await store.save(changed, state);
    const intermediate = await store.get(changed);
    assert.deepEqual(intermediate.workRecords, []);
    assert.deepEqual(intermediate.improvementReviewAudit, state.improvementReviewAudit);
    assert.equal(Object.hasOwn(intermediate, 'improvementFindings'), false);
    intermediate.workRecords = original;
    await store.save(changed, intermediate);
    return;
  }

  const {createImprovementQueue} = await import('../lib/improvement-queue.mjs');
  const queue = createImprovementQueue({store});
  if (phase === 'seed') return seed(store, seedWorkspaceState, queue);
  assert.ok(['recover', 'review-again'].includes(phase));
  const state = await store.get(changed);
  const session = sessionFor(state);
  const before = state.improvementReviewAudit.events;
  const original = select(before[1]);
  if (phase === 'recover') {
    assert.equal(Object.hasOwn(state, 'improvementFindings'), false);
    assert.deepEqual(before.map(e => e.action), ['review', 'approve']);
  }
  // The first read on the restored candidate must publish the invalidation
  // before returning an actionable version. The second process reads it back.
  const [fresh] = (await queue.read(session)).items;
  assert.equal(fresh.id, original.id);
  assert.notEqual(fresh.version, original.version);
  assert.equal(fresh.status, 'open');
  assert.deepEqual((await store.get(changed)).improvementReviewAudit.events.map(e => e.action), ['review', 'approve', 'invalidated']);
  await assert.rejects(queue.decide(session, 'approve', original),
    {code:'IMPROVEMENT_VERSION_OR_DECISION_CONFLICT', status:409});
  const other = await store.get(control);
  const [retained] = (await queue.read(sessionFor(other))).items;
  assert.notEqual(retained.id, fresh.id);
  assert.equal(retained.status, 'approved');
  assert.deepEqual(select(retained), select(other.improvementReviewAudit.events[1]));
  if (phase === 'review-again') {
    await assert.rejects(queue.decide(session, 'approve', select(fresh)),
      {code:'IMPROVEMENT_VERSION_OR_DECISION_CONFLICT', status:409});
    await queue.decide(session, 'review', select(fresh));
    const result = await queue.decide(session, 'approve', select(fresh));
    assert.equal(result.items[0].status, 'approved');
    assert.equal(result.automaticSending, false);
  }
}

async function coldStart(directory, phase) {
  const child = fork(fileURLToPath(import.meta.url), ['--worker'], {
    cwd:directory, env:{NODE_ENV:'test'}, execArgv:[], timeout:30000, stdio:['ignore','inherit','inherit','ipc']
  });
  const finished = once(child, 'exit');
  child.send(phase);
  const [code, signal] = await finished;
  assert.equal(code, 0, phase + ' worker failed' + (signal ? ' (' + signal + ')' : ''));
}

async function rehearse() {
  const {inspectImprovementAudit} = await import('../lib/improvement-transactions.mjs');
  const actualTree = execFileSync('git', ['rev-parse', '--verify', predecessor + '^{tree}'], {cwd:repo, encoding:'utf8'}).trim();
  assert.equal(actualTree, predecessorTree, 'The historical code must be available and match the pinned tree');
  const directory = await mkdtemp(path.join(tmpdir(), 'runvara-rollback-recovery-'));
  const snapshot = async () => JSON.parse(await readFile(path.join(directory, 'synthetic-state.json'), 'utf8'));
  const summary = state => inspectImprovementAudit(state.workspace.id, state);
  try {
    const previous = path.join(directory, 'predecessor');
    await mkdir(previous);
    const archive = path.join(directory, 'predecessor.tar');
    execFileSync('git', ['archive', '--format=tar', '--output=' + archive, predecessor, 'saas/server/lib'], {cwd:repo});
    execFileSync('tar', ['-xf', archive, '-C', previous]);
    await coldStart(directory, 'seed');
    const initial = await snapshot();
    assert.equal(initial[changed].workRecords[0].id, initial[control].workRecords[0].id);
    for (const state of Object.values(initial)) {
      assert.deepEqual(summary(state).counts, {review:1, approve:1, dismiss:0, invalidated:0});
    }

    await coldStart(directory, 'old-write');
    const rolledBack = await snapshot();
    assert.deepEqual(rolledBack[changed].workRecords, initial[changed].workRecords);
    assert.deepEqual(rolledBack[control], initial[control]);
    assert.equal(summary(rolledBack[changed]).journalDigest, summary(initial[changed]).journalDigest);
    assert.equal(Object.hasOwn(rolledBack[changed], 'improvementFindings'), false);

    await coldStart(directory, 'recover');
    const recovered = await snapshot();
    const events = recovered[changed].improvementReviewAudit.events;
    assert.deepEqual(events.slice(0, 2), initial[changed].improvementReviewAudit.events);
    assert.deepEqual(select(events[2]), select(events[1]));
    assert.equal(events[2].actorUserId, 'system');
    assert.equal(events[2].sessionVersion, 0);
    assert.equal(Object.hasOwn(events[2], 'approvedBrief'), false);
    assert.deepEqual(summary(recovered[changed]).counts, {review:1, approve:1, dismiss:0, invalidated:1});

    await coldStart(directory, 'review-again');
    const final = await snapshot();
    assert.deepEqual(final[changed].improvementReviewAudit.events.slice(0, 3), events);
    assert.deepEqual(summary(final[changed]).counts, {review:2, approve:2, dismiss:0, invalidated:1});
    assert.deepEqual(final[changed].workRecords, initial[changed].workRecords);
    assert.deepEqual(final[control], initial[control]);
    console.log('PASS: predecessor 1517e7f closed-queue writes preserved both audits. After restoration the first read invalidated exactly one approval. A fresh process rejected the old version and accepted a fresh review and approval. The untouched workspace retained its approval and both work histories matched their baselines.');
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}

if (process.argv[2] === '--worker') {
  assert.ok(process.send, 'Worker must be forked by the rehearsal');
  const [phase] = await once(process, 'message');
  process.disconnect();
  await runPhase(phase);
} else {
  assert.equal(process.argv.length, 2, 'Rehearsal takes no snapshot or runtime arguments');
  await rehearse();
}
