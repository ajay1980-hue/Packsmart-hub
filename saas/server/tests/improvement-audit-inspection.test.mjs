import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';
import {inspectImprovementAudit} from '../lib/improvement-transactions.mjs';
import {dispatchFixture} from './improvement-evidence-fixtures.mjs';

const workspaceId = 'sample-audit';
const secondId = 'sample-second';
const schema = 'runvara-improvement-review/v1';
const noEvents = {review:0, approve:0, dismiss:0, invalidated:0};
const cli = fileURLToPath(new URL('../scripts/inspect-improvement-audit.mjs', import.meta.url));

async function directoryFor(t) {
  const directory = await mkdtemp(join(tmpdir(), 'improvement-inspection-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  return directory;
}

async function committedAudit(t) {
  const directory = await directoryFor(t);
  const file = join(directory, 'private-snapshot.json');
  const store = createStore({NODE_ENV:'test', SAAS_STATE_FILE:file});
  const queue = createImprovementQueue({store});
  for (const id of [workspaceId, secondId]) {
    const state = seedWorkspaceState({}, {
      workspaceId:id, email:id + '@example.test', passwordHash:'private-test-hash'
    });
    state.workRecords = dispatchFixture(id).workRecords;
    await store.save(id, state);
    const session = {workspaceId:id, userId:state.users[0].id, sessionVersion:1};
    const [finding] = (await queue.read(session)).items;
    const selection = {id:finding.id, version:finding.version};
    if (id === secondId) {
      await queue.decide(session, 'dismiss', selection);
    } else {
      await queue.decide(session, 'review', selection);
      await queue.decide(session, 'approve', selection);
      const changed = await store.get(id);
      changed.workRecords = dispatchFixture(id, 3).workRecords;
      await store.save(id, changed);
    }
  }
  return {directory, file, snapshot:JSON.parse(await readFile(file,'utf8'))};
}

function runCli(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding:'utf8', env:{NODE_ENV:'test'}, timeout:8_000, maxBuffer:32*1024
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

const hashFile = async path => createHash('sha256').update(await readFile(path)).digest('hex');

test('an absent journal and a valid empty journal have distinct inspection results', () => {
  const state = {workspace:{id:workspaceId}};
  const absent = inspectImprovementAudit(workspaceId, state);
  assert.equal(absent.status,'absent');
  assert.equal(absent.eventCount,0);
  assert.deepEqual(absent.counts,noEvents);
  assert.equal(absent.journalDigest,null);
  assert.equal(Object.hasOwn(state,'improvementReviewAudit'),false);
  const empty = inspectImprovementAudit(workspaceId, {...state, improvementReviewAudit:{schema,events:[]}});
  assert.equal(empty.status,'valid');
  assert.equal(empty.eventCount,0);
  assert.deepEqual(empty.counts,noEvents);
  assert.match(empty.journalDigest,/^[a-f0-9]{64}$/);

  for (const journal of [null, {}, [], {schema:'unknown',events:[]}, {schema,events:null}])
    assert.throws(() => inspectImprovementAudit(workspaceId, {...state, improvementReviewAudit:journal}));
});

test('retained decisions are counted per workspace without changing their historical meaning', async t => {
  const {snapshot} = await committedAudit(t);
  const state = snapshot[workspaceId];
  const before = structuredClone(state);
  const report = inspectImprovementAudit(workspaceId,state);
  assert.equal(report.status,'valid');
  assert.deepEqual(report.counts,{...noEvents,review:1,approve:1,invalidated:1});
  assert.equal(report.eventCount,3);
  assert.match(report.journalDigest,/^[a-f0-9]{64}$/);
  assert.deepEqual(state,before);
  const reordered = structuredClone(state);
  reordered.improvementReviewAudit.events = reordered.improvementReviewAudit.events.map(event =>
    Object.fromEntries(Object.entries(event).reverse()));
  assert.equal(inspectImprovementAudit(workspaceId,reordered).journalDigest,report.journalDigest);
  assert.deepEqual(inspectImprovementAudit(workspaceId,{...state, workRecords:[], improvementFindings:null}),report);
  const second = inspectImprovementAudit(secondId,snapshot[secondId]);
  assert.deepEqual(second.counts,{...noEvents,dismiss:1});
  assert.equal(second.eventCount,1);
  assert.notEqual(second.journalDigest,report.journalDigest);

  const oldState = structuredClone(state);
  const [owner,,invalidation] = oldState.improvementReviewAudit.events;
  invalidation.actorUserId = owner.actorUserId;
  invalidation.sessionVersion = owner.sessionVersion;
  const legacy = inspectImprovementAudit(workspaceId,oldState);
  assert.deepEqual(legacy.counts,report.counts);
  assert.notEqual(legacy.journalDigest,report.journalDigest);
});

test('malformed invalidations, tampered approved briefs and foreign scope fail closed', async t => {
  const {snapshot} = await committedAudit(t);
  const state = snapshot[workspaceId];
  for (const alter of [
    events => {events[2].actorUserId = 'owner-with-session-zero';},
    events => {events[2].generation += 1;},
    events => {events[2].approvedBrief = events[1].approvedBrief;},
    events => {events[1].approvedBrief += 'tamper';},
    events => {events[0].workspaceId = secondId;},
    events => {events[0].tenantId = secondId;},
    events => {events.splice(0,1);}
  ]) {
    const changed = structuredClone(state);
    alter(changed.improvementReviewAudit.events);
    assert.throws(() => inspectImprovementAudit(workspaceId,changed));
  }
  for (const wrong of [snapshot[secondId], {...state,tenantId:secondId},
    {...state,improvementReviewAudit:{...state.improvementReviewAudit,tenantId:secondId}},
    {...state,workspace:{...state.workspace,workspaceId:secondId}}, {}, null])
    assert.throws(() => inspectImprovementAudit(workspaceId,wrong));
  assert.throws(() => inspectImprovementAudit('',state));
});

test('the standalone command prints only the requested summary and leaves the snapshot byte-identical', async t => {
  const {directory, file, snapshot} = await committedAudit(t);
  const before = await hashFile(file);
  const entries = await readdir(directory);
  for (const id of [workspaceId,secondId]) {
    const {status,stdout,stderr} = runCli(file,id);
    assert.equal(status,0,stderr);
    const result = JSON.parse(stdout);
    const expected = inspectImprovementAudit(id,snapshot[id]);
    assert.deepEqual(Object.keys(result).sort(), ['counts','eventCount','journalDigest','status']);
    assert.deepEqual(result,expected);
    const forbidden = [snapshot[workspaceId].users[0].id,snapshot[workspaceId].users[0].email,
      snapshot[workspaceId].improvementReviewAudit.events[1].approvedBrief.slice(0,30),
      snapshot[secondId].users[0].id, 'private-test-hash', file];
    for (const value of forbidden) assert.equal((stdout+stderr).includes(value),false);
  }
  assert.equal(await hashFile(file),before);
  assert.deepEqual(await readdir(directory),entries);
});

test('the command rejects missing input, foreign root binding and corrupt JSON without disclosing the input', async t => {
  const directory = await directoryFor(t);
  const file = join(directory,'private-invalid-snapshot.json');
  const privateText = 'PRIVATE-MALFORMED-DATA';
  for (const [content,args] of [
    [JSON.stringify({}),[file,workspaceId]],
    [JSON.stringify({[workspaceId]:{workspace:{id:secondId}}}),[file,workspaceId]],
    [JSON.stringify({[workspaceId]:{workspace:{id:workspaceId},improvementReviewAudit:{schema,events:[privateText]}}}),[file,workspaceId]],
    ['{"' + privateText + '":', [file,workspaceId]],
    [JSON.stringify({}),[file]]
  ]) {
    await writeFile(file,content);
    const {status,stdout,stderr} = runCli(...args);
    assert.notEqual(status,0);
    assert.equal((stdout+stderr).includes(privateText),false);
    assert.equal(await readFile(file,'utf8'),content);
  }
  const missing = join(directory,'missing.json');
  assert.notEqual(runCli(missing,workspaceId).status,0);
  assert.deepEqual(await readdir(directory),['private-invalid-snapshot.json']);
});
