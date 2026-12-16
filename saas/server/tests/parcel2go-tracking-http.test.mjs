import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import {
  createParcel2GoTrackingHttp, createParcel2GoTrackingHttpForTest,
  consumeParcel2GoTrackingHttpCompletion, consumeParcel2GoTrackingHttpCompletionForTest
} from '../lib/parcel2go-tracking-http.mjs';

const AT = Date.parse('2026-12-16T12:00:00.000Z');
const CLIENT = 'offline-client-account:runvara';
const SECRET = 'offline-secret-0000000000';
const TOKEN = 'offline-bearer-token-0000000000';
const credentials = () => ({ clientId: CLIENT, clientSecret: SECRET });
const tokenResponse = () => ({ access_token: TOKEN, token_type: 'Bearer', scope: 'public-api', expires_in: 3600 });
const trackingResponse = () => ({
  Results: [{ Timestamp: '2026-12-16T10:00:00Z', ParcelNumber: 'OFFLINE-PARCEL-0001',
    StatusCode: '10', StatusCodeType: null, CourierId: 60, DeliveryType: 'CollectionAndDelivery' }],
  Stage: 'Collected', UsesStages: true, IsInError: false, Collected: '2026-12-16T10:00:00Z'
});

// Every test forbids actual sockets, even if a fixture or constructor regresses.
beforeEach(t => {
  t.mock.method(net.Socket.prototype, 'connect', () => assert.fail('A test attempted to create a socket'));
  t.mock.method(globalThis, 'fetch', () => assert.fail('A test attempted an uninjected fetch'));
  t.mock.method(https, 'request', () => assert.fail('A test attempted uninjected HTTPS'));
});

function wire(handler) {
  const calls = [];
  const request = (url, options, callback) => {
    const call = { url: String(url), options, body: undefined, destroyed: false };
    calls.push(call);
    const req = new EventEmitter();
    req.destroy = () => { call.destroyed = true; };
    req.end = body => {
      call.body = body;
      queueMicrotask(() => {
        const operation = url.pathname.endsWith('/token') ? 'token' : 'tracking';
        const reply = (spec = {}) => {
          const value = spec.body ?? (operation === 'token' ? tokenResponse() : trackingResponse());
          const bytes = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
          const res = new PassThrough();
          call.response = res;
          res.statusCode = spec.status ?? 200;
          res.headers = { 'content-type': 'application/json; charset=utf-8',
            ...(spec.chunked ? { 'transfer-encoding': 'chunked' } : { 'content-length': String(bytes.length) }),
            ...spec.headers };
          if (spec.noLength) { delete res.headers['content-length']; delete res.headers['transfer-encoding']; }
          res.rawHeaders = spec.rawHeaders ?? Object.entries(res.headers).flat();
          res.complete = spec.complete ?? true;
          res.trailers = spec.trailers ?? {};
          callback(res);
          if (res.destroyed) return;
          if (spec.abort) { res.emit('aborted'); res.destroy(); return; }
          if (spec.prematureClose) { res.emit('close'); res.destroy(); return; }
          const split = Math.floor(bytes.length / 2);
          if (split) res.write(bytes.subarray(0, split));
          if (!res.destroyed) res.end(bytes.subarray(split));
        };
        if (handler) handler({ operation, call, request: req, reply }); else reply();
      });
    };
    return req;
  };
  return { request, calls };
}

function fixture(t, { handler, options = {}, production = false, onCheckpoint } = {}) {
  let wall = AT, mono = 1000, authorized = true;
  const checkpoints = [], fake = wire(handler);
  const configured = {
    mode: production ? 'approved-live-tracking/v1' : 'offline-wire-mock/v1',
    orderLineId: '12345678', expiresAt: new Date(AT + 300000).toISOString(),
    now: () => wall, monotonic: () => mono, assertAuthorized: () => authorized,
    checkpoint: async phase => { checkpoints.push(phase); return onCheckpoint ? onCheckpoint(phase) : true; },
    ...options
  };
  if (production) t.mock.method(https, 'request', fake.request);
  const transport = production ? createParcel2GoTrackingHttp(configured)
    : createParcel2GoTrackingHttpForTest({ ...configured, mockRequest: fake.request });
  t.after(() => transport.close());
  return { transport, calls: fake.calls, checkpoints,
    run: args => transport.read(args ?? { credentials: credentials() }),
    take: production ? consumeParcel2GoTrackingHttpCompletion : consumeParcel2GoTrackingHttpCompletionForTest,
    wall: value => { wall = value; }, mono: value => { mono = value; }, authorize: value => { authorized = value; } };
}

