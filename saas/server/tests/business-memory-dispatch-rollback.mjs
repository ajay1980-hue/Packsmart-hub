// Cold-process rollback drill for corrected bookings. Every path, reader and
// owner in the rehearsal belongs to a fresh disposable two-workspace file.
import assert from 'node:assert/strict';
import {execFileSync, fork} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {carrierReceiptFixture, memoryFixtures} from './business-memory-fixtures.mjs';
import {dispatchFixture} from './improvement-evidence-fixtures.mjs';

const checkout = fileURLToPath(new URL('../../../', import.meta.url));
const oldCommit = '5abb1d68fdb66baafb13083ff94ae68eb47641e7';
const oldTree = 'f0a01d7352073e51390eb1b79f5de84b0f79baf9';
const now = Date.UTC(2026, 11, 7, 18);
const corrected = 'sample-packsmart';
const control = 'sample-second';
const owners = [corrected, control];
const sessionFor = row => ({
  workspaceId:row.workspace.id, userId:row.users[0].id, sessionVersion:row.users[0].sessionVersion
});

async function seed(store, memory, seedWorkspaceState) {
  const {createSyntheticMemoryCarrierReceipt} = await import('../lib/business-memory-carrier-source.mjs');
  const {createImprovementQueue} = await import('../lib/improvement-queue.mjs');
  const queue = createImprovementQueue({store});
  for (const workspaceId of owners) {
    const row = seedWorkspaceState({}, {workspaceId, email:workspaceId+'@example.test', passwordHash:'synthetic'});
    row.workRecords = dispatchFixture(workspaceId).workRecords;
    await store.save(workspaceId, row);
    const session = sessionFor(row);
    const {promise, label} = memoryFixtures(workspaceId, now);
    await memory.append(session, promise, now);
    await memory.append(session, label, now);
    const scan = carrierReceiptFixture(workspaceId, now, {old:true});
    await memory.captureSyntheticSourceEvidence(session, {carrier:{
      subject:promise.subject, provider:scan.provider, account:scan.account, trackingRef:scan.booking.trackingRef,
      receipt:createSyntheticMemoryCarrierReceipt(scan)
    }}, now);
    assert.equal((await memory.read(session, now)).completed.length, 1);
    if (workspaceId === corrected) {
      const bookedAt = label.value.bookedAt + 1000;
      assert.ok(bookedAt < scan.events[0].observedAt);
      await memory.append(session, {...label, id:'booking-correction', supersedes:label.id,
        sourceRef:'corrected-booking-time', observedAt:now+1, receivedAt:now+1, value:{...label.value, bookedAt}
      }, now+1);
    }
    const [item] = (await queue.read(session)).items;
    const decision = {id:item.id, version:item.version};
    await queue.decide(session, 'review', decision);
    await queue.decide(session, 'approve', decision);
    const saved = await store.get(workspaceId);
    assert.deepEqual(saved.improvementReviewAudit.events.map(event => event.action), ['review', 'approve']);
  }
}

async function assertQueueClosed(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  try {
    for (const suffix of ['', '/review', '/approve', '/dismiss']) {
      const response = await fetch(origin+'/api/improvements'+suffix, {
        method:suffix ? 'POST' : 'GET', headers:{origin}, redirect:'error'
      });
      assert.equal(response.status, 404);
      assert.equal((await response.json()).code, 'NOT_FOUND');
    }
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await server.packsmart.drain();
  }
}

async function runPhase(phase) {
  const older = phase === 'predecessor';
  const root = older ? path.resolve('predecessor') : checkout;
  const load = name => import(pathToFileURL(path.join(root, 'saas/server', name)));
  const {createStore, seedWorkspaceState} = await load('lib/store.mjs');
  const {createLocalBusinessMemory} = await load('lib/business-memory.mjs');
  const fixtureKey = randomBytes(32).toString('hex');
  const env = {NODE_ENV:'test', SAAS_STATE_FILE:path.resolve('state.json'), SHOPIFY_PUBLIC_SYNC_ENABLED:'false',
    CREDENTIALS_KEY:fixtureKey, SESSION_SECRET:fixtureKey};
  const store = createStore(env);
  assert.equal(store.provider, 'file');
  const options = {store, schedulerEnabled:false, agentOpsEnabled:false};
  const memory = createLocalBusinessMemory({...options, env});
  if (phase === 'seed') return seed(store, memory, seedWorkspaceState);
  assert.ok(['close', 'predecessor', 'recover'].includes(phase));
  const {createPacksmartServer} = await load('server.mjs');
  await assertQueueClosed(createPacksmartServer(env, {...options, improvementLoopRehearsal:false,
    fetchImpl:async () => { throw Error('External calls disabled'); }}));
  for (const workspaceId of owners) {
    const state = await store.get(workspaceId);
    const view = await memory.read(sessionFor(state), now+1);
    const dispatch = view.actions.find(action => action.subject === 'dispatch-one');
    if (workspaceId === corrected && !older) {
      assert.equal(view.completed.length, 0);
      assert.equal(dispatch?.code, 'check_handover');
      assert.ok(dispatch.sources.includes('corrected-booking-time'));
    } else {
      assert.equal(view.completed.length, 1);
      assert.equal(dispatch, undefined);
      assert.match(view.completed[0].source, /^synthetic-carrier:/);
    }
  }
}

async function coldStart(directory, phase) {
  const child = fork(fileURLToPath(import.meta.url), ['--worker'], {
    cwd:directory, env:{NODE_ENV:'test'}, execArgv:[], timeout:30000, stdio:['ignore','inherit','inherit','ipc']
  });
  const finished = once(child, 'exit');
  child.send(phase);
  const [code, signal] = await finished;
  assert.equal(code, 0, phase+' process failed'+(signal ? ' ('+signal+')' : ''));
}

async function rehearse() {
  const tree = execFileSync('git', ['rev-parse', '--verify', oldCommit+'^{tree}'], {cwd:checkout, encoding:'utf8'}).trim();
  assert.equal(tree, oldTree);
  const directory = await mkdtemp(path.join(tmpdir(), 'runvara-booking-rollback-'));
  try {
    const predecessor = path.join(directory, 'predecessor');
    const archive = path.join(directory, 'predecessor.tar');
    await mkdir(predecessor);
    execFileSync('git', ['archive', '--format=tar', '--output='+archive, oldCommit, 'saas/server/lib', 'saas/server/server.mjs'], {cwd:checkout});
    execFileSync('tar', ['-xf', archive, '-C', predecessor]);
    await coldStart(directory, 'seed');
    const snapshot = path.join(directory, 'state.json');
    const retained = await readFile(snapshot);
    for (const phase of ['close', 'predecessor', 'recover']) {
      await coldStart(directory, phase);
      assert.deepEqual(await readFile(snapshot), retained, phase+' changed the retained workspace file');
    }
    console.log('PASS: Queue closed before rollback. 5abb1d6 showed the corrected booking complete. Restoring the candidate reopened the handover check. The control booking stayed complete. Both workspace journals and approval audits remained byte-for-byte intact.');
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}

if (process.argv[2] === '--worker') {
  assert.ok(process.send);
  const [phase] = await once(process, 'message');
  process.disconnect();
  await runPhase(phase);
} else {
  assert.equal(process.argv.length, 2, 'This rehearsal takes no runtime or snapshot arguments');
  await rehearse();
}
