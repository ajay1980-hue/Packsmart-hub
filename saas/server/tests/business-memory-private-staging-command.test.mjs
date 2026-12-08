import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash, generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import {copyFile, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {fileURLToPath} from 'node:url';
import {projectBusinessMemory} from '../lib/business-memory.mjs';
import {createSyntheticMemoryCarrierReceipt} from '../lib/business-memory-carrier-source.mjs';
import {createSessionToken} from '../lib/security.mjs';
import {carrierReceiptFixture, reviewedReconciliationFixture} from './business-memory-fixtures.mjs';

const sourceRepo = fileURLToPath(new URL('../../../', import.meta.url));
const useCurrentCheckout = process.env.RUNVARA_COMMAND_TEST_CURRENT_CHECKOUT === '1';
const linux = {skip: process.platform !== 'linux' && 'Private staging requires Linux procfs'};
let repo, cli;

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: {PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'}
  }).trim();
}

before(async () => {
  repo = useCurrentCheckout ? sourceRepo : await mkdtemp(path.join(tmpdir(), 'runvara-cli-checkout-'));
  cli = path.join(repo, 'saas/server/scripts/inspect-private-memory-staging.mjs');
  if (useCurrentCheckout) return;
  const sourceLib = path.join(sourceRepo, 'saas/server/lib');
  const targetLib = path.join(repo, 'saas/server/lib');
  const scripts = path.dirname(cli);
  await mkdir(targetLib, {recursive: true});
  await mkdir(scripts);
  const entries = await readdir(sourceLib, {withFileTypes: true});
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.mjs')) {
      await copyFile(path.join(sourceLib, entry.name), path.join(targetLib, entry.name));
    }
  }
  for (const name of ['inspect-private-memory-staging.mjs', 'business-memory-candidate-commit.mjs']) {
    await copyFile(path.join(sourceRepo, 'saas/server/scripts', name), path.join(scripts, name));
  }
  git('init', '--quiet');
  git('add', '--', 'saas/server');
  git('-c', 'user.name=Staging CLI Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false',
    'commit', '--quiet', '-m', 'Synthetic staging CLI fixture');
});

after(async () => {
  if (repo && !useCurrentCheckout) await rm(repo, {recursive: true, force: true});
});

function invoke(args, input, fds = []) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: repo, env: {PATH: process.env.PATH, NODE_ENV: 'test'}, encoding: 'utf8',
    input, stdio: ['pipe', 'pipe', 'pipe', ...fds], timeout: 15000, maxBuffer: 32768
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test('command help is available without an enrolled host or any credentials', () => {
  const result = invoke(['--help'], '');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /inspect-private-memory-staging/);
});

