import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {openPrivateStagingStore} from '../lib/business-memory-private-staging-store.mjs';

const linux = process.platform === 'linux' ? test : test.skip;
const scope = {workspaceId: 'sample-workspace', serviceId: 'sample-service', releaseCommit: '1'.repeat(40)};
const exact = {exactSnapshot: true};
const denied = {code: 'MEMORY_PRIVATE_STAGING_STORAGE_UNAVAILABLE', message: 'MEMORY_PRIVATE_STAGING_STORAGE_UNAVAILABLE'};
const envelope = {
  schema: 'business-memory-private-staging-snapshot/v1',
  environment: 'protected_staging',
  ...scope,
  state: {workspace: {id: scope.workspaceId}, users: [{id: 'sample-owner', sessionVersion: 1}]}
};

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'memory-private-store-'));
  t.after(() => fs.rm(root, {force: true, recursive: true}));
  const directory = path.join(root, 'store');
  const snapshot = path.join(directory, 'snapshot.json');
  await fs.mkdir(directory, {mode: 0o700});
  await fs.writeFile(snapshot, JSON.stringify(envelope), {mode: 0o600});
  return {root, directory, snapshot, options: {directory, ...scope}};
}

linux('the private store exposes one scoped read and rereads atomically replaced snapshots', async t => {
  const {root, snapshot, options} = await fixture(t);
  await fs.chmod(snapshot, 0o400);
  const before = await fs.stat(snapshot);
  const store = await openPrivateStagingStore(options);
  assert.deepEqual(Object.keys(store), ['get']);
  assert.ok(Object.isFrozen(store));
  const current = await store.get(scope.workspaceId, exact);
  assert.deepEqual(current, envelope.state);
  current.users[0].sessionVersion = 4;
  assert.equal((await store.get(scope.workspaceId, exact)).users[0].sessionVersion, 1);
  assert.equal((await fs.stat(snapshot)).mtimeMs, before.mtimeMs);
  const replacement = path.join(root, 'next-snapshot');
  await fs.writeFile(replacement, JSON.stringify({...envelope, state: current}), {mode: 0o600});
  await fs.rename(replacement, snapshot);
  assert.equal((await store.get(scope.workspaceId, exact)).users[0].sessionVersion, 4);
  await fs.rm(snapshot);
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
  await assert.rejects(fs.stat(snapshot), {code: 'ENOENT'});
});

linux('requests cannot choose another tenant, read mode or snapshot path', async t => {
  const {options} = await fixture(t);
  const store = await openPrivateStagingStore(options);
  for (const request of [undefined, {exactSnapshot: false}, {...exact, file: 'another.json'}]) {
    await assert.rejects(store.get(scope.workspaceId, request), denied);
  }
  await assert.rejects(store.get('another-tenant', exact), denied);
});

linux('missing, shared, non-canonical and redirected snapshot directories cannot start', async t => {
  const {root, directory, snapshot, options} = await fixture(t);
  const link = path.join(root, 'alias');
  await fs.symlink(directory, link);
  const ancestorLink = path.join(root, 'via');
  await fs.symlink(root, ancestorLink);
  for (const unsupported of [root, snapshot, directory + '/.', link, path.join(ancestorLink, 'store'), path.join(root, 'missing')]) {
    await assert.rejects(openPrivateStagingStore({...options, directory: unsupported}), denied);
  }
  await fs.chmod(directory, 0o750);
  await assert.rejects(openPrivateStagingStore(options), denied);
  await fs.chmod(directory, 0o700);
  await fs.writeFile(path.join(directory, 'other.json'), 'unrelated', {mode: 0o600});
  await assert.rejects(openPrivateStagingStore(options), denied);
});

linux('a running reader requires the enrolled directory even when a replacement has the same contents', async t => {
  const {root, directory, snapshot, options} = await fixture(t);
  const store = await openPrivateStagingStore(options);
  await fs.rename(directory, path.join(root, 'old'));
  await fs.mkdir(directory, {mode: 0o700});
  await fs.writeFile(snapshot, JSON.stringify(envelope), {mode: 0o600});
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
});

linux('a readable snapshot that becomes linked, shared or invalid cannot be reused', async t => {
  const {root, snapshot, options} = await fixture(t);
  const store = await openPrivateStagingStore(options);
  const alias = path.join(root, 'outside');
  await fs.link(snapshot, alias);
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
  await fs.rm(snapshot);
  await fs.symlink(alias, snapshot);
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
  await fs.rm(snapshot);
  await fs.rename(alias, snapshot);
  await fs.chmod(snapshot, 0o640);
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
  await fs.chmod(snapshot, 0o600);
  await fs.writeFile(snapshot, '{');
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
  await fs.writeFile(snapshot, JSON.stringify(envelope) + ' '.repeat(8 * 1024 * 1024));
  await assert.rejects(store.get(scope.workspaceId, exact), denied);
});

linux('only an exact staging envelope, scoped to the release, service and workspace, is accepted', async t => {
  const {options, snapshot} = await fixture(t);
  for (const update of [
    {schema: 'future'}, {environment: 'production'}, {workspaceId: 'other'}, {serviceId: 'other'},
    {releaseCommit: 'f'.repeat(40)}, {extra: true}, {state: {workspace: {id: 'other'}, users: []}},
    {state: {workspace: {id: scope.workspaceId}, users: 'invalid'}},
    {state: {...envelope.state, users: [{id: 'sample-owner', tenant_id: 'other'}]}},
    {state: {...envelope.state, workRecords: [{history: [{workspaceId: 'other'}]}]}}
  ]) {
    await fs.writeFile(snapshot, JSON.stringify({...envelope, ...update}));
    await assert.rejects(openPrivateStagingStore(options), denied);
  }
  await fs.writeFile(snapshot, JSON.stringify(envelope));
  for (const config of [undefined, {...options, releaseCommit: 'main'}, {...options, workspaceId: 'invalid id'}, {...options, extra: true}]) {
    await assert.rejects(openPrivateStagingStore(config), denied);
  }
});
