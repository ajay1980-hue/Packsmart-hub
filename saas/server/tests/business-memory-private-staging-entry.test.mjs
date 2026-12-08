import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {startPrivateMemoryStaging, startAuthenticatedPrivateMemoryStaging} from '../lib/business-memory-private-staging-entry.mjs';
import {createSessionToken} from '../lib/security.mjs';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {issueSyntheticPaymentReceiptBatch, inspectSyntheticPaymentReceipts} from '../lib/business-memory-payment-source.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {carrierReceiptFixture, memoryFixtures, paymentReceiptFixtures} from './business-memory-fixtures.mjs';
import {createStagingFileReaders} from './business-memory-staging-file-readers.mjs';

const observedAt = Date.UTC(2026, 11, 8, 12);
const correctedAt = observedAt + 1000;
const workspaceId = 'synthetic-private-workspace';
const context = {environment: 'protected_staging', serviceId: 'staging-fixture', releaseCommit: 'e'.repeat(40)};
const session = {workspaceId, userId: 'synthetic-owner', sessionVersion: 1};
const approvedSources = {
  binding: {authorityId: 'synthetic-binding-authority', sourceIdentity: 'synthetic-binding-file', verifierRef: 'config-verifier'},
  readback: {authorityId: 'synthetic-readback-authority', sourceIdentity: 'synthetic-readback-file', verifierRef: 'source-verifier'}
};

const sourceHeader = role => JSON.stringify({
  schema: 'business-memory-synthetic-staging-' + role + '/v1',
  verifierRef: approvedSources[role].verifierRef
});

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'runvara-private-entry-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  return directory;
}

async function fixture(t) {
  const directory = await temporaryDirectory(t);
  const evidenceDirectory = await temporaryDirectory(t);
  const paths = {
    bindingPath: path.join(evidenceDirectory, 'binding.json'),
    readbackPath: path.join(evidenceDirectory, 'readback.json')
  };
  for (const role of ['binding', 'readback']) await writeFile(paths[role + 'Path'], sourceHeader(role), {mode: 0o600});
  const readers = createStagingFileReaders({...paths, checkAvailability: true});
  const calls = [];
  const probes = [];
  function track(reader, role) {
    return {
      ...reader,
      checkAvailable(options) {
        probes.push(role);
        assert.deepEqual(Object.keys(options), ['signal']);
        assert.ok(options.signal instanceof AbortSignal);
        return reader.checkAvailable(options);
      },
      read(...args) {
        calls.push(role);
        return reader.read(...args);
      }
    };
  }
  const options = {
    directory, workspaceId, serviceId: context.serviceId, releaseCommit: context.releaseCommit, approvedSources,
    bindingReader: track(readers.bindingReader, 'binding'), readbackReader: track(readers.readbackReader, 'readback'),
    clock: () => correctedAt + 1
  };
  const snapshotFile = path.join(directory, 'snapshot.json');
  async function publishSnapshot(state) {
    const envelope = {schema: 'business-memory-private-staging-snapshot/v1', ...context, workspaceId, state};
    await writeFile(snapshotFile, JSON.stringify(envelope), {mode: 0o600});
  }
  const owner = {id: session.userId, sessionVersion: session.sessionVersion, role: 'owner', active: true, passwordChangeRequired: false};
  await publishSnapshot({workspace: {id: workspaceId}, users: [owner]});
  return {options, calls, probes, paths, snapshotFile, owner, publishSnapshot};
}