async function fixture(t, {configure = value => value, carrierBooking} = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'runvara-cli-fixture-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const directory = path.join(root, 'snapshot');
  await mkdir(directory, {mode: 0o700});
  const workspaceId = 'synthetic-cli-workspace', serviceId = 'synthetic-cli-service';
  const releaseCommit = git('rev-parse', '--verify', 'HEAD^{commit}');
  const now = Date.now();
  const owner = {id: 'synthetic-cli-owner', role: 'owner', active: true, sessionVersion: 1, passwordChangeRequired: false};
  const approvedSources = {};
  const manifest = configure({schema: 'business-memory-staging-operator/v1', directory, workspaceId, serviceId,
    releaseCommit, approvedSources});
  // Keep the operator inputs internally consistent even in the wrong-release
  // case, so only comparison against the running checkout can catch it.
  const context = {workspaceId, serviceId, releaseCommit: manifest.releaseCommit, environment: 'protected_staging'};
  const secret = randomBytes(32).toString('hex');
  const token = createSessionToken({workspaceId, userId: owner.id, role: 'owner', email: 'owner@example.test'}, secret);
  const state = {workspace: {id: workspaceId}, users: [owner]};
  let selection = {proposalId: 'absent', version: 'c'.repeat(64), sourceObservedAt: now, snapshotDigest: 'd'.repeat(64)};
  let provider = 'synthetic-provider', account = 'synthetic-account', collection = '3'.repeat(64);
  let signedDigest = selection.snapshotDigest;
  const journal = path.join(root, 'rehearsal.json');
  if (carrierBooking) {
    const observedAt = now - 1000;
    const session = {workspaceId, userId: owner.id, sessionVersion: owner.sessionVersion};
    const reviewed = await reviewedReconciliationFixture({journal, session, observedAt, correctedAt: now});
    const proposal = reviewed.proposals.find(item => item.domain === 'carrier');
    assert.equal(proposal.status, 'reviewed');
    state.businessMemory = reviewed.businessMemory;
    ({provider, account, collection} = proposal);
    selection = {proposalId: proposal.id, version: proposal.version, sourceObservedAt: now, snapshotDigest: reviewed.digests.carrier};
    signedDigest = selection.snapshotDigest;
    if (carrierBooking === 'old') {
      const oldBooking = carrierReceiptFixture(workspaceId, observedAt, {old: true, capturedAt: now});
      signedDigest = createSyntheticMemoryCarrierReceipt(oldBooking).reference;
      assert.notEqual(signedDigest, selection.snapshotDigest);
    }
  }
  const packets = [];
  for (const role of ['binding', 'readback']) {
    const {publicKey, privateKey} = generateKeyPairSync('ed25519');
    const identity = {authorityId: role + '-authority', sourceIdentity: role + '-source', verifierRef: role + '-verifier'};
    approvedSources[role] = {...identity, publicKey: publicKey.export({format: 'der', type: 'spki'}).toString('base64')};
    const metadata = {...context, schema: 'business-memory-synthetic-staging-' + role + '/v1',
      provider, account, providerObjectId: 'synthetic-object',
      verifierRef: identity.verifierRef, observedAt: now, expiresAt: now + 120000,
      evidenceDigest: (role === 'binding' ? '1' : '2').repeat(64),
      ...(role === 'binding' ? {accessMode: 'read_only'} :
        {sourceObservedAt: now, collection, snapshotDigest: signedDigest})};
    const payload = Buffer.from(JSON.stringify({schema: 'business-memory-staging-attestation/v1', role, ...identity, metadata}));
    packets.push(Buffer.concat([sign(null, payload, privateKey), payload]));
  }
  const files = ['operator', 'fixture-session-key', 'binding', 'readback'].map(name => path.join(root, name));
  const bytes = [JSON.stringify(manifest), secret, ...packets];
  await Promise.all(files.map((file, i) => writeFile(file, bytes[i], {mode: 0o400})));
  const snapshot = path.join(directory, 'snapshot.json');
  await writeFile(snapshot, JSON.stringify({schema: 'business-memory-private-staging-snapshot/v1', ...context, state}), {mode: 0o400});
  const protectedFiles = [...files, snapshot];
  if (carrierBooking) protectedFiles.push(journal);
  async function digests() {
    return Promise.all(protectedFiles.map(async file => createHash('sha256').update(await readFile(file)).digest('hex')));
  }
  const before = await digests();
  async function inspect(request = {token, selection}) {
    const handles = [];
    let result;
    try {
      for (const file of files) handles.push(await open(file, 'r'));
      result = invoke([], JSON.stringify(request), handles.map(handle => handle.fd));
    } finally {
      await Promise.all(handles.map(handle => handle.close()));
    }
    assert.deepEqual(await digests(), before, 'inspection must leave every operator input, snapshot and source journal unchanged');
    for (const detail of [secret, token, root, 'synthetic-private-diagnostic']) {
      assert.equal((result.stdout + result.stderr).includes(detail), false, 'the command exposed private input');
    }
    if (carrierBooking) {
      const retained = JSON.parse(await readFile(snapshot, 'utf8')).state;
      const view = projectBusinessMemory(retained, Date.now());
      assert.equal(view.reconciliation.items.find(item => item.id === selection.proposalId).status, 'reviewed');
      assert.deepEqual(view.completed, [], 'inspecting carrier evidence cannot complete dispatch');
    }
    return result;
  }
  return {
    token, selection, releaseCommit, inspect,
    async denied(request, expected) {
      const result = await inspect(request);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, '');
      assert.deepEqual(JSON.parse(result.stderr), {error: expected});
    }
  };
}

