import assert from 'node:assert/strict';
import test, {mock} from 'node:test';
import {recordWork} from '../lib/events.mjs';
import {detectReopens, dispatchHistoryRef, isDetectedReopen} from '../lib/improvement-detection.mjs';

const workspaceId = 'sample-packsmart';
const initial = Date.UTC(2026, 11, 7);
function seed(steps = ['COMPLETED', 'IN PROGRESS', 'COMPLETED', 'PLANNED']) {
  const state = {workspace: {id: workspaceId}, workRecords: []};
  mock.timers.enable({apis:['Date'], now:initial});
  try {
    for (const status of steps) {
      recordWork(state, {id: 'same-job', source: 'dispatch', status, evidence: [{type: 'sample'}]});
      mock.timers.tick(1000);
    }
  } finally { mock.timers.reset(); }
  return state;
}
test('two completed-to-open cycles for a single retained job create one traceable finding', () => {
  const state = seed(), before = structuredClone(state);
  const [finding] = detectReopens(state, workspaceId);
  assert.ok(isDetectedReopen(finding));
  assert.ok(!isDetectedReopen(structuredClone(finding)));
  assert.equal(finding.occurrences.length, 2);
  assert.equal(finding.occurrences[0].closedId, dispatchHistoryRef(workspaceId, 'same-job', 'COMPLETED', initial));
  assert.deepEqual(state, before);
});
test('failed attempts, retries, repeated opens and a single reopening stay quiet', () => {
  for (const steps of [
    ['FAILED','IN PROGRESS','FAILED','IN PROGRESS'],
    ['COMPLETED','IN PROGRESS','IN PROGRESS'],
    ['COMPLETED','FAILED','PLANNED','COMPLETED','BLOCKED','IN PROGRESS']
  ]) assert.deepEqual(detectReopens(seed(steps), workspaceId), []);
});
test('duplicate event deliveries and copies of the same retained record do not increase frequency', () => {
  const state = seed(), row = state.workRecords[0];
  row.history.push({...row.history[0]});
  state.workRecords.push(structuredClone(row));
  const findings = detectReopens(state, workspaceId);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].occurrences.length, 2);
});
test('uncertain ordering, conflicting copies, current status mismatch and missing history suppress the finding', () => {
  for (const mutate of [
    r => {r.history[1].at = r.history[0].at;},
    r => {r.history.reverse();},
    r => {r.history[0].at = '';},
    r => {r.history[0].workspaceId = 'another';},
    r => {r.status = 'COMPLETED';},
    r => {r.history = [];},
    (r,s) => {s.workRecords.push({...r,status:'FAILED'});}
  ]) {
    const state = seed(); mutate(state.workRecords[0],state);
    assert.deepEqual(detectReopens(state, workspaceId), []);
  }
});
test('tenant and dispatch source selection uses structured fields only', () => {
  const state = seed();
  assert.deepEqual(detectReopens(state, 'another'), []);
  state.workRecords[0].source = 'commander';
  state.workRecords[0].title = 'dispatch: job reopened again';
  assert.deepEqual(detectReopens(state, workspaceId), []);
});

test('reassigned work IDs need two fresh dispatch reopenings, including after restart', t => {
  const state = seed();
  t.mock.timers.enable({apis:['Date'], now:initial + 4000});
  function append(source, status) {
    recordWork(state, {id: 'same-job', source, status, evidence: ['sample']});
    t.mock.timers.tick(1000);
  }
  append('stock', 'COMPLETED');
  append('dispatch', 'PLANNED');
  append('dispatch', 'COMPLETED');
  append('dispatch', 'IN PROGRESS');
  assert.deepEqual(detectReopens(JSON.parse(JSON.stringify(state)), workspaceId), []);
  append('dispatch', 'COMPLETED');
  append('dispatch', 'PLANNED');
  assert.equal(detectReopens(state, workspaceId)[0].occurrences.length, 2);
  assert.equal(state.workRecords[0].history.length, 10);
});

test('an omitted source preserves dispatch history and reopen cycles', t => {
  const state = seed();
  t.mock.timers.enable({apis:['Date'], now:initial + 5000});
  const row = recordWork(state, {id: 'same-job', status: 'IN PROGRESS'});
  assert.equal(row.source, 'dispatch');
  assert.equal(row.history.at(-1).source, 'dispatch');
  assert.equal(row.history.at(-1).sourceChanged, undefined);
  assert.equal(detectReopens(state, workspaceId)[0].occurrences.length, 2);
});

test('first known source is recorded without marking reassignment', () => {
  const state = {};
  recordWork(state, {id: 'job'});
  const row = recordWork(state, {id: 'job', source: 'dispatch'});
  assert.equal(Object.hasOwn(row.history[0], 'source'), false);
  assert.equal(row.history[1].source, 'dispatch');
  assert.equal(row.history[1].sourceChanged, undefined);
});

test('legacy dispatch history without source or markers retains both cycles', () => {
  const state = seed();
  state.workRecords[0].history = state.workRecords[0].history.map(({status, at}) => ({status, at}));
  assert.equal(detectReopens(state, workspaceId)[0].occurrences.length, 2);
});

test('invalid evidence before a source change disqualifies later cycles', () => {
  for (const invalid of [{workspaceId: 'another'}, {status: 'UNKNOWN'}, {at: '2026-12-06'}]) {
    const state = seed();
    const history = state.workRecords[0].history;
    history[0].sourceChanged = true;
    history.unshift({source: 'stock', status: 'PLANNED', at: new Date(initial - 1000).toISOString(), ...invalid});
    assert.deepEqual(detectReopens(state, workspaceId), []);
  }
});

test('writer isolates colliding workspace IDs and rejects a foreign update', () => {
  const state = {workspace: {id: workspaceId}, workRecords: []};
  const foreign = {workspaceId: 'foreign', id: 'job', source: 'stock', history: []};
  state.workRecords.push(foreign);
  const row = recordWork(state, {id: 'job', source: 'dispatch'});
  assert.deepEqual(state.workRecords, [row, foreign]);
  assert.equal(row.history.length, 1);
  assert.equal(row.history[0].sourceChanged, undefined);
  assert.throws(() => recordWork(state, {id: 'job', workspaceId: 'foreign'}), /workspace mismatch/);
});

test('corrupt history and contradictory deliveries across a boundary fail closed', () => {
  for (const entry of [null, {status:'FAILED', at:new Date(initial).toISOString()},
    {status:'BLOCKED', at:new Date(initial + 500).toISOString()}]) {
    const state = seed(), history = state.workRecords[0].history;
    history[0].sourceChanged = true;
    history.unshift(entry);
    assert.deepEqual(detectReopens(state, workspaceId), []);
  }
  const state = seed();
  state.workRecords[0].history[0].source = 'stock';
  assert.deepEqual(detectReopens(state, workspaceId), []);
});

test('writer timestamps in the same millisecond cannot establish ordered transitions', t => {
  t.mock.timers.enable({apis:['Date'], now:initial});
  const state = {workspace:{id:workspaceId}};
  for (const status of ['COMPLETED','PLANNED','COMPLETED','PLANNED']) {
    recordWork(state, {id:'same-job', source:'dispatch', status, evidence:['sample']});
  }
  assert.deepEqual(detectReopens(state, workspaceId), []);
});
