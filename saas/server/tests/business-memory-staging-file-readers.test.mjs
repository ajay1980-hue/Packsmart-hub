import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStagingFileReaders} from './business-memory-staging-file-readers.mjs';

const binding = {schema: 'business-memory-synthetic-staging-binding/v1', workspaceId: 'sample-packsmart', releaseCommit: 'a'.repeat(40), verifierRef: 'config-verifier'};
const readback = {...binding, schema: 'business-memory-synthetic-staging-readback/v1', verifierRef: 'source-verifier', snapshotDigest: 'b'.repeat(64)};
const request = {context: {releaseCommit: '9'.repeat(40)}, scope: {workspaceId: 'sample-second', snapshotDigest: '0'.repeat(64)}};

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'memory-reader-test-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const bindingPath = path.join(dir, 'binding.json');
  const readbackPath = path.join(dir, 'readback.json');
  await fs.writeFile(bindingPath, JSON.stringify(binding), {mode: 0o600});
  await fs.writeFile(readbackPath, JSON.stringify(readback), {mode: 0o600});
  return {bindingPath, readbackPath};
}

test('binding and source readers return their own persisted observations, independently of the requested scope', async t => {
  const paths = await fixture(t);
  const {bindingReader, readbackReader} = createStagingFileReaders(paths);
  const options = {signal: new AbortController().signal};
  const observed = await bindingReader.read(request, options);
  assert.deepEqual(observed, binding);
  assert.deepEqual(await readbackReader.read(request, options), readback);

  observed.releaseCommit = request.context.releaseCommit;
  assert.deepEqual(await bindingReader.read(request, options), binding);
  const next = {...readback, snapshotDigest: 'c'.repeat(64)};
  await fs.writeFile(paths.readbackPath, JSON.stringify(next));
  assert.deepEqual(await readbackReader.read(request, options), next);
});

for (const alias of ['same path', 'symbolic link', 'hard link']) {
  test(`two roles cannot share one fixture through a ${alias}`, async t => {
    const paths = await fixture(t);
    if (alias === 'same path') {
      paths.readbackPath = paths.bindingPath;
    } else {
      await fs.unlink(paths.readbackPath);
      if (alias === 'symbolic link') await fs.symlink(paths.bindingPath, paths.readbackPath);
      else await fs.link(paths.bindingPath, paths.readbackPath);
    }
    await assert.rejects(async () => {
      const {bindingReader, readbackReader} = createStagingFileReaders(paths);
      const options = {signal: new AbortController().signal};
      await bindingReader.read(request, options);
      await readbackReader.read(request, options);
    });
  });
}

test('a previously readable source that becomes malformed or missing cannot return cached evidence', async t => {
  const paths = await fixture(t);
  const {readbackReader} = createStagingFileReaders(paths);
  const options = {signal: new AbortController().signal};
  assert.deepEqual(await readbackReader.read(request, options), readback);
  await fs.writeFile(paths.readbackPath, '{"unfinished":');
  await assert.rejects(readbackReader.read(request, options));
  await fs.unlink(paths.readbackPath);
  await assert.rejects(readbackReader.read(request, options));
});

test('already-cancelled reads of either metadata source cannot supply an observation', async t => {
  const readers = createStagingFileReaders(await fixture(t));
  const controller = new AbortController();
  controller.abort();
  for (const reader of [readers.bindingReader, readers.readbackReader]) {
    await assert.rejects(async () => reader.read(request, {signal: controller.signal}));
  }
});

test('an oversized but otherwise valid JSON source cannot supply metadata', async t => {
  const paths = await fixture(t);
  const {readbackReader} = createStagingFileReaders(paths);
  await fs.writeFile(paths.readbackPath, JSON.stringify(readback) + ' '.repeat(16 * 1024));
  await assert.rejects(readbackReader.read(request, {signal: new AbortController().signal}));
});

test('availability is opt-in and checks each backing file without exposing fixture details', async t => {
  const paths = await fixture(t);
  const defaults = createStagingFileReaders(paths);
  assert.equal(Object.hasOwn(defaults.bindingReader, 'checkAvailable'), false);
  assert.equal(Object.hasOwn(defaults.readbackReader, 'checkAvailable'), false);
  const {bindingReader, readbackReader} = createStagingFileReaders({...paths, checkAvailability: true});
  const denied = {message: 'MEMORY_STAGING_FIXTURE_UNAVAILABLE'};
  assert.notEqual(bindingReader.checkAvailable, readbackReader.checkAvailable);
  assert.equal(await bindingReader.checkAvailable(), true);
  assert.equal(await readbackReader.checkAvailable(), true);
  await fs.rm(paths.bindingPath);
  await assert.rejects(bindingReader.checkAvailable(), denied);
  assert.equal(await readbackReader.checkAvailable(), true);
  await fs.writeFile(paths.bindingPath, JSON.stringify({schema: binding.schema, verifierRef: binding.verifierRef}), {mode: 0o400});
  assert.equal(await bindingReader.checkAvailable(), true);
  await fs.writeFile(paths.readbackPath, '{"private-fixture-detail":');
  await assert.rejects(readbackReader.checkAvailable(), denied);
  await fs.writeFile(paths.readbackPath, 'null');
  await assert.rejects(readbackReader.checkAvailable(), denied);
  for (const swapped of [{...readback, schema: binding.schema}, {...readback, verifierRef: binding.verifierRef}]) {
    await fs.writeFile(paths.readbackPath, JSON.stringify(swapped));
    await assert.rejects(readbackReader.checkAvailable(), denied);
  }
  await fs.writeFile(paths.readbackPath, JSON.stringify(readback));
  await fs.chmod(paths.readbackPath, 0o640);
  await assert.rejects(readbackReader.checkAvailable(), denied);
  await fs.chmod(paths.readbackPath, 0o600);
  const signal = AbortSignal.abort(new Error('sample-private-reason'));
  await assert.rejects(readbackReader.checkAvailable({signal}), denied);
  assert.equal(await readbackReader.checkAvailable(), true);
});
