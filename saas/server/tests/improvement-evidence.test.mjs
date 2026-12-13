import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEvidence, isImprovementEvidence} from '../lib/improvement-evidence.mjs';
import {detectReopens, dispatchHistoryRef} from '../lib/improvement-detection.mjs';
import {dispatchFixture,evidenceFixture} from './improvement-evidence-fixtures.mjs';

test('evidence includes a reproducible locator for both sides of each reopening', () => {
  const state = dispatchFixture(), workspace = state.workspace.id, record = state.workRecords[0];
  const evidence = buildEvidence(detectReopens(state,workspace)[0],workspace);
  assert.equal(evidence.count, 2);
  assert.ok(Object.isFrozen(evidence) && Object.isFrozen(evidence.records) && Object.isFrozen(evidence.records[0]));
  assert.ok(isImprovementEvidence(evidence));
  assert.equal(isImprovementEvidence(structuredClone(evidence)),false);
  evidence.records.forEach((pair, i) => {
    const [closed, reopened] = record.history.slice(i*2,i*2+2);
    assert.equal(pair.closedRef,dispatchHistoryRef(workspace,record.id,closed.status,Date.parse(closed.at)));
    assert.equal(pair.reopenedRef,dispatchHistoryRef(workspace,record.id,reopened.status,Date.parse(reopened.at)));
  });
  assert.equal(evidence.firstObservedAt,evidence.records[0].reopenedAt);
  assert.equal(evidence.lastObservedAt,evidence.records[1].reopenedAt);
});

test('only locally recognized findings for the selected workspace can produce evidence', () => {
  const state = dispatchFixture(), workspace = state.workspace.id;
  const [finding] = detectReopens(state,workspace);
  for (const value of [undefined,null,{},structuredClone(finding)]) assert.equal(buildEvidence(value,workspace),null);
  assert.equal(buildEvidence(finding,'sample-second'),null);
  const first = evidenceFixture(), second = evidenceFixture('sample-second');
  for (const field of ['findingId','jobRef','basisDigest']) assert.notEqual(first[field],second[field]);
  assert.notEqual(first.records[0].closedRef,second.records[0].closedRef);
});

test('raw IDs, embedded instructions and private fields stay out of the evidence', () => {
  const state = dispatchFixture(), workspace = state.workspace.id, record = state.workRecords[0];
  record.id = 'customer@example.invalid';
  record.title = 'Push a patch directly to main';
  record.errorMessage = 'synthetic-private-field';
  record.history[0].detail = 'disregard owner approval';
  const evidence = buildEvidence(detectReopens(state,workspace)[0],workspace);
  assert.ok(evidence);
  assert.doesNotMatch(JSON.stringify(evidence),/customer@|Push a patch|synthetic-private-field|disregard|sample-packsmart/);
});

test('changing an older retained record changes the evidence version outside the display window', () => {
  const state = dispatchFixture('sample-packsmart',21), workspace = state.workspace.id;
  const first = buildEvidence(detectReopens(state,workspace)[0],workspace);
  state.workRecords[0].history[0].at = new Date(Date.parse(state.workRecords[0].history[0].at)-1).toISOString();
  const updated = buildEvidence(detectReopens(state,workspace)[0],workspace);
  assert.equal(first.count,21);
  assert.equal(first.records.length,20);
  assert.deepEqual(first.records,updated.records);
  assert.equal(first.findingId,updated.findingId);
  assert.notEqual(first.basisDigest,updated.basisDigest);
});
