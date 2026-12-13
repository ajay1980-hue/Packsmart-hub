import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionToken } from '../lib/security.mjs';
import { prepareShopifyOrderRead, shopifyOrderReadWindow, stageShopifyOrderRead } from '../lib/shopify-order-source.mjs';
import { RUNTIME_RENEWAL_WORKSPACE as workspaceId, RUNTIME_RENEWAL_CONNECTION as connectionId,
  RUNTIME_RENEWAL_DOMAIN as domain } from '../lib/shopify-renewal-runtime-permit.mjs';
import { retainedOrder } from './business-memory-fixtures.mjs';
import { dispatchFixture } from './improvement-evidence-fixtures.mjs';
import { maintenanceFixture, ownerState, SECRET } from './maintenance-login-fixture.mjs';

const cookie = (id = workspaceId) => '__Host-packsmart_session=' + createSessionToken({
  userId: id + '-owner', workspaceId: id, email: id + '@example.test', role: 'owner', sessionVersion: 1
}, SECRET);

// Use the application's real retained order format and digest. No Shopify reads.
function ownerSnapshot() {
  const state = ownerState(workspaceId);
  const now = Date.now(), at = offset => new Date(now - offset).toISOString();
  const startedAt = at(61000), finishedAt = at(60000), window = shopifyOrderReadWindow(startedAt);
  const apiVersion = '2026-07';
  state.connections = [{ id: connectionId, workspaceId, provider: 'shopify', status: 'connected',
    metadata: { shopDomain: domain }, lastSyncAt: at(1000) }];
  state.workRecords = [];
  const orders = [retainedOrder('private-order', { workspaceId, shopDomain: domain, tax: null, refunds: null,
    createdAt: at(120000), updatedAt: at(90000), customerEmail: 'buyer@example.test', name: '#TEST-9876' })];
  const read = prepareShopifyOrderRead({ workspaceId, domain, apiVersion }, orders,
    [{ rows: 1, hasNextPage: false, cursorDigest: null, apiVersion }],
    { startedAt, finishedAt, window, query: window.query, legacyBytes: Buffer.byteLength(JSON.stringify(orders)) });
  const previous = structuredClone(state);
  state.orders = read.orders;
  stageShopifyOrderRead(state, read, previous);
  return { state, finishedAt };
}

async function fixture(t) {
  const { state, finishedAt } = ownerSnapshot();
  let calls = 0;
  const f = await maintenanceFixture({
    states: [state, ownerState('beta')],
    env: { RUNVARA_QUIET_OWNER_LOGIN: 'disabled/v1', RUNVARA_QUIET_OWNER_WORKSPACE: 'enabled/v1' },
    providerFetch: async () => { calls++; throw new Error('No external service allowed'); }
  });
  t.after(f.close);
  t.after(() => {
    assert.equal(calls, 0);
    assert.ok(f.calls.every(c => c.method === 'GET'));
    assert.equal(f.fake.tables.size, 0);
    assert.equal(f.server.packsmart.agentOps.status.lastTickAt, null);
    assert.equal(f.server.packsmart.scheduler.status.lastTickAt, null);
  });
  const ownerCookie = cookie();
  return { ...f, finishedAt, ownerCookie, bootstrap: () => f.request('/api/bootstrap', { cookie: ownerCookie }) };
}

test('quiet owner receives a redacted review from the same saved snapshot without refreshing or persisting it', async t => {
  const f = await fixture(t);
  const before = structuredClone([...f.fake.states]);
  for (let i = 0; i < 2; i++) {
    const response = await f.bootstrap();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.cookie, null);
    const payload = response.payload, brief = payload.dashboard.reasoningBrief;
    assert.equal(payload.ownerWorkspace, true);
    assert.equal(payload.automaticWorkPaused, true);
    assert.equal(payload.generalQuestionsEnabled, undefined);
    assert.equal(brief?.schema, 'owner-reasoning/v1');
    assert.equal(brief.mode, 'review_only');
    assert.equal(brief.executionAllowed, false);
    assert.equal(brief.externalWrites, false);
    assert.deepEqual(brief.source, { retained: 1, lastReadAt: f.finishedAt, dispatchJobs: 0 });
    assert.equal(brief.coverage, 'partial');
    for (const code of ['retained_orders', 'dispatch_unknown']) assert.ok(brief.checks.some(check => check.code === code), code);
    assert.doesNotMatch(JSON.stringify(brief), /private-order|conn_|myshopify|TEST-9876|@example|sor[123]:|[0-9a-f]{64}|passwordHash|sessionVersion/);
    for (const key of ['businessMemory', 'stockMemory', 'dispatchMemory', 'improvementQueue']) {
      assert.equal(payload.dashboard[key], undefined);
    }
  }
  assert.equal(f.calls.length, 2, 'one existing snapshot read per refresh');
  assert.ok(f.calls.every(c => c.url.searchParams.get('workspace_id') === 'eq.' + workspaceId &&
    c.url.searchParams.get('select') === 'state'));
  assert.deepEqual([...f.fake.states], before);
});

