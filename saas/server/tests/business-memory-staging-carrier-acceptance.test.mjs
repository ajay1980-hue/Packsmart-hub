import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {issueSyntheticMemoryReconciliationReceipt} from '../lib/business-memory-reconciliation-source.mjs';
import {createProtectedStagingReconciliationAdapter} from '../lib/business-memory-reconciliation-staging-adapter.mjs';
import {createMemoryStagingReadService} from '../lib/business-memory-staging-service.mjs';
import {carrierReceiptFixture, memoryFixtures} from './business-memory-fixtures.mjs';
import {createStagingFileReaders} from './business-memory-staging-file-readers.mjs';

const observedAt = Date.UTC(2026, 11, 8, 12);
const workspaceId = 'sample-packsmart';
const hash = evidence => createHash('sha256').update(JSON.stringify(evidence)).digest('hex');

function carrierInput(snapshot) {
  return {
    receipt: createSyntheticMemoryCarrierReceipt(snapshot),
    subject: 'dispatch-one',
    provider: snapshot.provider,
    account: snapshot.account,
    trackingRef: snapshot.booking.trackingRef
  };
}

test('file-backed staging qualification only releases dispatch after the matching carrier scan is captured', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'memory-staging-carrier-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const env = {NODE_ENV: 'test', SAAS_STATE_FILE: path.join(dir, 'state.json')};
  const options = {env, schedulerEnabled: false, agentOpsEnabled: false};
  const store = createStore(env);
  const memory = createLocalBusinessMemory({...options, store});
  const state = seedWorkspaceState({}, {workspaceId, email: 'dispatch@example.test', passwordHash: 'synthetic-only'});
  const session = {workspaceId, userId: state.users[0].id, sessionVersion: 1};
  await store.save(workspaceId, state);
  const {promise, label, labelNew} = memoryFixtures(workspaceId, observedAt);
  for (const row of [promise, label, labelNew]) await memory.append(session, row, observedAt);

  const cancelled = carrierReceiptFixture(workspaceId, observedAt);
  cancelled.booking.status = 'cancelled';
  await memory.captureSyntheticSourceEvidence(session, {carrier: carrierInput(cancelled)}, observedAt);
  const candidate = (await memory.read(session, observedAt)).reconciliation.candidates.find(item => item.domain === 'carrier');
  assert.ok(candidate);
  await memory.proposeReconciliation(session, {sourceId: candidate.sourceId, version: candidate.version}, observedAt);
  const [proposal] = (await memory.read(session, observedAt)).reconciliation.items;
  const review = {proposalId: proposal.id, version: proposal.version};
  await memory.reviewReconciliation(session, review, observedAt);

  const capturedAt = observedAt + 10;
  const corrected = carrierReceiptFixture(workspaceId, observedAt, {capturedAt});
  corrected.events[0].observedAt = capturedAt - 2;
  const carrier = carrierInput(corrected);
  const context = Object.freeze({serviceId: 'local-carrier-fixture', environment: 'protected_staging', releaseCommit: 'e'.repeat(40)});
  const common = {...context, workspaceId, provider: corrected.provider, account: corrected.account,
    providerObjectId: 'synthetic-carrier-object'};
  const selection = {...review, sourceObservedAt: capturedAt, snapshotDigest: carrier.receipt.reference};
  const binding = {...common, schema: 'business-memory-synthetic-staging-binding/v1', accessMode: 'read_only',
    observedAt: capturedAt, expiresAt: capturedAt + 60000, verifierRef: 'config-verifier', evidenceDigest: hash(common)};
  const readback = {...common, schema: 'business-memory-synthetic-staging-readback/v1', collection: proposal.collection,
    sourceObservedAt: capturedAt, snapshotDigest: selection.snapshotDigest, observedAt: capturedAt + 1,
    expiresAt: capturedAt + 60000, verifierRef: 'source-verifier', evidenceDigest: hash(corrected)};
  const paths = {bindingPath: path.join(dir, 'binding.json'), readbackPath: path.join(dir, 'readback.json')};
  await writeFile(paths.bindingPath, JSON.stringify(binding), {mode: 0o600});
  await writeFile(paths.readbackPath, JSON.stringify(readback), {mode: 0o600});
  const now = capturedAt + 2;
  const clock = () => now;
  const adapter = createProtectedStagingReconciliationAdapter({...createStagingFileReaders(paths), clock});
  const service = createMemoryStagingReadService({context, adapter, store, clock});
  const before = await readFile(env.SAAS_STATE_FILE);
  const prepared = await service.read(session, selection);
  assert.equal(prepared.productionReady, false);

  const receipt = issueSyntheticMemoryReconciliationReceipt({
    schema: 'business-memory-synthetic-reconciliation/v1', workspaceId, domain: 'carrier',
    provider: corrected.provider, account: corrected.account, collection: proposal.collection,
    proposalId: proposal.id, proposalVersion: proposal.version, sourceObservedAt: capturedAt,
    snapshotDigest: selection.snapshotDigest, covered: proposal.resolutionCoverage
  });
  const resolution = {...review, resolution: receipt, qualification: prepared.qualification, commitPermit: prepared.commitPermit};
  const oldScan = carrierInput(carrierReceiptFixture(workspaceId, observedAt, {old: true, capturedAt}));
  await assert.rejects(memory.recordSyntheticReconciliation(session, {...resolution, source: {carrier: oldScan}}, now),
    {code: 'MEMORY_SOURCE_INVALID'});
  assert.deepEqual(await readFile(env.SAAS_STATE_FILE), before);
  assert.equal(await memory.recordSyntheticReconciliation(session, {...resolution, source: {carrier}}, now), true);

  const reopened = createLocalBusinessMemory({...options, store: createStore(env)});
  const pending = await reopened.read(session, now);
  assert.equal(pending.reconciliation.items[0].status, 'resolving');
  assert.equal(pending.reconciliation.items[0].resolutionReleaseCommit, context.releaseCommit);
  assert.deepEqual(pending.completed, []);
  await reopened.captureSyntheticSourceEvidence(session, {carrier}, now);
  const completed = await reopened.read(session, now);
  assert.equal(completed.reconciliation.items[0].status, 'resolved');
  assert.deepEqual(completed.completed.map(item => item.subject), ['dispatch-one']);
  assert.equal(await reopened.captureSyntheticSourceEvidence(session, {carrier}, now), false);
});
