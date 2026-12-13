import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPrivateStagingSessionReader} from '../lib/business-memory-private-staging-session.mjs';
import {createSessionToken, verifySessionToken} from '../lib/security.mjs';

const workspaceId = 'synthetic-private-workspace';
const owner = {workspaceId, userId: 'synthetic-owner', role: 'owner', email: 'owner@example.test', sessionVersion: 3};
const selection = Object.freeze({proposalId: 'synthetic-proposal', version: 'a'.repeat(64), sourceObservedAt: 100, snapshotDigest: 'b'.repeat(64)});
const inspection = Object.freeze({status: 'prepared', productionReady: false, externalWrites: false});
const denied = {code: 'MEMORY_SCOPE_DENIED'};

function fixture(duringRead) {
  const stagingSessionSecret = randomBytes(32).toString('hex');
  const token = createSessionToken(owner, stagingSessionSecret, 300);
  const {iat, exp} = verifySessionToken(token, stagingSessionSecret);
  const clock = {now: iat * 1000 + 1000, expiresAt: exp * 1000};
  const calls = [];
  const staging = {
    async read(session, input) {
      calls.push({session, input});
      await Promise.resolve();
      duringRead?.(clock);
      return inspection;
    }
  };
  const options = {staging, workspaceId, stagingSessionSecret, clock: () => clock.now};
  return {reader: createPrivateStagingSessionReader(options), token, calls, options, clock};
}

test('a signed staging owner can inspect using only the three retained identity fields', async () => {
  const {reader, token, calls} = fixture();
  assert.ok(Object.isFrozen(reader));
  assert.deepEqual(Object.keys(reader), ['read']);
  const result = await reader.read(token, selection);
  assert.deepEqual(result, inspection);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].session, {workspaceId, userId: owner.userId, sessionVersion: owner.sessionVersion});
  assert.strictEqual(calls[0].input, selection);
});

test('misconfigured staging authentication is rejected at construction', () => {
  const {options} = fixture();
  for (const invalid of [
    {...options, stagingSessionSecret: undefined},
    {...options, stagingSessionSecret: 'short'},
    {...options, staging: {}},
    {...options, workspaceId: ''},
    {...options, clock: 5}
  ]) {
    assert.throws(() => createPrivateStagingSessionReader(invalid), {code: 'MEMORY_PRIVATE_STAGING_CONFIG_INVALID'});
  }
});

test('invalid tokens and out-of-scope signed claims never reach the private staging reader', async () => {
  const {reader, token, calls, options} = fixture();
  const sign = claims => createSessionToken({...owner, ...claims}, options.stagingSessionSecret);
  for (const invalid of [
    undefined, '', {}, owner, 'malformed', token + '.extra',
    createSessionToken(owner, randomBytes(32).toString('hex')),
    sign({workspaceId: 'other-workspace'}),
    sign({role: 'member'}),
    sign({userId: ''}),
    sign({sessionVersion: -1}),
    sign({sessionVersion: 1.5})
  ]) {
    await assert.rejects(() => reader.read(invalid, selection), denied);
  }
  assert.equal(calls.length, 0);
});

test('expiry and cancellation are checked before accessing the snapshot', async () => {
  const {reader, token, calls, clock} = fixture();
  await assert.rejects(() => reader.read(token, selection, {signal: AbortSignal.abort()}), denied);
  clock.now = clock.expiresAt;
  await assert.rejects(() => reader.read(token, selection), denied);
  assert.equal(calls.length, 0);
});

test('a token that expires while inspecting cannot return the inspection', async () => {
  const {reader, token, calls} = fixture(clock => { clock.now = clock.expiresAt; });
  await assert.rejects(() => reader.read(token, selection), denied);
  assert.equal(calls.length, 1);
});

test('cancellation while inspecting suppresses the inspection', async () => {
  const controller = new AbortController();
  const {reader, token, calls} = fixture(() => controller.abort());
  await assert.rejects(() => reader.read(token, selection, {signal: controller.signal}), denied);
  assert.equal(calls.length, 1);
});

test('a clock moving backwards while inspecting prevents returning the result', async () => {
  const {reader, token, calls} = fixture(clock => { clock.now--; });
  await assert.rejects(() => reader.read(token, selection), denied);
  assert.equal(calls.length, 1);
});
