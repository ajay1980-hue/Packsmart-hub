// Independent-process worker for the disposable real-PostgREST gate. The only
// permitted sockets target its exact loopback relay. Carrier replies are fake.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import https from 'node:https';
import net from 'node:net';
import { createStore } from '../lib/store.mjs';
import { projectRetainedCarrierMemory } from '../lib/business-memory-live-carrier-source.mjs';
import { trackingPostgrestOwner, trackingPostgrestResponse, ORDER_LINE } from './parcel2go-tracking-postgrest-fixture.mjs';
import { TOKEN } from './parcel2go-sandbox-fixture.mjs';

assert.equal(Number(process.versions.node.split('.')[0]), 22);
assert.ok(process.send, 'This qualification worker requires a parent IPC channel');
for (const key of Object.keys(process.env)) assert.ok(!/^(SUPABASE_|PGRST_|PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|PGSERVICE|PGOPTIONS|DATABASE_URL$|NODE_OPTIONS$)/.test(key));
const nativeFetch = globalThis.fetch;
const nativeConnect = net.Socket.prototype.connect;
let mount, plan, barrierRelease, started = false;
const provider = [], traces = [], denied = [];
const watchdog = setTimeout(() => process.exit(98), 45000);

process.on('message', async message => {
  if (message?.type === 'release') { barrierRelease?.(); return; }
  if (message?.type !== 'start' || started) return;
  started = true; plan = message.plan;
  try {
    const target = new URL(plan.origin);
    assert.equal(target.protocol, 'http:'); assert.equal(target.hostname, '127.0.0.1');
    assert.equal(target.pathname, '/'); assert.equal(target.search + target.hash, '');
    assert.ok(Number(target.port) > 1024);
    const permitted = input => { const url = new URL(input); assert.equal(url.origin, target.origin); assert.ok(url.pathname.startsWith('/rest/v1/')); return url; };
    net.Socket.prototype.connect = function (...args) {
      const first = Array.isArray(args[0]) ? args[0][0] : args[0];
      const options = first && typeof first === 'object' ? first : { port: first, host: args[1] };
      if (options.path || (options.host ?? options.hostname) !== '127.0.0.1' || Number(options.port) !== Number(target.port)) {
        denied.push('non_loopback_socket'); throw Error('Qualification socket denied');
      }
      return nativeConnect.apply(this, args);
    };
    globalThis.fetch = (input, options) => { try { permitted(input); } catch { denied.push('non_loopback_fetch'); throw Error('Qualification fetch denied'); } return nativeFetch(input, options); };
    https.request = (url, options, callback) => {
      assert.equal(plan.action, 'execute', 'Saved projection must not reach provider transport');
      assert.equal(url.origin, 'https://www.parcel2go.com');
      const token = url.pathname === '/auth/connect/token';
      assert.equal(url.pathname, token ? '/auth/connect/token' : '/api/tracking/' + ORDER_LINE);
      assert.equal(options.method, token ? 'POST' : 'GET');
      assert.equal(provider.length, token ? 0 : 1, 'Only one token and one tracking response are permitted');
      provider.push({ operation: token ? 'token' : 'tracking', method: options.method });
      const req = new EventEmitter();
      req.destroy = () => {};
      req.end = () => queueMicrotask(() => {
        const value = token ? { access_token: TOKEN, token_type: 'Bearer', scope: 'public-api', expires_in: 3600 }
          : trackingPostgrestResponse(plan.seed.at);
        const body = Buffer.from(JSON.stringify(value)), res = new PassThrough();
        res.statusCode = 200; res.headers = { 'content-type': 'application/json', 'content-length': String(body.length) };
        res.rawHeaders = Object.entries(res.headers).flat(); res.complete = true;
        callback(res); if (!res.destroyed) res.end(body);
      });
      return req;
    };

    let barrierUsed = false, acknowledgementLost = false;
    const store = createStore({ SUPABASE_URL: target.origin, SUPABASE_SERVICE_ROLE_KEY: plan.serviceKey }, {
      fetchImpl: async (input, options = {}) => {
        const url = permitted(input), method = options.method ?? 'GET';
        const write = method === 'PATCH' ? JSON.parse(options.body) : null;
        const read = write?.state?.channelData?.parcel2go?.tracking?.reads?.find(row => row.requestId === plan.seed.config.requestId);
        const phase = read?.status === 'reserved' ? 'reserve' : read ? 'finish' : null;
        if (plan.barrier === phase && !barrierUsed) {
          barrierUsed = true;
          const wait = new Promise(resolve => { barrierRelease = resolve; });
          process.send({ type: 'barrier', phase, pid: process.pid, expectedRevision: url.searchParams.get('state->>_revision') });
          await wait;
        }
        const response = await nativeFetch(input, { ...options, redirect: 'error' });
        const text = await response.clone().text();
        let rows = null; try { const decoded = JSON.parse(text); if (Array.isArray(decoded)) rows = decoded.length; } catch {}
        traces.push({ method, path: url.pathname + url.search, status: response.status, rows, phase,
          requestBytes: Buffer.byteLength(options.body ?? ''), responseBytes: Buffer.byteLength(text) });
        if (!acknowledgementLost && response.ok && rows === 1
          && (plan.fault === 'reservation_ack_lost' && phase === 'reserve' || plan.fault === 'terminal_ack_lost' && phase === 'finish')) {
          acknowledgementLost = true;
          // Real HTTP committed and its body arrived. Simulate loss at the
          // consumer boundary; never fabricate a SQL or PostgREST success.
          throw Error('Synthetic lost acknowledgement');
        }
        return response;
      }
    });
    let result;
    if (plan.action === 'project') {
      const state = await store.get(plan.seed.workspaceId, { exactSnapshot: true });
      result = { projection: projectRetainedCarrierMemory(state, plan.seed.workspaceId, plan.seed.at), revision: state._revision };
    } else {
      const owner = trackingPostgrestOwner(plan.seed, store); mount = owner.mount;
      result = await owner.send(plan.action === 'status' ? undefined : owner.execute(plan.approved));
    }
    mount?.close(); clearTimeout(watchdog);
    process.send({ type: 'result', pid: process.pid, result, provider, traces, denied,
      externalProviderCalls: 0, realPostgrest: true }, () => process.exit(0));
  } catch (error) {
    mount?.close(); clearTimeout(watchdog);
    process.send({ type: 'fatal', pid: process.pid, code: error.code ?? 'QUALIFICATION_FAILED',
      message: 'Independent tracking qualification failed', provider, traces, denied }, () => process.exit(1));
  }
});
