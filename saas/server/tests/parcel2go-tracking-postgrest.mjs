/** Real primary-CAS qualification, using only disposable loopback services.
 * createStore -> prefix-only HTTP relay -> PostgREST 14.5 -> PostgreSQL 17.6.
 * Carrier HTTPS is intercepted in independent worker processes; no provider or
 * AI request is permitted. SQL is fixture setup, deliberate races and assertions.
 */
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID, createHash, createHmac } from 'node:crypto';
import { spawn, fork, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createStore } from '../lib/store.mjs';
import { trackingPostgrestSeed, trackingPostgrestOwner } from './parcel2go-tracking-postgrest-fixture.mjs';
import { KEY, CLIENT, SECRET_VALUE, TOKEN } from './parcel2go-sandbox-fixture.mjs';

assert.equal(Number(process.versions.node.split('.')[0]), 22, 'Use the existing Node 22 runtime');
assert.equal(process.env.TRACKING_ALLOW_DISPOSABLE_TEST_DB, '1');
for (const key of Object.keys(process.env)) assert.ok(!/^(SUPABASE_|PGRST_|PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|PGSERVICE|PGOPTIONS|DATABASE_URL$|NODE_OPTIONS$)/.test(key));
const database = new URL(process.env.TRACKING_TEST_DATABASE_URL);
assert.equal(database.protocol, 'postgres:'); assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.username, 'postgres'); assert.equal(database.password, '');
assert.equal(database.pathname, '/runvara_tracking_test'); assert.equal(database.search + database.hash, '');
assert.ok(Number(database.port) > 1024);
const binary = process.env.TRACKING_POSTGREST_BIN, evidenceDir = process.env.TRACKING_EVIDENCE_DIR;
assert.ok(binary?.startsWith('/')); assert.ok(evidenceDir?.startsWith('/'));
const { Client } = createRequire(new URL('./atomic-usage/package.json', import.meta.url))('pg');
const exec = promisify(execFile), nativeFetch = globalThis.fetch, nativeConnect = net.Socket.prototype.connect;
const allowedPorts = new Set([Number(database.port)]), denied = [], traces = [], cases = [], workers = [];
const authRole = 'runvara_tracking_' + randomUUID().replaceAll('-', '');
const authPassword = randomBytes(24).toString('hex'), jwtSecret = randomBytes(48).toString('hex');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwtBody = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 600 });
const serviceKey = jwtBody + '.' + createHmac('sha256', jwtSecret).update(jwtBody).digest('base64url');
const secretValues = [authPassword, jwtSecret, serviceKey, KEY, CLIENT, SECRET_VALUE, TOKEN];
const cleanLog = value => secretValues.reduce((text, secret) => text.replaceAll(secret, '[synthetic secret]'), String(value));
const ident = value => { assert.match(value, /^[a-z][a-z0-9_]*$/); return '"' + value + '"'; };
let admin, gateway, setupPromise, cleanupPromise, shuttingDown = false;
const running = () => assert.equal(shuttingDown, false, 'Disposable qualification is stopping');
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = first && typeof first === 'object' ? first : { port: first, host: args[1] };
  if (options.path || (options.host ?? options.hostname) !== '127.0.0.1' || !allowedPorts.has(Number(options.port))) {
    denied.push('non_loopback_socket'); throw Error('Qualification socket denied');
  }
  return nativeConnect.apply(this, args);
};
globalThis.fetch = (input, options) => {
  const target = new URL(input);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !allowedPorts.has(Number(target.port))) {
    denied.push('non_loopback_fetch'); throw Error('Qualification fetch denied');
  }
  return nativeFetch(input, options);
};
https.request = () => { denied.push('parent_provider_request'); throw Error('Parent qualification cannot call providers'); };

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const selected = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  allowedPorts.add(selected); return selected;
}
async function portClosed(selected) {
  if (!selected) return;
  await new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: selected }); socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); reject(Error('Disposable listener remains open')); });
    socket.once('timeout', () => { socket.destroy(); reject(Error('Listener cleanup unverified')); });
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
  });
}
async function startGateway() {
  const backendPort = await freePort(), target = new URL(database);
  target.username = authRole; target.password = authPassword;
  const child = spawn(binary, ['+RTS', '-N2', '-RTS'], { env: {
    PATH: '/usr/bin:/bin', PGRST_DB_URI: target.toString(), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon',
    PGRST_JWT_SECRET: jwtSecret, PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(backendPort),
    PGRST_DB_POOL: '2', PGRST_DB_POOL_ACQUISITION_TIMEOUT: '3', PGRST_DB_POOL_MAX_LIFETIME: '60',
    PGRST_DB_MAX_ROWS: '1000', PGRST_DB_CHANNEL_ENABLED: 'false', PGRST_LOG_LEVEL: 'error',
    PGRST_DB_PREPARED_STATEMENTS: 'true', PGRST_SERVER_TIMING_ENABLED: 'false'
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  gateway = { child, backendPort, relay: null, relayPort: null, log: '', exit: null };
  child.stdout.on('data', data => { gateway.log += data; }); child.stderr.on('data', data => { gateway.log += data; });
  child.once('error', error => { gateway.spawnError = error; }); child.once('exit', (code, signal) => { gateway.exit = { code, signal }; });
  let ready = false; const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    running(); if (gateway.spawnError) throw gateway.spawnError;
    if (gateway.exit) throw Error('PostgREST exited during readiness: ' + cleanLog(gateway.log));
    try {
      const response = await fetch(`http://127.0.0.1:${backendPort}/rpc/runvara_tracking_test_identity`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
        body: '{}', signal: AbortSignal.timeout(1000), redirect: 'error' });
      if (response.ok) {
        assert.deepEqual(await response.json(), { role: 'service_role', session: authRole, claimRole: 'service_role' }); ready = true; break;
      }
      await response.arrayBuffer();
    } catch (error) { if (error instanceof assert.AssertionError) throw error; }
    await delay(100);
  }
  assert.ok(ready, 'Bounded PostgREST readiness failed: ' + cleanLog(gateway.log));
  // This relay only removes the Supabase prefix. It never converts HTTP paths
  // to SQL and never replaces database responses, errors or row cardinalities.
  const relay = http.createServer((request, response) => {
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress) || !request.url.startsWith('/rest/v1/')) {
      response.writeHead(400); response.end(); return;
    }
    const upstream = http.request({ hostname: '127.0.0.1', port: backendPort, method: request.method,
      path: '/' + request.url.slice('/rest/v1/'.length), headers: request.rawHeaders, timeout: 10000 }, reply => {
      response.writeHead(reply.statusCode, reply.statusMessage, reply.rawHeaders); reply.pipe(response);
    });
    upstream.on('timeout', () => upstream.destroy(Error('Local gateway timeout')));
    upstream.on('error', () => response.destroy()); request.on('error', () => upstream.destroy()); request.pipe(upstream);
  });
  relay.requestTimeout = 12000; relay.headersTimeout = 5000; relay.keepAliveTimeout = 100;
  gateway.relay = relay;
  await new Promise((resolve, reject) => { relay.once('error', reject); relay.listen(0, '127.0.0.1', resolve); });
  gateway.relayPort = relay.address().port; allowedPorts.add(gateway.relayPort);
  gateway.origin = 'http://127.0.0.1:' + gateway.relayPort;
}
function realStore() {
  return createStore({ SUPABASE_URL: gateway.origin, SUPABASE_SERVICE_ROLE_KEY: serviceKey }, {
    fetchImpl: async (input, options = {}) => {
      running(); const url = new URL(input); assert.equal(url.origin, gateway.origin); assert.ok(url.pathname.startsWith('/rest/v1/'));
      const response = await fetch(input, { ...options, redirect: 'error' });
      const text = await response.clone().text(); let rows = null;
      try { const value = JSON.parse(text); if (Array.isArray(value)) rows = value.length; } catch {}
      traces.push({ method: options.method ?? 'GET', path: url.pathname + url.search, status: response.status, rows });
      return response;
    }
  });
}
async function setup() {
  await mkdir(evidenceDir, { recursive: true });
  assert.equal(createHash('sha256').update(await readFile(binary)).digest('hex'), '39ce04b0597c6b3c3eb4c5f34fe6ab590a2d0172616eeaccf1e4c659b822295a');
  assert.equal((await exec(binary, ['--version'], { env: { PATH: '/usr/bin:/bin' }, timeout: 3000 })).stdout.trim(), 'PostgREST 14.5');
  admin = new Client({ connectionString: database.toString(), ssl: false, connectionTimeoutMillis: 5000,
    statement_timeout: 15000, query_timeout: 18000, options: '-c log_min_error_statement=panic', application_name: 'runvara_tracking_synthetic_fixture' });
  await admin.connect(); assert.equal(admin.connection.stream.remoteAddress, '127.0.0.1');
  const info = (await admin.query("SELECT current_database() db,current_user role,current_setting('server_version_num')::int version,current_setting('listen_addresses') listen")).rows[0];
  assert.deepEqual(info, { db: 'runvara_tracking_test', role: 'postgres', version: 170006, listen: '127.0.0.1' });
  assert.equal((await admin.query("SELECT count(*)::int n FROM pg_class WHERE relnamespace='public'::regnamespace")).rows[0].n, 0);
  assert.deepEqual((await admin.query("SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')")).rows, []);
  await admin.query('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS');
  await admin.query(`CREATE ROLE ${ident(authRole)} NOINHERIT LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 6 PASSWORD '${authPassword}'`);
  await admin.query(`GRANT anon,authenticated,service_role TO ${ident(authRole)}; ALTER ROLE ${ident(authRole)} SET statement_timeout='8s'`);
  await admin.query('GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role');
  await admin.query(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  await admin.query(`CREATE FUNCTION public.runvara_tracking_test_identity() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
    AS $$ SELECT jsonb_build_object('role',current_user,'session',session_user,'claimRole',current_setting('request.jwt.claims',true)::jsonb->>'role') $$;
    REVOKE ALL ON FUNCTION public.runvara_tracking_test_identity() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.runvara_tracking_test_identity() TO service_role;`);
  await startGateway();
  await writeFile(evidenceDir + '/tracking-qualification-runtime.json', JSON.stringify({ node: process.versions.node, postgres: info.version,
    postgrest: '14.5', postgrestSha256: '39ce04b0597c6b3c3eb4c5f34fe6ab590a2d0172616eeaccf1e4c659b822295a',
    roleSwitchingVerified: true, syntheticLocalOnly: true, externalProviderCalls: 0,
    scope: 'Actual main-state CAS and read-only projections; carrier bytes are offline fixtures, not live operational evidence.' }, null, 2) + '\n');
}

function startWorker(seed, approved, extra) {
  running();
  const child = fork(new URL('./parcel2go-tracking-postgrest-worker.mjs', import.meta.url), [], {
    execPath: process.execPath, env: { PATH: dirname(process.execPath) + ':/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const worker = { child, messages: [], listeners: [], exit: null, log: '' }; workers.push(worker);
  child.stdout.on('data', value => { worker.log += value; }); child.stderr.on('data', value => { worker.log += value; });
  child.on('message', message => { worker.messages.push(message); for (const wake of worker.listeners.splice(0)) wake(); });
  child.once('error', error => { worker.spawnError = error; for (const wake of worker.listeners.splice(0)) wake(); });
  child.once('exit', (code, signal) => { worker.exit = { code, signal }; for (const wake of worker.listeners.splice(0)) wake(); });
  worker.take = async type => {
    const deadline = Date.now() + 20000;
    for (;;) {
      const found = worker.messages.findIndex(value => value.type === type || value.type === 'fatal');
      if (found !== -1) {
        const value = worker.messages.splice(found, 1)[0];
        assert.notEqual(value.type, 'fatal', cleanLog(JSON.stringify(value))); return value;
      }
      if (worker.spawnError) throw worker.spawnError;
      assert.equal(worker.exit, null, cleanLog('Worker exited before ' + type + ': ' + worker.log));
      assert.ok(Date.now() < deadline, 'Independent worker deadline exceeded');
      await Promise.race([new Promise(resolve => worker.listeners.push(resolve)), delay(100)]);
    }
  };
  worker.done = async () => {
    const value = await worker.take('result');
    const deadline = Date.now() + 5000;
    while (!worker.exit && Date.now() < deadline) await delay(10);
    assert.deepEqual(worker.exit, { code: 0, signal: null }, cleanLog(worker.log));
    assert.deepEqual(value.denied, []); assert.equal(value.externalProviderCalls, 0); assert.equal(value.realPostgrest, true);
    for (const trace of value.traces) assert.match(trace.path, /^\/rest\/v1\/saas_workspace_state\?/);
    return value;
  };
  worker.release = () => child.send({ type: 'release' });
  child.send({ type: 'start', plan: { origin: gateway.origin, serviceKey, seed, approved, ...extra } });
  return worker;
}
const stateFor = async seed => (await admin.query('SELECT state FROM public.saas_workspace_state WHERE workspace_id=$1', [seed.workspaceId])).rows[0].state;
const source = state => state.channelData?.parcel2go?.tracking;
async function seedApproved() {
  const seed = await trackingPostgrestSeed();
  await admin.query('DELETE FROM public.workspaces WHERE id=$1', [seed.workspaceId]);
  await admin.query('INSERT INTO public.workspaces(id,name,slug) VALUES($1,$1,$1)', [seed.workspaceId]);
  await admin.query('INSERT INTO public.saas_workspace_state(workspace_id,state) VALUES($1,$2)', [seed.workspaceId, seed.state]);
  const owner = trackingPostgrestOwner(seed, realStore());
  try {
    const initial = await owner.send(); assert.equal(initial.status, 200, JSON.stringify(initial.body));
    const prepared = await owner.send(owner.prepare(initial.body)); assert.equal(prepared.status, 200, JSON.stringify(prepared.body));
    const approved = await owner.send(owner.approve(prepared.body)); assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.status, 'approved'); assert.equal(approved.body.canExecute, true);
    return { seed, approved: approved.body, before: await stateFor(seed) };
  } finally { owner.mount.close(); }
}
async function normalizedTablesEmpty() {
  const tables = (await admin.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('workspaces','saas_workspace_state') ORDER BY tablename")).rows;
  for (const { tablename } of tables) assert.equal((await admin.query('SELECT count(*)::int n FROM public.' + ident(tablename))).rows[0].n, 0, tablename + ' unexpectedly changed');
}
async function savedProjection(seed, approved, expected) {
  const worker = startWorker(seed, approved, { action: 'project' }), out = await worker.done();
  assert.deepEqual(out.provider, []); assert.ok(out.traces.length > 0); assert.ok(out.traces.every(row => row.method === 'GET'));
  assert.equal(out.result.projection.executionAllowed, false); assert.equal(out.result.projection.externalWrites, false);
  assert.equal(out.result.projection.observations.length, 1, JSON.stringify(out.result.projection));
  for (const [key, value] of Object.entries(expected)) assert.equal(out.result.projection.observations[0][key], value);
  return out;
}
async function restartDenied(seed, approved) {
  const worker = startWorker(seed, approved, { action: 'execute' }), out = await worker.done();
  assert.equal(out.result.status, 409, JSON.stringify(out.result.body)); assert.deepEqual(out.provider, []);
  assert.ok(out.traces.every(row => row.method === 'GET')); return out;
}
const unchangedRoots = (before, after) => {
  for (const key of ['orders', 'connections', 'users', 'products', 'autopilot', 'agentOps', 'workRecords', 'approvals']) assert.deepEqual(after[key], before[key], key);
};

before(() => { setupPromise = setup(); return setupPromise; }, { timeout: 30000 });

test('two independent processes compete at the actual primary reservation CAS; only one may read', { timeout: 30000 }, async () => {
  const { seed, approved, before } = await seedApproved();
  const first = startWorker(seed, approved, { action: 'execute', barrier: 'reserve' });
  const second = startWorker(seed, approved, { action: 'execute', barrier: 'reserve' });
  const barriers = await Promise.all([first.take('barrier'), second.take('barrier')]);
  assert.notEqual(barriers[0].pid, barriers[1].pid);
  for (const barrier of barriers) assert.equal(barrier.expectedRevision, 'eq.' + before._revision);
  first.release(); second.release();
  const results = await Promise.all([first.done(), second.done()]);
  assert.deepEqual(results.map(row => row.result.status).sort(), [200, 409], JSON.stringify(results.map(row => row.result)));
  const writes = results.flatMap(row => row.traces).filter(row => row.phase === 'reserve');
  assert.equal(writes.length, 2); assert.deepEqual(writes.map(row => row.rows).sort(), [0, 1]);
  assert.ok(writes.every(row => row.method === 'PATCH' && row.status === 200));
  const fakeCalls = results.flatMap(row => row.provider); assert.deepEqual(fakeCalls.map(row => row.operation).sort(), ['token', 'tracking']);
  const after = await stateFor(seed); assert.equal(source(after).reads.length, 1); assert.equal(source(after).reads[0].status, 'completed');
  unchangedRoots(before, after); await normalizedTablesEmpty();
  const projected = await savedProjection(seed, approved, { status: 'current', handoverSupported: true });
  cases.push({ name: 'two-process-primary-cas', pids: barriers.map(row => row.pid), expectedRevision: before._revision,
    actualReservationRows: writes.map(row => row.rows), fakeProviderCalls: fakeCalls, results, projection: projected });
});

test('lost reservation acknowledgement stays consumed across process restart and performs no provider request', { timeout: 30000 }, async () => {
  const { seed, approved, before } = await seedApproved();
  const out = await startWorker(seed, approved, { action: 'execute', fault: 'reservation_ack_lost' }).done();
  assert.equal(out.result.status, 409, JSON.stringify(out.result.body)); assert.deepEqual(out.provider, []);
  const reserved = out.traces.filter(row => row.phase === 'reserve'); assert.equal(reserved.length, 1); assert.equal(reserved[0].rows, 1);
  const after = await stateFor(seed); assert.equal(source(after).reads[0].status, 'reserved'); unchangedRoots(before, after);
  const restart = await restartDenied(seed, approved), projection = await savedProjection(seed, approved, { status: 'unavailable', reason: 'attempt_indeterminate' });
  await normalizedTablesEmpty(); cases.push({ name: 'reservation-acknowledgement-lost', result: out, restart, projection });
});

test('terminal primary CAS failure leaves the durable reservation consumed and cannot promote memory', { timeout: 30000 }, async () => {
  const { seed, approved, before } = await seedApproved();
  const worker = startWorker(seed, approved, { action: 'execute', barrier: 'finish' });
  const barrier = await worker.take('barrier'), concurrentlyRevised = randomUUID();
  const reserved = await stateFor(seed); assert.equal(source(reserved).reads[0].status, 'reserved');
  assert.equal(barrier.expectedRevision, 'eq.' + reserved._revision);
  await admin.query("UPDATE public.saas_workspace_state SET state=jsonb_set(state,'{_revision}',to_jsonb($2::text)) WHERE workspace_id=$1", [seed.workspaceId, concurrentlyRevised]);
  worker.release(); const out = await worker.done();
  assert.equal(out.result.status, 409, JSON.stringify(out.result.body)); assert.deepEqual(out.provider.map(row => row.operation), ['token', 'tracking']);
  const terminal = out.traces.filter(row => row.phase === 'finish'); assert.equal(terminal.length, 1); assert.equal(terminal[0].rows, 0);
  const after = await stateFor(seed); assert.equal(after._revision, concurrentlyRevised); assert.equal(source(after).reads[0].status, 'reserved'); unchangedRoots(before, after);
  const restart = await restartDenied(seed, approved), projection = await savedProjection(seed, approved, { status: 'unavailable', reason: 'attempt_indeterminate' });
  await normalizedTablesEmpty(); cases.push({ name: 'terminal-primary-cas-conflict', result: out, restart, projection });
});

test('lost terminal acknowledgement reconciles the saved receipt with reads only and survives restart', { timeout: 30000 }, async () => {
  const { seed, approved, before } = await seedApproved();
  const out = await startWorker(seed, approved, { action: 'execute', fault: 'terminal_ack_lost' }).done();
  assert.equal(out.result.status, 200, JSON.stringify(out.result.body)); assert.equal(out.result.body.status, 'completed');
  assert.deepEqual(out.provider.map(row => row.operation), ['token', 'tracking']);
  const writes = out.traces.filter(row => row.method === 'PATCH'); assert.equal(writes.length, 2); assert.ok(writes.every(row => row.rows === 1));
  const finalWrite = out.traces.findLastIndex(row => row.method === 'PATCH'); assert.ok(out.traces.slice(finalWrite + 1).length > 0);
  assert.ok(out.traces.slice(finalWrite + 1).every(row => row.method === 'GET'));
  const after = await stateFor(seed); assert.equal(source(after).reads[0].status, 'completed'); unchangedRoots(before, after);
  const restart = await restartDenied(seed, approved), projection = await savedProjection(seed, approved, { status: 'current', handoverSupported: true });
  await normalizedTablesEmpty(); cases.push({ name: 'terminal-acknowledgement-lost', result: out, restart, projection });
});

const watchdog = setTimeout(() => process.kill(process.pid, 'SIGTERM'), 150000); watchdog.unref();
async function cleanupAll() {
  if (cleanupPromise) return cleanupPromise;
  shuttingDown = true;
  cleanupPromise = (async () => {
    clearTimeout(watchdog); try { await setupPromise; } catch {}
    const errors = [], cleanup = { workerProcesses: [], relayClosed: false, postgrestClosed: false, authenticatorSessionsClosed: false };
    for (const worker of workers) {
      try {
        if (!worker.exit) worker.child.kill('SIGTERM');
        let deadline = Date.now() + 2000; while (!worker.exit && Date.now() < deadline) await delay(10);
        if (!worker.exit) { worker.child.kill('SIGKILL'); deadline = Date.now() + 1000; while (!worker.exit && Date.now() < deadline) await delay(10); }
        assert.ok(worker.exit, 'Worker cleanup unverified'); cleanup.workerProcesses.push({ pid: worker.child.pid, exited: true });
        assert.equal(cleanLog(worker.log), worker.log, 'Worker log unexpectedly contained a synthetic secret');
      } catch (error) { errors.push(cleanLog(error.message)); }
    }
    if (gateway) {
      try {
        if (gateway.relay) { gateway.relay.closeAllConnections(); await new Promise(resolve => gateway.relay.close(resolve)); await portClosed(gateway.relayPort); }
        cleanup.relayClosed = true;
      } catch (error) { errors.push(cleanLog(error.message)); }
      try {
        if (!gateway.exit) gateway.child.kill('SIGTERM');
        let deadline = Date.now() + 5000; while (!gateway.exit && Date.now() < deadline) await delay(20);
        if (!gateway.exit) { gateway.child.kill('SIGKILL'); deadline = Date.now() + 2000; while (!gateway.exit && Date.now() < deadline) await delay(20); }
        assert.ok(gateway.exit, 'PostgREST cleanup unverified'); await portClosed(gateway.backendPort); cleanup.postgrestClosed = true;
      } catch (error) { errors.push(cleanLog(error.message)); }
      await writeFile(evidenceDir + '/postgrest-server.log', cleanLog(gateway.log));
    }
    if (admin) {
      try {
        assert.equal((await admin.query('SELECT count(*)::int n FROM pg_stat_activity WHERE usename=$1', [authRole])).rows[0].n, 0);
        cleanup.authenticatorSessionsClosed = true;
      } catch (error) { errors.push(cleanLog(error.message)); }
      try { await admin.end(); } catch (error) { errors.push(cleanLog(error.message)); }
    }
    const evidence = { cases, setupTraces: traces, denied, externalProviderCalls: 0, aiRequests: 0 };
    const encoded = JSON.stringify(evidence, null, 2); assert.equal(cleanLog(encoded), encoded, 'Evidence contained a synthetic secret');
    await writeFile(evidenceDir + '/tracking-postgrest-evidence.json', encoded + '\n');
    await writeFile(evidenceDir + '/tracking-process-cleanup.json', JSON.stringify({ ...cleanup, errors }, null, 2) + '\n');
    assert.deepEqual(denied, []); assert.deepEqual(errors, [], 'Disposable process cleanup failed');
  })();
  return cleanupPromise;
}
after(() => cleanupAll(), { timeout: 20000 });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { cleanupAll().then(() => process.exit(128 + (signal === 'SIGINT' ? 2 : 15)), () => process.exit(99)); });
