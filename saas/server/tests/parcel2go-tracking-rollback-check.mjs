// Explicit offline release gate: run with the reviewed baseline commit present
// locally. No fetch occurs here. The older store and reasoning modules come from
// that pinned commit, not from a reimplementation of their behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { trackingOwnerFixture } from './parcel2go-tracking-owner-fixture.mjs';
import { fakeSupabase } from './fake-supabase.mjs';
import { KEY } from './parcel2go-sandbox-fixture.mjs';
const exec = promisify(execFile), baseline = 'a03e814b85fa9b4cd32d0ffc1a5555fc68e4a2a2';

test('reviewed older release preserves tracking history without consuming it as synthetic memory', async t => {
  const c = await trackingOwnerFixture(t), dto = await c.approve();
  const result = await c.send(c.execute(dto)); assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, 'completed'); const snapshot = structuredClone(c.stored());
  const retained = structuredClone(snapshot.channelData.parcel2go.tracking);
  const temporary = await mkdtemp(join(tmpdir(), 'runvara-tracking-rollback-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  await exec('git', ['cat-file', '-e', baseline + '^{commit}'], { cwd: root });
  const archive = await exec('git', ['archive', baseline, 'saas/server/lib'], { cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  const archiveFile = join(temporary, 'baseline.tar'); await writeFile(archiveFile, archive.stdout);
  await exec('tar', ['-xf', archiveFile, '-C', temporary]);
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(temporary, 'saas/server/node_modules'), 'dir');
  const { createStore } = await import(pathToFileURL(join(temporary, 'saas/server/lib/store.mjs')));
  const { buildOwnerReasoning } = await import(pathToFileURL(join(temporary, 'saas/server/lib/owner-reasoning.mjs')));
  const { projectBusinessMemory } = await import(pathToFileURL(join(temporary, 'saas/server/lib/business-memory.mjs')));
  const fake = fakeSupabase({ initialStates: [snapshot] }), calls = [];
  const store = createStore({ SUPABASE_URL: 'https://rollback.supabase.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only', CREDENTIALS_KEY: KEY }, {
    fetchImpl: async (url, settings) => {
      assert.equal(new URL(url).origin, 'https://rollback.supabase.invalid'); calls.push({ url, method: settings.method ?? 'GET' });
      return fake.fetchImpl(url, settings);
    }
  });
  const before = await store.get(c.workspaceId, { exactSnapshot: true });
  const without = structuredClone(before); delete without.channelData.parcel2go.tracking;
  assert.deepEqual(buildOwnerReasoning(before, c.workspaceId, c.f.getTime()), buildOwnerReasoning(without, c.workspaceId, c.f.getTime()));
  assert.deepEqual(projectBusinessMemory(before, c.f.getTime()), projectBusinessMemory(without, c.f.getTime()));
  await store.save(c.workspaceId, before);
  const after = await store.get(c.workspaceId, { exactSnapshot: true });
  assert.deepEqual(after.channelData.parcel2go.tracking, retained);
  assert.equal(after.channelData.parcel2go.tracking.reads[0].status, 'completed');
  assert.ok(calls.some(call => call.method === 'PATCH'), 'Older primary save actually exercised');
  assert.equal(c.network.length, 2, 'Rollback makes no new carrier request');
});