test('a legacy row has no verified read time and a changed connection invalidates the review on reload', async t => {
  const f = await fixture(t);
  const state = f.fake.states.get(workspaceId);
  state.orders = [retainedOrder('private-legacy', { createdAt: f.finishedAt, updatedAt: f.finishedAt })];
  delete state.channelData;
  const legacy = await f.bootstrap();
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.payload.dashboard.reasoningBrief?.source, { retained: 1, lastReadAt: null, dispatchJobs: 0 });
  state.connections[0].metadata.shopDomain = 'wrong.myshopify.com';
  const changed = await f.bootstrap();
  assert.equal(changed.status, 200);
  assert.equal(changed.payload.dashboard.reasoningBrief, undefined);
});

test('ambiguous order evidence suppresses only the review and does not cache that decision', async t => {
  const f = await fixture(t);
  const state = f.fake.states.get(workspaceId);
  state.orders.push(structuredClone(state.orders[0]));
  const ambiguous = await f.bootstrap();
  assert.equal(ambiguous.status, 200);
  assert.equal(ambiguous.payload.automaticWorkPaused, true);
  assert.equal(ambiguous.payload.dashboard.reasoningBrief, undefined);
  state.orders.pop();
  const restored = await f.bootstrap();
  assert.equal(restored.status, 200);
  assert.equal(restored.payload.dashboard.reasoningBrief?.source.retained, 1);
  assert.equal(f.calls.length, 2);
});

test('a repeated dispatch issue is review-only and the quiet read never creates an improvement decision', async t => {
  const f = await fixture(t);
  const state = f.fake.states.get(workspaceId);
  const [job] = dispatchFixture(workspaceId).workRecords;
  const first = Date.parse(f.finishedAt);
  job.history.forEach((event, index) => { event.at = new Date(first + index * 1000).toISOString(); });
  state.workRecords = [job, { ...structuredClone(job), id: 'private-sync', source: 'shopify' }];
  const before = structuredClone(state);
  const { status, payload } = await f.bootstrap();
  assert.equal(status, 200);
  const brief = payload.dashboard.reasoningBrief;
  assert.equal(brief?.source.dispatchJobs, 1);
  assert.equal(brief.metrics.dispatchFindings, 1);
  assert.equal(brief.metrics.approved, 0);
  assert.ok(brief.checks.some(check => check.code === 'reopened'));
  assert.doesNotMatch(JSON.stringify(brief), /dispatch-fixture-42|private-sync/);
  assert.deepEqual(f.fake.states.get(workspaceId), before);
});

test('quiet review refuses foreign, revoked and insufficiently privileged access', async t => {
  const f = await fixture(t);
  const state = f.fake.states.get(workspaceId);
  assert.equal((await f.request('/api/bootstrap')).status, 401);
  assert.equal((await f.request('/api/bootstrap', { cookie: cookie('beta') })).status, 403);
  state.users[0].role = 'admin';
  assert.equal((await f.bootstrap()).status, 403);
  state.users[0].role = 'owner';
  state.orders[0].lineItems[0].tenantId = 'beta';
  assert.equal((await f.bootstrap()).status, 403);
  delete state.orders[0].lineItems[0].tenantId;
  state.users[0].sessionVersion++;
  assert.equal((await f.bootstrap()).status, 401);
});

test('reading the quiet review does not open paid, sync or decision routes', async t => {
  const f = await fixture(t);
  const { status, payload } = await f.bootstrap();
  assert.equal(status, 200);
  assert.ok(payload.csrf);
  const reads = f.calls.length;
  assert.equal((await f.request('/api/bootstrap?workspaceId=beta', { cookie: f.ownerCookie })).status, 400);
  assert.equal((await f.request('/api/improvements', { cookie: f.ownerCookie })).status, 404);
  for (const path of ['/api/agents/questions', '/api/agent-ops/jobs', '/api/agents/command',
    '/api/integrations/shopify/sync', '/api/improvements/approve', '/api/business-memory/acknowledge']) {
    const response = await f.request(path, { method: 'POST', cookie: f.ownerCookie, body: {},
      headers: { Origin: f.base, 'X-CSRF-Token': payload.csrf } });
    assert.equal(response.status, /^\/api\/(improvements|business-memory)\//.test(path) ? 404 : 503, path);
  }
  assert.equal(f.calls.length, reads);
});