const rejectsSafely = (promise, code) => assert.rejects(promise, error => {
  assert.ok(error.code.startsWith('PARCEL2GO_TRACKING_'));
  if (code) assert.equal(error.code, 'PARCEL2GO_TRACKING_' + code);
  for (const value of [CLIENT, SECRET, TOKEN, 'PRIVATE_PROVIDER_BODY']) assert.ok(!String(error.stack).includes(value));
  assert.equal(error.cause, undefined);
  return true;
});

test('default disabled avoids credential getters and every external effect', async () => {
  const disabled = createParcel2GoTrackingHttp();
  await rejectsSafely(disabled.read({ get credentials() { assert.fail('Credentials read while disabled'); } }), 'DISABLED');
  disabled.close();
});

for (const extra of ['mockRequest', 'requestImpl', 'url', 'host', 'port', 'agent', 'timeoutMs', 'proxy']) {
  test('production factory rejects caller transport override ' + extra, () => {
    assert.throws(() => createParcel2GoTrackingHttp({ [extra]: () => {} }), { code: 'PARCEL2GO_TRACKING_CONFIG_INVALID' });
  });
}

for (const orderLineId of ['P2G12345678', '0', '01234567', '1234/../../orders', '1234?postcode=private', '1234#fragment', '1234%2f', '1e8', 12345678]) {
  test('numeric selector rejects ' + String(orderLineId), t => {
    assert.throws(() => fixture(t, { options: { orderLineId } }), { code: 'PARCEL2GO_TRACKING_CONFIG_INVALID' });
  });
}

test('one fixed form POST then bodyless tracking GET with strict TLS settings', async t => {
  const f = fixture(t);
  const handle = await f.run();
  assert.deepEqual(Object.keys(handle), []);
  const result = f.take(handle);
  assert.equal(result.transportAssurance, 'offline_tracking_fixture');
  assert.equal(result.fetchedAt, AT);
  assert.equal(result.rawResponseDigest, createHash('sha256').update(JSON.stringify(trackingResponse())).digest('hex'));
  assert.ok(Object.isFrozen(result.payload.Results[0]));
  assert.deepEqual(f.checkpoints, ['before_token', 'before_tracking', 'after_tracking']);
  assert.deepEqual(f.calls.map(call => [call.url, call.options.method]), [
    ['https://www.parcel2go.com/auth/connect/token', 'POST'],
    ['https://www.parcel2go.com/api/tracking/12345678', 'GET']
  ]);
  const form = new URLSearchParams(f.calls[0].body);
  assert.deepEqual(Object.fromEntries(form), { grant_type: 'client_credentials', scope: 'public-api', client_id: CLIENT, client_secret: SECRET });
  assert.equal(f.calls[0].options.headers.Authorization, undefined);
  assert.equal(f.calls[1].body, undefined);
  assert.equal(f.calls[1].options.headers['Content-Type'], undefined);
  assert.equal(f.calls[1].options.headers.Authorization, 'Bearer ' + TOKEN);
  for (const call of f.calls) {
    assert.equal(call.options.agent, false);
    assert.equal(call.options.rejectUnauthorized, true);
    assert.equal(call.options.minVersion, 'TLSv1.2');
    assert.equal(call.options.maxHeaderSize, 8192);
    assert.equal(call.options.insecureHTTPParser, false);
    assert.equal(call.options.headers['Accept-Encoding'], 'identity');
  }
  assert.throws(() => f.take(handle), { code: 'PARCEL2GO_TRACKING_COMPLETION_INVALID' });
  await rejectsSafely(f.run(), 'ATTEMPT_SPENT');
  assert.equal(f.calls.length, 2);
});

test('full client ID and reserved form characters are encoded without changing scope', async t => {
  const f = fixture(t);
  f.take(await f.run({ credentials: { clientId: 'account-id:runvara', clientSecret: 'fake+secret&=12345' } }));
  const parsed = new URLSearchParams(f.calls[0].body);
  assert.equal(parsed.get('client_id'), 'account-id:runvara');
  assert.equal(parsed.get('client_secret'), 'fake+secret&=12345');
  assert.equal([...parsed.keys()].length, 4);
});