test('private staging refuses incomplete or mismatched provisioning before calling either reader', async t => {
  const {options, calls, probes, snapshotFile} = await fixture(t);
  const before = await readFile(snapshotFile);
  const invalidConfig = {code: 'MEMORY_PRIVATE_STAGING_CONFIG_INVALID'};
  const invalidAdapter = {code: 'MEMORY_STAGING_ADAPTER_INVALID'};
  const invalidStorage = {code: 'MEMORY_PRIVATE_STAGING_STORAGE_UNAVAILABLE'};
  for (const field of ['directory', 'bindingReader', 'readbackReader', 'approvedSources']) {
    const missing = {...options};
    delete missing[field];
    await assert.rejects(() => startPrivateMemoryStaging(missing), invalidConfig, 'missing ' + field);
  }
  for (const role of ['binding', 'readback']) {
    const remaining = {...approvedSources};
    delete remaining[role];
    await assert.rejects(() => startPrivateMemoryStaging({...options, approvedSources: remaining}), invalidConfig);
    for (const field of ['authorityId', 'sourceIdentity', 'verifierRef']) {
      const unapproved = {...approvedSources, [role]: {...approvedSources[role], [field]: 'not-enrolled'}};
      await assert.rejects(() => startPrivateMemoryStaging({...options, approvedSources: unapproved}), invalidConfig, role + ' ' + field);
    }
    const name = role + 'Reader';
    const {checkAvailable, ...noProbe} = options[name];
    await assert.rejects(() => startPrivateMemoryStaging({...options, [name]: noProbe}), invalidConfig);
    const other = role === 'binding' ? 'readbackReader' : 'bindingReader';
    await assert.rejects(() => startPrivateMemoryStaging({...options, [name]: options[other]}), invalidConfig);
    await assert.rejects(() => startPrivateMemoryStaging({...options, [name]: {...options[name], accessMode: 'read_write'}}), invalidAdapter);
  }
  const sameSource = {...options, readbackReader: options.bindingReader,
    approvedSources: {...approvedSources, readback: approvedSources.binding}};
  await assert.rejects(() => startPrivateMemoryStaging(sameSource), invalidConfig);
  for (const invalid of [{...options, directory: path.join(options.directory, 'absent')},
    {...options, workspaceId: 'other-workspace'}, {...options, serviceId: 'other-service'}, {...options, releaseCommit: '1'.repeat(40)}]) {
    await assert.rejects(() => startPrivateMemoryStaging(invalid), invalidStorage);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(probes, []);
  assert.deepEqual(await readFile(snapshotFile), before);
  assert.deepEqual(await readdir(options.directory), ['snapshot.json']);
});

test('authenticated entry checks its signer before startup and retained owner version before reading evidence',
  {skip: process.platform !== 'linux' && 'Private staging snapshots require Linux procfs'}, async t => {
    const {options, owner, probes, calls, publishSnapshot} = await fixture(t);
    const startup = {...options, clock: Date.now};
    const invalidConfig = {code: 'MEMORY_PRIVATE_STAGING_CONFIG_INVALID'};
    await assert.rejects(startAuthenticatedPrivateMemoryStaging(startup), invalidConfig);
    await assert.rejects(startAuthenticatedPrivateMemoryStaging({...startup, stagingSessionSecret: ''}), invalidConfig);
    assert.deepEqual(probes, []);

    const stagingSessionSecret = randomBytes(32).toString('hex');
    const entry = await startAuthenticatedPrivateMemoryStaging({...startup, stagingSessionSecret});
    const token = createSessionToken({...session, email: 'owner@example.test', role: 'owner'}, stagingSessionSecret);
    const selection = {proposalId: 'absent', version: 'a'.repeat(64), sourceObservedAt: Date.now(), snapshotDigest: 'b'.repeat(64)};
    await assert.rejects(entry.read(session, selection), {code: 'MEMORY_SCOPE_DENIED'});
    await assert.rejects(entry.read(token, selection), {code: 'MEMORY_RECONCILIATION_CONFLICT'});
    await publishSnapshot({workspace: {id: workspaceId}, users: [{...owner, sessionVersion: owner.sessionVersion + 1}]});
    await assert.rejects(entry.read(token, selection), {code: 'MEMORY_OWNER_REQUIRED'});
    assert.deepEqual(calls, []);
  });

test('signed evidence startup requires two independently verified sources with no fallback',
  {skip: process.platform !== 'linux' && 'Private staging snapshots require Linux procfs'}, async t => {
    const {options, snapshotFile, probes} = await fixture(t);
    const before = await readFile(snapshotFile);
    const {bindingReader, readbackReader, ...base} = options;
    const loads = [];
    let damageReadback = false;
    const common = {...context, workspaceId, provider: 'synthetic-provider', account: 'synthetic-account',
      providerObjectId: 'synthetic-object', observedAt: correctedAt, expiresAt: correctedAt + 60000};
    function source(role, fields) {
      const {privateKey, publicKey} = generateKeyPairSync('ed25519');
      const identity = approvedSources[role];
      const metadata = {...common, ...fields, schema: 'business-memory-synthetic-staging-' + role + '/v1',
        verifierRef: identity.verifierRef};
      const payload = Buffer.from(JSON.stringify({schema: 'business-memory-staging-attestation/v1', role, ...identity, metadata}));
      const signature = sign(null, payload, privateKey);
      return {publicKey, async load({signal}) {
        assert.ok(signal instanceof AbortSignal);
        loads.push(role);
        return {payload, signature: role === 'readback' && damageReadback ? Buffer.alloc(64) : signature};
      }};
    }
    const signedSources = {
      binding: source('binding', {accessMode: 'read_only', evidenceDigest: 'a'.repeat(64)}),
      readback: source('readback', {collection: 'b'.repeat(64), sourceObservedAt: correctedAt,
        snapshotDigest: 'c'.repeat(64), evidenceDigest: 'd'.repeat(64)})
    };
    const startup = {...base, stagingSessionSecret: randomBytes(32).toString('hex'), signedSources};
    for (const invalid of [{...startup, bindingReader}, {...startup, readbackReader},
      {...startup, signedSources: {binding: signedSources.binding}}, {...startup, stagingSessionSecret: ''}]) {
      await assert.rejects(startAuthenticatedPrivateMemoryStaging(invalid));
    }
    assert.deepEqual(loads, []);
    damageReadback = true;
    await assert.rejects(startAuthenticatedPrivateMemoryStaging(startup), {code: 'MEMORY_PRIVATE_STAGING_SOURCE_UNAVAILABLE'});
    assert.deepEqual(loads, ['binding', 'readback']);
    loads.length = 0;
    damageReadback = false;
    const entry = await startAuthenticatedPrivateMemoryStaging(startup);
    assert.deepEqual(Object.keys(entry), ['read']);
    assert.deepEqual(loads, ['binding', 'readback']);
    assert.deepEqual(probes, []);
    assert.deepEqual(await readFile(snapshotFile), before);
  });

test('startup checks availability of both enrolled files without invoking a proposal read',
  {skip: process.platform !== 'linux' && 'Private staging snapshots require Linux procfs'}, async t => {
    const {options, calls, probes, paths, snapshotFile} = await fixture(t);
    const before = await readFile(snapshotFile);
    const unavailable = {code: 'MEMORY_PRIVATE_STAGING_SOURCE_UNAVAILABLE', message: 'MEMORY_PRIVATE_STAGING_SOURCE_UNAVAILABLE'};
    for (const role of ['binding', 'readback']) {
      const file = paths[role + 'Path'];
      await rm(file);
      probes.length = 0;
      await assert.rejects(() => startPrivateMemoryStaging(options), unavailable);
      assert.ok(probes.includes(role));
      await assert.rejects(() => readFile(file), {code: 'ENOENT'});
      const other = role === 'binding' ? 'readback' : 'binding';
      await writeFile(file, sourceHeader(other), {mode: 0o600});
      await assert.rejects(() => startPrivateMemoryStaging(options), unavailable);
      await writeFile(file, sourceHeader(role), {mode: 0o600});
      const name = role + 'Reader';
      for (const probe of [async () => false, async () => {throw new Error('private fixture credential');}]) {
        const reader = {...options[name], checkAvailable: probe};
        await assert.rejects(() => startPrivateMemoryStaging({...options, [name]: reader}), error => {
          assert.equal(error.code, unavailable.code);
          assert.equal(error.message, unavailable.message);
          assert.equal(error.cause, undefined);
          return true;
        });
      }
    }
    probes.length = 0;
    await startPrivateMemoryStaging(options);
    assert.deepEqual(probes.sort(), ['binding', 'readback']);
    assert.deepEqual(calls, []);
    assert.deepEqual(await readFile(snapshotFile), before);
    for (const role of ['binding', 'readback']) assert.equal(await readFile(paths[role + 'Path'], 'utf8'), sourceHeader(role));
  });

test('private staging rejects a source that reports available only after its startup deadline',
  {skip: process.platform !== 'linux' && 'Private staging snapshots require Linux procfs'}, async t => {
    const {options, calls, snapshotFile} = await fixture(t);
    const before = await readFile(snapshotFile);
    t.mock.timers.enable({apis: ['setTimeout']});
    for (const name of ['bindingReader', 'readbackReader']) {
      const started = Promise.withResolvers();
      let probeSignal;
      const reader = {...options[name], checkAvailable({signal}) {
        probeSignal = signal;
        started.resolve();
        return new Promise(resolve => signal.addEventListener('abort', () => resolve(true), {once: true}));
      }};
      const refused = assert.rejects(startPrivateMemoryStaging({...options, [name]: reader}),
        {code: 'MEMORY_PRIVATE_STAGING_SOURCE_UNAVAILABLE'});
      await started.promise;
      t.mock.timers.tick(10001);
      assert.equal(probeSignal.aborted, true);
      await refused;
    }
    assert.deepEqual(await readFile(snapshotFile), before);
    assert.deepEqual(calls, []);
  });

async function reviewedProposals(t) {
  const directory = await temporaryDirectory(t);
  const env = {NODE_ENV: 'test', SAAS_STATE_FILE: path.join(directory, 'rehearsal.json')};
  const store = createStore(env);
  const memory = createLocalBusinessMemory({store, env, schedulerEnabled: false, agentOpsEnabled: false});
  const state = seedWorkspaceState({}, {workspaceId, userId: session.userId, email: 'owner@example.test', passwordHash: 'fixture'});
  await store.save(workspaceId, state);
  const {promise, label, labelNew} = memoryFixtures(workspaceId, observedAt);
  for (const entry of [promise, label, labelNew]) await memory.append(session, entry, observedAt);
  const {paid, refund, batch} = paymentReceiptFixtures(workspaceId, observedAt);
  const cancelled = carrierReceiptFixture(workspaceId, observedAt);
  cancelled.booking.status = 'cancelled';
  await memory.captureSyntheticSourceEvidence(session, {
    payment: issueSyntheticPaymentReceiptBatch(batch([paid, refund])),
    carrier: {receipt: createSyntheticMemoryCarrierReceipt(cancelled), subject: 'dispatch-one',
      provider: cancelled.provider, account: cancelled.account, trackingRef: cancelled.booking.trackingRef}
  }, observedAt);
  for (const domain of ['payment', 'carrier']) {
    const candidate = (await memory.read(session, observedAt)).reconciliation.candidates.find(item => item.domain === domain);
    await memory.proposeReconciliation(session, {sourceId: candidate.sourceId, version: candidate.version}, observedAt);
    const proposal = (await memory.read(session, observedAt)).reconciliation.items.find(item => item.domain === domain);
    await memory.reviewReconciliation(session, {proposalId: proposal.id, version: proposal.version}, observedAt);
  }
  const correctedPayment = issueSyntheticPaymentReceiptBatch(batch([paid], correctedAt));
  const correctedCarrier = createSyntheticMemoryCarrierReceipt(carrierReceiptFixture(workspaceId, observedAt, {capturedAt: correctedAt}));
  const digests = {payment: inspectSyntheticPaymentReceipts(workspaceId, correctedPayment, correctedAt).snapshotDigest,
    carrier: correctedCarrier.reference};
  const {businessMemory} = await store.get(workspaceId);
  const proposals = (await memory.read(session, observedAt)).reconciliation.items;
  assert.equal(proposals.length, 2);
  return {businessMemory, proposals, digests};
}

test('private staging prepares both reviewed domains for the retained owner and returns only read-only inspection',
  {skip: process.platform !== 'linux' && 'Private staging snapshots require Linux procfs'}, async t => {
  const {options, calls, paths, snapshotFile, owner, publishSnapshot} = await fixture(t);
  const {businessMemory, proposals, digests} = await reviewedProposals(t);
  const state = {workspace: {id: workspaceId}, users: [owner], businessMemory};
  await publishSnapshot(state);
  const before = await readFile(snapshotFile);
  const entry = await startPrivateMemoryStaging(options);
  assert.equal(Object.isFrozen(entry), true);
  assert.deepEqual(Reflect.ownKeys(entry), ['read']);
  assert.deepEqual(calls, []);

  for (const proposal of proposals) {
    const selection = {proposalId: proposal.id, version: proposal.version, sourceObservedAt: correctedAt, snapshotDigest: digests[proposal.domain]};
    const common = {...context, workspaceId, provider: proposal.provider, account: proposal.account,
      providerObjectId: 'fixture-provider-object', observedAt: correctedAt, expiresAt: correctedAt + 60000};
    const binding = {...common, schema: 'business-memory-synthetic-staging-binding/v1', accessMode: 'read_only',
      verifierRef: approvedSources.binding.verifierRef, evidenceDigest: 'a'.repeat(64)};
    const readback = {...common, schema: 'business-memory-synthetic-staging-readback/v1', collection: proposal.collection,
      sourceObservedAt: correctedAt, snapshotDigest: selection.snapshotDigest,
      verifierRef: approvedSources.readback.verifierRef, evidenceDigest: 'b'.repeat(64)};
    await writeFile(paths.bindingPath, JSON.stringify(binding), {mode: 0o600});
    await writeFile(paths.readbackPath, JSON.stringify(readback), {mode: 0o600});

    calls.length = 0;
    await assert.rejects(() => entry.read({...session, workspaceId: 'other-workspace'}, selection), {code: 'MEMORY_SCOPE_DENIED'});
    for (const denied of [{...session, userId: 'other-owner'}, {...session, sessionVersion: 2}]) {
      await assert.rejects(() => entry.read(denied, selection), {code: 'MEMORY_OWNER_REQUIRED'});
    }
    await assert.rejects(() => entry.read(session, {...selection, version: '0'.repeat(64)}), {code: 'MEMORY_RECONCILIATION_CONFLICT'});
    assert.deepEqual(calls, []);
    const prepared = await entry.read(session, selection);
    assert.deepEqual(calls, ['binding', 'readback']);
    assert.equal(prepared.status, 'prepared');
    assert.equal(prepared.inspection.status, 'verified');
    assert.equal(prepared.inspection.releaseCommit, context.releaseCommit);
    assert.equal(prepared.productionReady, false);
    assert.equal(prepared.externalWrites, false);
    assert.deepEqual(Reflect.ownKeys(prepared).sort(), ['externalWrites', 'inspection', 'productionReady', 'status']);
    assert.equal(prepared.inspection.qualification, 'synthetic_protected_staging');
    assert.equal(prepared.inspection.liveBinding, 'staging_metadata_only');
    assert.doesNotMatch(JSON.stringify(prepared), /fixture-provider-object|config-verifier|source-verifier|synthetic-(binding|readback)-file/);
    assert.deepEqual(await readFile(snapshotFile), before);
  }
  const revoked = {...state, users: [{...owner, active: false}]};
  await publishSnapshot(revoked);
  calls.length = 0;
  const [proposal] = proposals;
  const selection = {proposalId: proposal.id, version: proposal.version, sourceObservedAt: correctedAt, snapshotDigest: digests[proposal.domain]};
  await assert.rejects(() => entry.read(session, selection), {code: 'MEMORY_OWNER_REQUIRED'});
  assert.deepEqual(calls, []);
});
