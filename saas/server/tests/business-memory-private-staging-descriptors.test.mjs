import assert from 'node:assert/strict';
import {chmod, link, mkdtemp, open, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {openStagingInputDescriptors} from '../lib/business-memory-private-staging-descriptors.mjs';

const linux = {skip: process.platform !== 'linux' && 'Requires Linux descriptor metadata'};
const denied = {code: 'MEMORY_PRIVATE_STAGING_INPUT_UNAVAILABLE', message: 'MEMORY_PRIVATE_STAGING_INPUT_UNAVAILABLE'};
const packet = text => Buffer.concat([Buffer.alloc(64, 0x58), Buffer.from(text)]);

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'runvara-fd-test-'));
  const paths = ['manifest', 'key', 'binding', 'readback'].map(name => path.join(dir, name));
  const contents = [Buffer.from('synthetic manifest'), Buffer.from('synthetic key'), packet('binding'), packet('readback')];
  const handles = [];
  t.after(async () => {
    await Promise.all(handles.map(handle => handle.close()));
    await rm(dir, {recursive: true, force: true});
  });
  async function handleFor(file, flags = 'r') {
    const handle = await open(file, flags);
    handles.push(handle);
    return handle;
  }
  for (const [i, file] of paths.entries()) {
    await writeFile(file, contents[i], {mode: 0o600});
    await handleFor(file);
  }
  return {dir, paths, contents, handles, handleFor, fds: handles.map(handle => handle.fd)};
}

test('reads bounded snapshots and rereads signed packets without consuming or closing caller descriptors', linux, async t => {
  const {paths, contents, handles, fds} = await fixture(t);
  await chmod(paths[1], 0o400);
  const byte = Buffer.alloc(1);
  await handles[2].read(byte, 0, 1, null);
  const inputs = await openStagingInputDescriptors(fds);
  assert.deepEqual(inputs.manifestBytes, contents[0]);
  assert.deepEqual(inputs.secretBytes, contents[1]);
  for (const [index, load] of [inputs.bindingLoad, inputs.readbackLoad].entries()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const {signature, payload} = await load({signal: new AbortController().signal});
      assert.deepEqual(Buffer.concat([signature, payload]), contents[index + 2]);
      signature.fill(0);
      payload.fill(0);
    }
  }
  const rest = Buffer.alloc(contents[2].length);
  const {bytesRead} = await handles[2].read(rest, 0, rest.length, null);
  assert.deepEqual(rest.subarray(0, bytesRead), contents[2].subarray(1));
  assert.equal((await handles[0].stat()).isFile(), true);
});

test('rejects duplicate descriptors, aliased inodes, invalid roles, directories and writable descriptors', linux, async t => {
  const {fds, paths, dir, handleFor} = await fixture(t);
  for (const candidate of [
    fds.slice(1), [0, ...fds.slice(1)], ['3', ...fds.slice(1)], [fds[0], , fds[2], fds[3]],
    [fds[0], fds[1], fds[2], fds[2]],
    [...fds.slice(0, 3), (await handleFor(paths[2])).fd],
    [(await handleFor(dir)).fd, ...fds.slice(1)],
    [(await handleFor(paths[0], 'r+')).fd, ...fds.slice(1)],
    [fds[0], (await handleFor(paths[1], 'a')).fd, ...fds.slice(2)]
  ]) await assert.rejects(openStagingInputDescriptors(candidate), denied);
});

test('enforces private permissions and role-specific size bounds before loading', linux, async t => {
  const {fds, paths, contents} = await fixture(t);
  for (const [index, length] of [[0, 0], [0, 16385], [1, 4097], [2, 64], [3, 64 + 16385]]) {
    await writeFile(paths[index], Buffer.alloc(length));
    await assert.rejects(openStagingInputDescriptors(fds), denied);
    await writeFile(paths[index], contents[index]);
  }
  await chmod(paths[1], 0o640);
  await assert.rejects(openStagingInputDescriptors(fds), denied);
  await chmod(paths[1], 0o600);
  await link(paths[2], paths[2] + '.alias');
  await assert.rejects(openStagingInputDescriptors(fds), denied);
});

test('source changes, unlinks, and permission drift invalidate enrolled handles', linux, async t => {
  const {paths, fds, contents} = await fixture(t);
  const inputs = await openStagingInputDescriptors(fds);
  await inputs.bindingLoad();
  await writeFile(paths[2], packet('changed'));
  await assert.rejects(inputs.bindingLoad(), denied);
  await rm(paths[3]);
  await writeFile(paths[3], contents[3], {mode: 0o600});
  await assert.rejects(inputs.readbackLoad(), denied);
  const fresh = await fixture(t);
  const next = await openStagingInputDescriptors(fresh.fds);
  await chmod(fresh.paths[3], 0o644);
  await assert.rejects(next.readbackLoad(), denied);
});

test('suppresses private abort reasons before and during a packet read', linux, async t => {
  const {fds} = await fixture(t);
  const {bindingLoad} = await openStagingInputDescriptors(fds);
  const privateReason = new Error('synthetic private diagnostic');
  await assert.rejects(bindingLoad({signal: AbortSignal.abort(privateReason)}), denied);
  const controller = new AbortController();
  const pending = bindingLoad({signal: controller.signal});
  controller.abort(privateReason);
  await assert.rejects(pending, denied);
});