test('production and offline proof authorities are disjoint and one-use', async t => {
  const offline = fixture(t), offlineHandle = await offline.run();
  assert.throws(() => consumeParcel2GoTrackingHttpCompletion(offlineHandle), { code: 'PARCEL2GO_TRACKING_COMPLETION_INVALID' });
  const data = offline.take(offlineHandle);
  for (const copy of [{}, structuredClone(offlineHandle), data, { ...data, transportAssurance: 'authenticated_live_http' }]) {
    assert.throws(() => consumeParcel2GoTrackingHttpCompletion(copy), { code: 'PARCEL2GO_TRACKING_COMPLETION_INVALID' });
  }
  // Test instrumentation intercepts the built-in HTTPS function; the production
  // constructor still accepts no injected transport and no socket is possible.
  const native = fixture(t, { production: true }), nativeHandle = await native.run();
  assert.throws(() => consumeParcel2GoTrackingHttpCompletionForTest(nativeHandle), { code: 'PARCEL2GO_TRACKING_COMPLETION_INVALID' });
  assert.equal(native.take(nativeHandle).transportAssurance, 'authenticated_live_http');
  assert.equal(native.calls.length, 2);
});

test('closed before read avoids credentials; revocation invalidates an unconsumed completion', async t => {
  const first = fixture(t);
  first.transport.close();
  await rejectsSafely(first.run({ get credentials() { assert.fail('Closed transport read credentials'); } }), 'REVOKED');
  assert.equal(first.calls.length, 0);
  const second = fixture(t), handle = await second.run();
  second.transport.close();
  assert.throws(() => second.take(handle), { code: 'PARCEL2GO_TRACKING_COMPLETION_INVALID' });
});

for (const phase of ['before_token', 'before_tracking', 'after_tracking']) {
  test('fresh authoritative rejection at ' + phase + ' blocks the next effect', async t => {
    const f = fixture(t, { onCheckpoint: current => current !== phase });
    await rejectsSafely(f.run(), 'AUTHORITY_CHANGED');
    assert.equal(f.calls.length, phase === 'before_token' ? 0 : phase === 'before_tracking' ? 1 : 2);
    await rejectsSafely(f.run(), 'ATTEMPT_SPENT');
  });
}

test('an async/pending synchronous authorization callback cannot dispatch', async t => {
  const f = fixture(t, { options: { assertAuthorized: async () => true } });
  await rejectsSafely(f.run(), 'AUTHORITY_CHANGED');
  assert.equal(f.calls.length, 0);
});

for (const invalid of [
  { credentials: { ...credentials(), token: TOKEN } },
  { credentials: credentials(), orderLineId: '98765432' },
  { credentials: { clientId: CLIENT, clientSecret: 'contains a space' } },
  { credentials: { clientId: '\uFFFF'.repeat(4096), clientSecret: '\uFFFF'.repeat(4096) } }
]) test('invalid credential/form/selector input is rejected before requests', async t => {
  const f = fixture(t);
  await rejectsSafely(f.run(invalid), 'INPUT_INVALID');
  assert.equal(f.calls.length, 0);
});

for (const [name, change] of [
  ['broader scope', token => { token.scope = 'public-api payment'; }],
  ['empty scope', token => { token.scope = ''; }],
  ['unknown token field', token => { token.refresh_token = 'not-accepted'; }],
  ['missing lifetime', token => { delete token.expires_in; }],
  ['string lifetime', token => { token.expires_in = '3600'; }],
  ['zero lifetime', token => { token.expires_in = 0; }],
  ['wrong token type', token => { token.token_type = 'bearer'; }],
  ['invalid header token', token => { token.access_token = 'bad:header:value'; }]
]) test('token rejection has no fallback or tracking request: ' + name, async t => {
  const token = tokenResponse(); change(token);
  const f = fixture(t, { handler: ({ reply }) => reply({ body: token }) });
  await rejectsSafely(f.run(), 'TOKEN_INVALID');
  assert.equal(f.calls.length, 1);
});

