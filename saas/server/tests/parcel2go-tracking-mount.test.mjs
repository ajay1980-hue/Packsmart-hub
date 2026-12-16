import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createPacksmartServer } from '../server.mjs';
import { assertGenericTrackingDecisionAllowed, PARCEL2GO_TRACKING_PAGE, PARCEL2GO_TRACKING_SCRIPT,
  PARCEL2GO_TRACKING_PATH } from '../lib/parcel2go-tracking-owner.mjs';
import { trackingOwnerFixture } from './parcel2go-tracking-owner-fixture.mjs';
import { KEY, CLIENT, SECRET_VALUE, TOKEN } from './parcel2go-sandbox-fixture.mjs';

async function setup(t, { enabled = true, expired = false, responseFor } = {}) {
  const c = await trackingOwnerFixture(t, responseFor);
  t.mock.method(Date, 'now', c.f.getTime);
  const env = { ...c.env, NODE_ENV: 'production', RUNVARA_QUIET_PARCEL2GO_TRACKING: enabled ? 'enabled/v1' : 'disabled/v1' };
  if (expired) env.RUNVARA_PARCEL2GO_TRACKING_CONFIG = JSON.stringify({ ...c.config, expiresAt: new Date(c.f.getTime() - 1).toISOString() });
  c.server = createPacksmartServer(env, { store: c.f.store, fetchImpl: async () => assert.fail('Unexpected provider fetch') });
  t.after(() => c.server.packsmart.drain());
  c.env = env;
  c.http = async (body, { path = PARCEL2GO_TRACKING_PATH, headers = {}, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, aborted: false, headers: { ...c.headers, host: 'synthetic-tracking.example.test', ...headers } });
    const res = new EventEmitter(), responseHeaders = {}; let finish;
    const done = new Promise(resolve => { finish = resolve; });
    Object.assign(res, { destroyed: false, writableEnded: false, headersSent: false });
    res.setHeader = (name, value) => { responseHeaders[name.toLowerCase()] = value; };
    res.getHeader = name => responseHeaders[name.toLowerCase()];
    res.writeHead = (status, values = {}) => { res.statusCode = status; res.headersSent = true; for (const [k, v] of Object.entries(values)) res.setHeader(k, v); };
    res.end = value => { res.writableEnded = true; finish(value ?? ''); };
    res.destroy = () => { res.destroyed = true; res.emit('close'); finish(''); };
    c.server.emit('request', req, res); const value = await done; req.destroy();
    let payload; try { payload = JSON.parse(String(value)); } catch { payload = String(value); }
    return { status: res.statusCode, body: payload, headers: responseHeaders };
  };
  c.approveHttp = async () => {
    const input = await c.http(); assert.equal(input.status, 200);
    const prepared = await c.http(c.prepare(input.body)); assert.equal(prepared.status, 200, JSON.stringify(prepared.body));
    const approved = await c.http(c.approval(prepared.body)); assert.equal(approved.status, 200, JSON.stringify(approved.body));
    return approved.body;
  };
  c.f.calls.length = 0; return c;
}

test('server tracking routes default off before touching storage, secrets or dormant config', async t => {
  const c = await setup(t, { enabled: false });
  c.env.RUNVARA_QUIET_PARCEL2GO_TRACKING = 'enabled/v1'; c.env.RUNVARA_PARCEL2GO_TRACKING_CONFIG = 'invalid dormant configuration';
  for (const path of [PARCEL2GO_TRACKING_PATH, PARCEL2GO_TRACKING_PAGE, PARCEL2GO_TRACKING_SCRIPT]) {
    const out = await c.http(undefined, { path });
    assert.equal(out.status, 503); assert.equal(out.body.code, 'PARCEL2GO_TRACKING_DISABLED'); assert.equal(out.headers['cache-control'], 'no-store');
  }
  assert.equal(c.f.calls.length, 0); assert.equal(c.network.length, 0);
  assert.equal(c.server.packsmart.scheduler.status.lastTickAt, null); assert.equal(c.server.packsmart.agentOps.status.lastTickAt, null);
});

test('retained expired configuration starts with tracking closed and zero storage/provider activity', async t => {
  const c = await setup(t, { expired: true }); assert.equal((await c.http()).status, 503);
  assert.equal(c.f.calls.length, 0); assert.equal(c.network.length, 0);
});

