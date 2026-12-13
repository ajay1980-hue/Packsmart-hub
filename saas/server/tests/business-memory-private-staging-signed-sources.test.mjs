import assert from 'node:assert/strict';
import {createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import test from 'node:test';
import {createSignedStagingReaders} from '../lib/business-memory-private-staging-signed-sources.mjs';
import {createProtectedStagingReconciliationAdapter} from '../lib/business-memory-reconciliation-staging-adapter.mjs';

const roles = ['binding', 'readback'];
const now = Date.UTC(2026, 11, 8, 12);
const workspaceId = 'synthetic-workspace';
const context = {environment: 'protected_staging', serviceId: 'synthetic-service', releaseCommit: 'a'.repeat(40)};
const scope = {
  workspaceId, provider: 'shopify', account: 'synthetic-account', domain: 'payment',
  proposalId: 'synthetic-proposal', proposalVersion: 'b'.repeat(64), collection: 'c'.repeat(64),
  sourceObservedAt: now - 1000, snapshotDigest: 'd'.repeat(64)
};
const request = {context, scope};

function signedBytes(payload, privateKey) {
  return {payload, signature: sign(null, payload, privateKey)};
}

function fixture() {
  const approvedSources = {}, signedSources = {}, privateKeys = {}, packets = {}, envelopes = {};
  const calls = [];
  for (const role of roles) {
    const {publicKey, privateKey} = generateKeyPairSync('ed25519');
    privateKeys[role] = privateKey;
    approvedSources[role] = {authorityId: role + '-authority', sourceIdentity: role + '-source', verifierRef: role + '-verifier'};
    const metadata = {
      schema: 'business-memory-synthetic-staging-' + role + '/v1', ...context, workspaceId,
      provider: scope.provider, account: scope.account, providerObjectId: 'synthetic-object',
      observedAt: now - 100, expiresAt: now + 1000, verifierRef: approvedSources[role].verifierRef,
      evidenceDigest: (role === 'binding' ? 'e' : 'f').repeat(64),
      ...(role === 'binding' ? {accessMode: 'read_only'} : {
        collection: scope.collection, sourceObservedAt: scope.sourceObservedAt, snapshotDigest: scope.snapshotDigest
      })
    };
    envelopes[role] = {schema: 'business-memory-staging-attestation/v1', role, ...approvedSources[role], metadata};
    packets[role] = signedBytes(Buffer.from(JSON.stringify(envelopes[role])), privateKey);
    signedSources[role] = {publicKey, async load(options) { calls.push({role, options}); return packets[role]; }};
  }
  const options = {workspaceId, serviceId: context.serviceId, releaseCommit: context.releaseCommit, approvedSources, signedSources, clock: () => now};
  return {options, privateKeys, packets, envelopes, calls};
}

async function refuses(reader, signal = new AbortController().signal) {
  await assert.rejects(() => reader.read(request, {signal}));
  // Availability is a predicate at the entry boundary. Either a false result
  // or a sanitized failure keeps the source out of service.
  let available;
  try { available = await reader.checkAvailable({signal}); } catch { available = false; }
  assert.strictEqual(available, false);
}

test('each reader fetches and verifies again after its availability check', async () => {
  const {options, envelopes, packets, calls} = fixture();
  const readers = createSignedStagingReaders(options);
  const signal = new AbortController().signal;
  for (const role of roles) {
    const reader = readers[role + 'Reader'];
    assert.equal(reader.accessMode, 'read_only');
    assert.equal(await reader.checkAvailable({signal}), true);
    assert.deepEqual(await reader.read(request, {signal}), envelopes[role].metadata);
    assert.deepEqual(calls.splice(0), [{role, options: {signal}}, {role, options: {signal}}]);
    packets[role].signature = Buffer.alloc(64);
    await refuses(reader, signal);
    assert.deepEqual(calls.splice(0), [{role, options: {signal}}, {role, options: {signal}}]);
  }
});

test('signers must be distinct Ed25519 public keys even when different objects hold one key', () => {
  const {options, privateKeys, calls} = fixture();
  const pem = options.signedSources.binding.publicKey.export({type: 'spki', format: 'pem'});
  for (const unusable of [createPublicKey(pem), privateKeys.readback, generateKeyPairSync('ed448').publicKey, pem]) {
    const signedSources = {...options.signedSources, readback: {...options.signedSources.readback, publicKey: unusable}};
    assert.throws(() => createSignedStagingReaders({...options, signedSources}));
  }
  assert.equal(calls.length, 0);
});

test('a valid signature must match the role, enrolled identity and exact payload bytes', async () => {
  const {options, privateKeys, envelopes, packets} = fixture();
  const {bindingReader} = createSignedStagingReaders(options);
  const original = packets.binding;
  const envelope = envelopes.binding;
  const encode = object => Buffer.from(JSON.stringify(object));
  for (const invalid of [
    packets.readback, signedBytes(encode(envelope), privateKeys.readback),
    {payload: Buffer.concat([original.payload, Buffer.from(' ')]), signature: original.signature},
    ...[{...envelope, role: 'readback'}, {...envelope, authorityId: 'other-authority'},
      {...envelope, sourceIdentity: 'other-source'}, {...envelope, verifierRef: 'other-verifier'},
      {...envelope, extra: true}].map(value => signedBytes(encode(value), privateKeys.binding))
  ]) {
    packets.binding = invalid;
    await refuses(bindingReader);
  }
});

test('validly signed records from the wrong workspace, release or time window are rejected by both readers', async () => {
  const {options, privateKeys, envelopes, packets} = fixture();
  const readers = createSignedStagingReaders(options);
  for (const role of roles) {
    for (const changes of [{workspaceId: 'different'}, {releaseCommit: 'b'.repeat(40)}, {serviceId: 'another-service'},
      {expiresAt: now}, {observedAt: now + 1}, {schema: 'other'}, {unexpectedField: true}]) {
      const envelope = envelopes[role];
      const modified = {...envelope, metadata: {...envelope.metadata, ...changes}};
      packets[role] = signedBytes(Buffer.from(JSON.stringify(modified)), privateKeys[role]);
      await refuses(readers[role + 'Reader']);
    }
  }
});

test('malformed packets and oversized signed payloads cannot reach the caller', async () => {
  const {options, packets, privateKeys} = fixture();
  const {bindingReader} = createSignedStagingReaders(options);
  const original = packets.binding;
  const oversized = Buffer.concat([original.payload, Buffer.alloc(16 * 1024, 0x20)]);
  for (const bad of [null, {payload: original.payload}, {...original, extra: true},
    {...original, signature: Buffer.alloc(63)}, {...original, payload: original.payload.toString('utf8')},
    signedBytes(oversized, privateKeys.binding), signedBytes(Buffer.from([0xff]), privateKeys.binding)]) {
    packets.binding = bad;
    await refuses(bindingReader);
  }
});

test('two authentic records must still agree with the reviewed proposal and with each other', async () => {
  const {options, envelopes, privateKeys, packets} = fixture();
  const {bindingReader, readbackReader} = createSignedStagingReaders(options);
  const {checkAvailable: bindingAvailable, ...bindingCapability} = bindingReader;
  const {checkAvailable: readbackAvailable, ...readbackCapability} = readbackReader;
  const adapter = createProtectedStagingReconciliationAdapter({
    bindingReader: bindingCapability, readbackReader: readbackCapability, clock: options.clock
  });
  for (const mismatch of [{account: 'other-account'}, {providerObjectId: 'other-object'}, {snapshotDigest: '9'.repeat(64)}]) {
    const readback = {...envelopes.readback, metadata: {...envelopes.readback.metadata, ...mismatch}};
    packets.readback = signedBytes(Buffer.from(JSON.stringify(readback)), privateKeys.readback);
    assert.equal(await bindingAvailable(), true);
    assert.equal(await readbackAvailable(), true);
    await assert.rejects(adapter.read(request), {code: 'MEMORY_STAGING_ADAPTER_INVALID'});
  }
});

test('cancellation suppresses results and source errors stay private', async () => {
  const {options, calls, packets} = fixture();
  const {bindingReader} = createSignedStagingReaders(options);
  await refuses(bindingReader, AbortSignal.abort());
  assert.equal(calls.length, 0);

  const diagnostic = 'synthetic private source diagnostic';
  options.signedSources.binding.load = async () => { throw new Error(diagnostic); };
  const failing = createSignedStagingReaders(options).bindingReader;
  await assert.rejects(() => failing.read(request, {signal: new AbortController().signal}),
    error => !error.message.includes(diagnostic) && error.cause === undefined);
  const controller = new AbortController();
  options.signedSources.binding.load = async () => { controller.abort(); return packets.binding; };
  const aborted = createSignedStagingReaders(options).bindingReader;
  await assert.rejects(() => aborted.read(request, {signal: controller.signal}));
});