for (const [name, spec] of [
  ['duplicate key', { body: '{"Results":[],"Results":[]}' }],
  ['escaped duplicate nested key', { body: '{"Results":[{"Timestamp":"x","\\u0054imestamp":"y"}]}' }],
  ['invalid UTF-8', { body: Buffer.from([0x7b, 0x22, 0xc0, 0xaf, 0x22, 0x3a, 0x31, 0x7d]) }],
  ['truncated JSON', { body: '{"Results":[' }],
  ['JSON prefix plus suffix', { body: '{"Results":[]}garbage' }],
  ['array root', { body: [] }],
  ['non-finite number', { body: '{"Results":[],"extra":1e999}' }],
  ['unsafe prototype key', { body: '{"Results":[],"__proto__":{"value":1}}' }],
  ['missing results', { body: {} }],
  ['non-array results', { body: { Results: {} } }],
  ['101 events', { body: { Results: Array(101).fill({}) } }],
  ['non-object event', { body: { Results: [null] } }],
  ['wrong media type', { headers: { 'content-type': 'text/plain' } }],
  ['wrong charset', { headers: { 'content-type': 'application/json; charset=utf-16' } }],
  ['unexpected encoding', { headers: { 'content-encoding': 'gzip' } }],
  ['array content type', { headers: { 'content-type': ['application/json', 'text/plain'] }, rawHeaders: [] }],
  ['header size overflow', { headers: { 'x-padding': 'x'.repeat(8192) } }],
  ['duplicate framing header', { rawHeaders: ['Content-Type', 'application/json', 'Content-Length', '10', 'Content-Length', '10'] }],
  ['ambiguous body framing', { headers: { 'transfer-encoding': 'chunked' } }],
  ['incomplete response', { complete: false }],
  ['length mismatch', { headers: { 'content-length': '1' } }],
  ['announced body overflow', { headers: { 'content-length': '262145' } }],
  ['streamed body overflow', { body: 'x'.repeat(262145), chunked: true }],
  ['unsupported trailers', { trailers: { 'x-extra': 'untrusted' } }],
  ['credential echo', { body: { Results: [], Extra: SECRET } }],
  ['escaped credential echo', { body: '{"Results":[],"Extra":"' + TOKEN.replace(/o/g, '\\u006f') + '"}' }]
]) test('tracking response is wholly rejected: ' + name, async t => {
  const f = fixture(t, { handler: ({ operation, reply }) => reply(operation === 'tracking' ? spec : {}) });
  await rejectsSafely(f.run(), 'RESPONSE_INVALID');
  assert.equal(f.calls.length, 2);
  // Envelope/stream rejection aborts the socket; semantic JSON rejection can
  // happen after a complete response. Both consume the operation permanently.
  if (spec.headers || spec.chunked || spec.complete === false || spec.trailers || spec.rawHeaders) assert.equal(f.calls[1].destroyed, true);
  await rejectsSafely(f.run(), 'ATTEMPT_SPENT');
  assert.equal(f.calls.length, 2);
});

test('valid chunked and identity encoded response is parsed only after complete end', async t => {
  const f = fixture(t, { handler: ({ reply }) => reply({ chunked: true, headers: { 'content-encoding': 'identity' } }) });
  const result = f.take(await f.run());
  assert.equal(result.payload.Results.length, 1);
});

for (const status of [301, 302, 307, 308, 400, 401, 403, 404, 429, 500, 503]) {
  test('non-200 ' + status + ' never follows links, parses a body or retries', async t => {
    const f = fixture(t, { handler: ({ operation, reply }) => reply(operation === 'tracking'
      ? { status, body: 'PRIVATE_PROVIDER_BODY ' + TOKEN, headers: { location: 'https://other.invalid/secret', 'retry-after': '120' } } : {}) });
    await assert.rejects(f.run(), error => {
      assert.equal(error.retryAfterMs, 120000);
      assert.equal(error.retryAfterRequired, true);
      assert.ok(!String(error.stack).includes('PRIVATE_PROVIDER_BODY'));
      return true;
    });
    await rejectsSafely(f.run(), 'ATTEMPT_SPENT');
    assert.equal(f.calls.length, 2);
  });
}

test('token 429 preserves cooldown and makes no tracking call', async t => {
  const f = fixture(t, { handler: ({ reply }) => reply({ status: 429, headers: { 'retry-after': new Date(AT + 60000).toUTCString() } }) });
  await assert.rejects(f.run(), error => error.code === 'PARCEL2GO_TRACKING_PROVIDER_RATE_LIMITED' && error.retryAfterMs === 60000);
  assert.equal(f.calls.length, 1);
});