test('protected server assets, exact flow and saved result preserve quiet mode and unrelated state', async t => {
  const c = await setup(t), before = structuredClone(c.stored());
  for (const path of [PARCEL2GO_TRACKING_PAGE, PARCEL2GO_TRACKING_SCRIPT]) {
    const out = await c.http(undefined, { path }); assert.equal(out.status, 200); assert.equal(out.headers['cache-control'], 'no-store');
    assert.equal(out.headers['referrer-policy'], 'no-referrer'); assert.match(out.headers['content-security-policy'], /frame-ancestors 'none'/);
    for (const secret of [KEY, CLIENT, SECRET_VALUE, TOKEN]) assert.equal(JSON.stringify(out.body).includes(secret), false);
  }
  assert.equal(c.network.length, 0);
  const approved = await c.approveHttp(); assert.equal(c.network.length, 0); assert.equal(c.writes().length, 2);
  const result = await c.http(c.execute(approved)); assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.status, 'completed'); assert.equal(c.network.length, 2); assert.equal(c.writes().length, 4);
  for (const secret of [KEY, CLIENT, SECRET_VALUE, TOKEN]) assert.equal(JSON.stringify(result.body).includes(secret), false);
  assert.equal((await c.http(c.execute(approved))).status, 409); assert.equal(c.network.length, 2);
  const saved = await c.http(); assert.equal(saved.body.canExecute, false); assert.equal(c.network.length, 2);
  for (const key of ['orders', 'products', 'connections', 'users', 'businessMemory', 'dispatchWork']) assert.deepEqual(c.stored()[key], before[key]);
  assert.equal(c.server.packsmart.scheduler.status.lastTickAt, null); assert.equal(c.server.packsmart.agentOps.status.lastTickAt, null);
});

test('only exact protected paths and authenticated assets are served', async t => {
  const c = await setup(t);
  for (const path of [PARCEL2GO_TRACKING_PATH + '?orderLineId=123', PARCEL2GO_TRACKING_PAGE + '?requestId=x', PARCEL2GO_TRACKING_SCRIPT + '?v=1',
    '/alias/..' + PARCEL2GO_TRACKING_PATH, '/alias/..' + PARCEL2GO_TRACKING_PAGE, '/alias/..' + PARCEL2GO_TRACKING_SCRIPT]) {
    assert.equal((await c.http(undefined, { path })).status, 404);
  }
  for (const path of [PARCEL2GO_TRACKING_PAGE, PARCEL2GO_TRACKING_SCRIPT]) {
    assert.ok([403, 409].includes((await c.http(undefined, { path, headers: { cookie: 'invalid' } })).status));
  }
  assert.equal(c.network.length, 0); assert.equal(c.writes().length, 0);
});

test('ordinary generic approval decisions cannot authorize tracking', () => {
  assert.throws(() => assertGenericTrackingDecisionAllowed({ type: 'protected_parcel2go_tracking' }),
    error => error.code === 'PARCEL2GO_TRACKING_EXACT_APPROVAL_REQUIRED');
  assert.doesNotThrow(() => assertGenericTrackingDecisionAllowed({ type: 'ordinary' }));
});

test('server drain closes the active tracking surface and stops subsequent calls', async t => {
  let c, drain;
  c = await setup(t, { responseFor: operation => { if (operation === 'token') drain = c.server.packsmart.drain(); return {}; } });
  const approved = await c.approveHttp(); const result = await c.http(c.execute(approved)); await drain;
  assert.ok([409, 503].includes(result.status)); assert.equal(c.network.length, 1);
  assert.equal(c.stored().channelData.parcel2go.tracking.reads[0].status, 'reserved');
  assert.equal((await c.http(c.execute(approved))).status, 503); assert.equal(c.network.length, 1);
});

test('lost primary reservation acknowledgement clears cached predecessors and cannot authorize HTTP', async t => {
  const c = await setup(t), approved = await c.approveHttp(), store = c.f.store;
  store.rememberSchedulerState(c.workspaceId, c.stored());
  store.mirrorRevisions.set(c.workspaceId, c.stored()._revision);
  store.mirrorDigests.set(c.workspaceId + ':synthetic-test', 'synthetic-digest');
  const request = store.scopedRequest.bind(store);
  t.mock.method(store, 'scopedRequest', async (...args) => {
    const result = await request(...args);
    if (args[1] === 'state_commit' && args[3]?.method === 'PATCH') {
      throw Object.assign(Error('Synthetic lost primary reply'), { code: 'SUPABASE_PERSISTENCE_FAILED' });
    }
    return result;
  });
  const out = await c.http(c.execute(approved));
  assert.equal(out.status, 409); assert.equal(c.network.length, 0);
  assert.equal(c.stored().channelData.parcel2go.tracking.reads[0].status, 'reserved');
  assert.equal(store.schedulerCache.has(c.workspaceId), false);
  assert.equal(store.mirrorRevisions.has(c.workspaceId), false);
  assert.equal([...store.mirrorDigests.keys()].some(key => key.startsWith(c.workspaceId + ':')), false);
});
