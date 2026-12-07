import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBrief } from '../lib/improvement-brief.mjs';
import { evidenceFixture } from './improvement-evidence-fixtures.mjs';

test('Codex brief accepts evidence only from the workspace evidence projection', () => {
  for (const value of [null, {}, 'arbitrary source text', {
    findingId: 'invented', count: 2,
    get records() { throw new Error('Raw evidence getter ran'); }
  }]) {
    assert.throws(() => buildBrief(value), { code: 'IMPROVEMENT_EVIDENCE_REQUIRED' });
  }
});

test('brief is ready to copy, names the matching records, and identifies uncertainty', () => {
  const evidence = evidenceFixture();
  const text = buildBrief(evidence);
  for (const heading of ['Confirmed observations', 'Suspected cause', 'Expected behaviour', 'Safe reproduction', 'Acceptance tests', 'Patch and rollback']) {
    assert.ok(text.includes(`## ${heading}`));
  }
  assert.match(text, /Cause unknown/);
  assert.match(text, /reopened 2 times/);
  assert.match(text, /COMPLETED, PLANNED, COMPLETED, IN PROGRESS/);
  assert.match(text, /Merging and deploying each require separate owner approval/);
  for (const record of evidence.records) {
    assert.ok(text.includes(record.closedRef));
    assert.ok(text.includes(record.reopenedRef));
    assert.ok(text.includes(new Date(record.reopenedAt).toISOString()));
  }
  assert.equal(buildBrief(evidenceFixture()), text);
  assert.notEqual(buildBrief(evidenceFixture('sample-packsmart', 3)), text);
  assert.throws(() => buildBrief(structuredClone(evidence)), { code: 'IMPROVEMENT_EVIDENCE_REQUIRED' });
});

test('large histories identify the displayed evidence window and version of the full basis', () => {
  const evidence = evidenceFixture('sample-packsmart', 22);
  const text = buildBrief(evidence);
  assert.match(text, /20 of 22 pairs shown/);
  assert.equal(text.split('\n').filter(line => line.startsWith('- Closed at')).length, 20);
  assert.ok(text.includes(evidence.basisDigest));
});