test('unbounded or malformed cooldown remains a required review and is never shortened', async t => {
  for (const value of ['9999999999', 'not-a-delay']) {
    const f = fixture(t, { handler: ({ reply }) => reply({ status: 503, headers: { 'retry-after': value } }) });
    await assert.rejects(f.run(), error => error.retryAfterRequired === true && error.retryAfterMs === undefined);
  }
});

test('token response byte cap and malformed token JSON stop before GET', async t => {
  for (const body of ['x'.repeat(16385), '{"access_token":"' + TOKEN + '","access_token":"duplicate"}']) {
    const f = fixture(t, { handler: ({ reply }) => reply({ body, chunked: true }) });
    await rejectsSafely(f.run(), 'RESPONSE_INVALID');
    assert.equal(f.calls.length, 1);
  }
});

for (const kind of ['TLS failure', 'aborted response', 'premature close', 'forged safe-code exception']) {
  test(kind + ' is sanitized and cannot be replayed', async t => {
    const f = fixture(t, { handler: ({ request, reply }) => {
      if (kind === 'TLS failure' || kind === 'forged safe-code exception') request.emit('error', Object.assign(new Error(SECRET), { code: 'PARCEL2GO_TRACKING_PROVIDER_REJECTED' }));
      else reply(kind === 'aborted response' ? { abort: true } : { prematureClose: true });
    } });
    await rejectsSafely(f.run(), 'TRANSPORT_FAILED');
    await rejectsSafely(f.run(), 'ATTEMPT_SPENT');
    assert.equal(f.calls.length, 1);
  });
}

for (const drift of ['wall backwards', 'monotonic backwards', 'execution elapsed', 'activation expired', 'token expired']) {
  test('clock/lifetime fence after token: ' + drift, async t => {
    let f;
    f = fixture(t, { handler: ({ operation, reply }) => {
      if (operation === 'token') {
        if (drift === 'wall backwards') f.wall(AT - 1);
        if (drift === 'monotonic backwards') f.mono(999);
        if (drift === 'execution elapsed') f.mono(16000);
        if (drift === 'activation expired') f.wall(AT + 300000);
        if (drift === 'token expired') f.mono(2000);
        reply({ body: { ...tokenResponse(), expires_in: drift === 'token expired' ? 1 : 3600 } });
      } else assert.fail('Expired operation sent tracking');
    } });
    await rejectsSafely(f.run(), drift === 'token expired' ? 'TOKEN_EXPIRED' : 'DEADLINE');
    assert.equal(f.calls.length, 1);
  });
}

test('AbortSignal immediately closes an in-flight request', async t => {
  const controller = new AbortController();
  const f = fixture(t, { options: { signal: controller.signal }, handler: () => controller.abort() });
  await rejectsSafely(f.run(), 'REVOKED');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].destroyed, true);
});

test('concurrent calls consume the instance and cannot issue a second token', async t => {
  const f = fixture(t, { handler: () => {} });
  const results = await Promise.allSettled([f.run(), f.run()]);
  assert.ok(results.every(result => result.status === 'rejected'));
  assert.ok(f.calls.length <= 1);
});

test('a pending authority read is bounded by expiry and cannot dispatch later', async t => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const f = fixture(t, { options: { expiresAt: new Date(AT + 30).toISOString() }, onCheckpoint: () => wait });
  await rejectsSafely(f.run(), 'DEADLINE');
  release(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 0);
});

test('short expiry aborts a stalled socket even with frozen injected clocks', async t => {
  const f = fixture(t, { options: { expiresAt: new Date(AT + 40).toISOString() }, handler: () => {} });
  await rejectsSafely(f.run(), 'DEADLINE');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].destroyed, true);
});

test('returned token lifetime shortens a stalled tracking request', async t => {
  const f = fixture(t, { handler: ({ operation, reply }) => {
    if (operation === 'token') reply({ body: { ...tokenResponse(), expires_in: 1 } });
  } });
  const start = performance.now();
  await rejectsSafely(f.run(), 'DEADLINE');
  assert.ok(performance.now() - start < 2500);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].destroyed, true);
});