test('operator command verifies the reviewed carrier proposal without completing dispatch', linux, async t => {
  const host = await fixture(t, {carrierBooking: 'current'});
  const result = await host.inspect();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.status, 'prepared');
  assert.equal(receipt.inspection.status, 'verified');
  assert.equal(receipt.inspection.domain, 'carrier');
  assert.equal(receipt.inspection.releaseCommit, host.releaseCommit);
  assert.equal(receipt.productionReady, false);
  assert.equal(receipt.externalWrites, false);
  assert.doesNotMatch(result.stdout, /parcel2go|synthetic-carrier|current-tracking|SAMPLE-PARCEL|synthetic-object|binding-authority|readback-source|readback-verifier|commitPermit/);
  for (const detail of [host.selection.proposalId, host.selection.version, host.selection.snapshotDigest]) {
    assert.equal(result.stdout.includes(detail), false);
  }
});

test('operator command rejects a signed carrier observation for the old booking', linux, async t => {
  const host = await fixture(t, {carrierBooking: 'old'});
  await host.denied({token: host.token, selection: host.selection}, 'MEMORY_STAGING_ADAPTER_INVALID');
});

test('signed owner reaches the missing reviewed proposal and unsigned input is denied', linux, async t => {
  const host = await fixture(t);
  await host.denied({token: host.token, selection: host.selection}, 'MEMORY_RECONCILIATION_CONFLICT');
  await host.denied({token: 'synthetic-private-diagnostic', selection: host.selection}, 'MEMORY_SCOPE_DENIED');
});

test('stdin may select a reviewed proposal but cannot override host configuration', linux, async t => {
  const host = await fixture(t);
  await host.denied({token: host.token, selection: host.selection, directory: 'synthetic-private-diagnostic'},
    'MEMORY_OPERATOR_REQUEST_INVALID');
});

test('malformed proposal selections are rejected before opening private inputs', linux, () => {
  const selection = {proposalId: 'synthetic-proposal', version: 'c'.repeat(64),
    sourceObservedAt: 1700000000000, snapshotDigest: 'd'.repeat(64)};
  function check(input, expected) {
    const result = invoke([], JSON.stringify({token: 'synthetic-owner-token', selection: input}));
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.deepEqual(JSON.parse(result.stderr), {error: expected});
  }
  for (const change of [{proposalId: 'contains spaces'}, {version: 'short'},
    {sourceObservedAt: '1700000000000'}, {snapshotDigest: null}]) {
    check({...selection, ...change}, 'MEMORY_OPERATOR_REQUEST_INVALID');
  }
  check(selection, 'MEMORY_PRIVATE_STAGING_INPUT_UNAVAILABLE');
});

test('a release pin mismatch prevents inspection', linux, async t => {
  const host = await fixture(t, {configure: config => ({...config, releaseCommit:
    (config.releaseCommit[0] === '0' ? '1' : '0') + config.releaseCommit.slice(1)})});
  await host.denied({token: host.token, selection: host.selection}, 'MEMORY_OPERATOR_RELEASE_MISMATCH');
});

test('an invalid operator manifest is rejected without echoing its fields', linux, async t => {
  const host = await fixture(t, {configure: config => ({...config, unexpected: 'synthetic-private-diagnostic'})});
  await host.denied({token: host.token, selection: host.selection}, 'MEMORY_OPERATOR_MANIFEST_INVALID');
});

if (!useCurrentCheckout) {
  test('a dirty local checkout cannot use its HEAD commit as proof of the running release', linux, async t => {
    const host = await fixture(t);
    const marker = path.join(repo, 'synthetic-untracked-file');
    await writeFile(marker, 'synthetic change', {flag: 'wx'});
    try {
      await host.denied({token: host.token, selection: host.selection}, 'MEMORY_OPERATOR_RELEASE_MISMATCH');
    } finally {
      await rm(marker);
    }
  });
}
