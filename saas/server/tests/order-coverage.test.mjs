import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStore, seedWorkspaceState} from '../lib/store.mjs';
import {assessOrderCoverage} from '../lib/order-coverage.mjs';
import {collectFindings, readFindings, prepareFindings} from '../lib/improvement-findings.mjs';
import {createImprovementQueue} from '../lib/improvement-queue.mjs';
import {retainedOrder} from './business-memory-fixtures.mjs';
import {dispatchFixture} from './improvement-evidence-fixtures.mjs';

const now = Date.UTC(2026,11,13,12);
const day = 86400000;
const w = 'synthetic-coverage';
const shop = 'sample-store.myshopify.com';
const iso = ms => new Date(ms).toISOString();
const syntheticId = (index, workspaceId = w) => createHash('sha256').update(JSON.stringify([workspaceId, index])).digest('hex');

function sampleRow(index, workspaceId = w) {
  return {externalId:syntheticId(index, workspaceId), createdAt:iso(now - 2 * day),
    updatedAt:iso(now - 8000), cancelled:index === 1, test:index === 1, paid:index !== 1,
    fulfilled:index !== 1, inTransit:index === 2};
}

function sample(workspaceId = w, shopDomain = shop) {
  const orders = [0, 1, 2].map(index => sampleRow(index, workspaceId));
  return {workspace:{id:workspaceId}, connections:[{provider:'shopify', status:'connected',
    workspaceId, metadata:{shopDomain}}], workRecords:[],
    orders:[retainedOrder(orders[0].externalId, {createdAt:orders[0].createdAt, updatedAt:orders[0].updatedAt,
      customerEmail:'private-probe@example.test', raw:{title:'PRIVATE-PROBE'}})],
    orderComparison:{schema:'order-comparison/v1', workspaceId, shopDomain, observedAt:now - 500,
      retainedAt:now - 1000, complete:true, orders}};
}

const assess = state => assessOrderCoverage(state, w, now);
const project = state => assess(state).finding;
const select = ({id,version}) => ({id,version});

test('one redacted finding for a scoped difference, with overlapping status groups and no action', () => {
  const state = sample(), before = structuredClone(state);
  const {finding, ...counts} = assess(state);
  assert.deepEqual(counts, {status:'current', seen:3, retained:1, missing:2,
    cancelledMissing:1, transitMissing:1, testMissing:1, capturedMissing:0, zeroCancelledMissing:0});
  assert.equal(finding.evidence.schema, 'shopify-coverage-evidence/v1');
  assert.match(finding.evidence.basisDigest, /^[a-f0-9]{64}$/);
  assert.match(finding.evidence.findingId, /^[a-f0-9]{64}$/);
  assert.equal('count' in finding.evidence || 'records' in finding.evidence, false);
  assert.match(finding.brief, /cause is unknown/i);
  const output = JSON.stringify(finding);
  for (const value of ['PRIVATE-PROBE', 'private-probe', shop, ...state.orderComparison.orders.map(row => row.externalId)])
    assert.equal(output.includes(value), false);
  assert.deepEqual(collectFindings(w,state,now), [finding]);
  assert.deepEqual(state, before);
  state.orderComparison.orders = state.orderComparison.orders.slice(0,1);
  assert.equal(assess(state).status, 'current');
  assert.equal(project(state), null);
  state.orderComparison.orders = [];
  state.orders = [];
  assert.equal(assess(state).status, 'current');
  assert.equal(project(state), null);
  delete state.orderComparison;
  assert.equal(assess(state).status, 'not_supplied');
});

test('recorded payment signals are optional, strictly consistent and counted for missing rows only', () => {
  const s = sample();
  const [retained, zero, captured] = s.orderComparison.orders;
  const original = project(s).evidence.basisDigest;
  captured.transactionSignal = 'unverified';
  assert.equal(project(s).evidence.basisDigest, original);
  retained.transactionSignal = 'non_test_positive_capture';
  zero.transactionSignal = 'cancelled_zero_no_transactions';
  captured.transactionSignal = 'non_test_positive_capture';
  const outcome = assess(s);
  assert.equal(outcome.capturedMissing,1);
  assert.equal(outcome.zeroCancelledMissing,1);
  assert.equal(outcome.finding.evidence.capturedMissing,1);
  assert.equal(outcome.finding.evidence.zeroCancelledMissing,1);
  assert.notEqual(outcome.finding.evidence.basisDigest,original);
  assert.match(outcome.finding.brief,/Recorded payment signals only/);
  assert.match(outcome.finding.brief,/cannot establish settlement, refunds or carrier handover/);
  for (const change of [{test:true}, {cancelled:true}, {paid:false}, {transactionSignal:null},
    {transactionSignal:undefined}, {transactionSignal:'settled'}, {transactionSignal:'cancelled_zero_no_transactions'}]) {
    const altered = structuredClone(s);
    Object.assign(altered.orderComparison.orders[2],change);
    assert.equal(assess(altered).status,'unavailable');
  }
});

test('reject partial, foreign, ambiguous, malformed, duplicate, oversized and future evidence as a whole', () => {
  const change = [
    s => { s.tenantId = 'another'; },
    s => { s.workspace.workspaceId = 'another'; },
    s => { s.connections[0].workspaceId = 'another'; },
    s => { s.connections[0].metadata.tenantId = 'another'; },
    s => { s.connections[0].metadata.workspace = {id:w, tenantId:'another'}; },
    s => { s.connections[0].metadata.shopDomain = 'other.myshopify.com'; },
    s => { s.connections[0].metadata.shopDomain = s.orderComparison.shopDomain = 'bad.example'; },
    s => { s.connections[0].status = 'disconnected'; },
    s => { s.connections.push(structuredClone(s.connections[0])); },
    s => { delete s.connections; },
    s => { s.orderComparison.workspaceId = 'another'; },
    s => { s.orderComparison.schema = 'other'; },
    s => { s.orderComparison.complete = false; },
    s => { s.orderComparison.complete = 'true'; },
    s => { s.orderComparison.orders[0].customer = 'PRIVATE'; },
    s => { s.orderComparison.orders[1].externalId = 'raw-token'; },
    s => { s.orderComparison.orders[1].externalId = syntheticId(1).toUpperCase(); },
    s => { s.orderComparison.orders[2].tenantId = 'another'; },
    s => { s.orderComparison.orders[2].updatedAt = iso(now); },
    s => { s.orderComparison.orders[2].createdAt = '2026-02-30T00:00:00Z'; },
    s => { s.orderComparison.orders[2].createdAt = iso(now - 1000); },
    s => { s.orderComparison.orders[2].paid = 1; },
    s => { delete s.orderComparison.orders[2].test; },
    s => { s.orderComparison.observedAt = now+1; },
    s => { s.orderComparison.retainedAt = now+1; },
    s => { s.orderComparison.retainedAt = String(now); },
    s => { s.orderComparison.orders.push(structuredClone(s.orderComparison.orders[1])); },
    s => { s.orderComparison.orders = Array.from({length:101}, (_,i) => sampleRow(i)); },
    s => { s.orders.push(structuredClone(s.orders[0])); },
    s => { s.orders.push({...s.orders[0], financialStatus:'REFUNDED'}); },
    s => { s.orders.push({...s.orders[0], externalId:syntheticId(1)}); },
    s => { s.orders[0].externalId = syntheticId(99); },
    s => { delete s.orders[0].externalId; },
    s => { s.orders[0].tenantId = 'another'; },
    s => { s.orders[0].shopDomain = 'other.myshopify.com'; },
    s => { s.orders[0].lineItems[0].tenantId = 'another'; },
    s => { s.orders[0].sourceReadRef = 'bad'; },
    s => { s.orders[0].lineItems = []; },
    s => { s.orders[0].updatedAt = iso(now); },
    s => { s.orders = Array.from({length:101}, () => s.orders[0]); },
    s => { delete s.orders; }
  ];
  for (const edit of change) {
    const s = sample();
    edit(s);
    assert.equal(assess(s).status, 'unavailable', String(edit));
    assert.equal(project(s), null);
    assert.deepEqual(collectFindings(w, s, now), []);
  }
  assert.equal(assessOrderCoverage(sample(), 'another', now).status, 'unavailable');
});

test('stable shop-specific identity and deterministic version bind every relevant change, including unchanged totals', () => {
  const original = project(sample()).evidence;
  const s = sample();
  s.orderComparison.orders.reverse();
  s.orders[0].customerEmail = 'DIFFERENT@example.test';
  assert.deepEqual(project(s).evidence, original);
  for (const edit of [
    s => { s.orderComparison.observedAt++; },
    s => { s.orderComparison.retainedAt++; },
    s => { s.orderComparison.orders[1].externalId = syntheticId(9); },
    s => { s.orderComparison.orders[2].updatedAt = iso(now - 4000); },
    s => { s.orders[0].financialStatus = 'PENDING'; },
    s => { s.orders[0].id = 'changed-private-local-id'; },
    s => { s.orders[0].currentTotal = '0'; },
    ...['cancelled','test','paid','fulfilled','inTransit'].map(name => s => { s.orderComparison.orders[0][name] = !s.orderComparison.orders[0][name]; })
  ]) {
    const state = sample();
    edit(state);
    const changed = project(state).evidence;
    assert.equal(changed.findingId,original.findingId);
    assert.notEqual(changed.basisDigest,original.basisDigest);
  }
  assert.notEqual(project(sample(w,'different.myshopify.com')).evidence.findingId,original.findingId);
  assert.notEqual(assessOrderCoverage(sample('other'),'other',now).finding.evidence.findingId,original.findingId);
});

test('all 100 scoped rows are checked and switching evidence away and back cannot revive approval', async t => {
  t.mock.timers.enable({apis:['Date'], now});
  const state = sample();
  state.orderComparison.orders = Array.from({length:100}, (_,i) => sampleRow(i));
  assert.equal(assess(state).missing,99);
  state.orderComparison.orders[99].updatedAt = iso(now+1);
  assert.equal(project(state),null);
  state.orderComparison.orders[99] = sampleRow(99);
  const dir = await mkdtemp(join(tmpdir(),'synthetic-coverage-switch-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const store = createStore({NODE_ENV:'test', SAAS_STATE_FILE:join(dir,'state.json')});
  const original = Object.assign(seedWorkspaceState({}, {workspaceId:w, email:'test@example.test'}), state);
  await store.save(w,original);
  const queue = createImprovementQueue({store});
  const session = {workspaceId:w, userId:original.users[0].id, sessionVersion:1};
  const [before] = (await queue.read(session)).items;
  await queue.decide(session,'review',select(before));
  await queue.decide(session,'approve',select(before));
  const changed = await store.get(w);
  delete changed.orderComparison;
  await store.save(w,changed);
  changed.orderComparison = state.orderComparison;
  await store.save(w,changed);
  const [after] = (await queue.read(session)).items;
  assert.equal(after.evidence.basisDigest,before.evidence.basisDigest);
  assert.equal(after.status,'open');
  assert.equal(after.generation,before.generation + 1);
  assert.notEqual(after.version,before.version);
});

test('cache cannot promote future reopenings or retain missing orders beyond either observation window', () => {
  const state = dispatchFixture(w), history = state.workRecords[0].history;
  const last = Date.parse(history.at(-1).at);
  state.improvementFindings = prepareFindings(w,state);
  assert.equal(readFindings(w,state,last).length,1);
  assert.deepEqual(readFindings(w,state,last-1),[]);
  assert.deepEqual(collectFindings(w,state,last-1),[]);
  assert.equal(readFindings(w,state,last).length,1);
  const future = sample();
  future.workRecords = state.workRecords;
  future.improvementFindings = {schema:'dispatch-improvement-findings/v1', workspaceId:w, items:[]};
  for (const key of ['observedAt','retainedAt']) {
    const s = structuredClone(future);
    s.orderComparison[key] = now - 3000;
    const expires = s.orderComparison[key] + day;
    s.improvementFindings.items = readFindings(w,s,expires);
    assert.equal(s.improvementFindings.items.length,2);
    assert.equal(assessOrderCoverage(s,w,expires+1).status,'stale');
    assert.deepEqual(readFindings(w,s,expires+1),[s.improvementFindings.items[0]]);
  }
});

test('owner approval is exact, survives equal replay and becomes unusable after evidence changes or expiry', async t => {
  t.mock.timers.enable({apis:['Date'], now});
  const dir = await mkdtemp(join(tmpdir(),'synthetic-coverage-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const env = {NODE_ENV:'test', SAAS_STATE_FILE:join(dir,'state.json')};
  const store = createStore(env);
  const state = seedWorkspaceState({}, {workspaceId:w, email:'owner@example.test', passwordHash:'synthetic'});
  Object.assign(state,sample());
  await store.save(w,state);
  const session = {workspaceId:w, userId:state.users[0].id, sessionVersion:1};
  const queue = createImprovementQueue({store});
  const read = async () => (await queue.read(session)).items;
  const [initial] = await read();
  const approve = async item => {
    await queue.decide(session,'review',select(item));
    await queue.decide(session,'approve',select(item));
  };
  await approve(initial);
  const prior = await store.get(w);
  prior.orderComparison.orders.reverse();
  prior.improvementFindings.items[0].brief = 'FORGED';
  await store.save(w,prior);
  const [same] = await read();
  assert.equal(same.status, 'approved');
  assert.equal(same.version, initial.version);
  assert.equal(same.brief, initial.brief);
  const changed = await store.get(w);
  changed.orderComparison.orders[0].transactionSignal = 'non_test_positive_capture';
  await store.save(w,changed);
  const [next] = await read();
  assert.equal(next.status,'open');
  assert.equal(next.evidence.capturedMissing,1);
  assert.equal(next.evidence.missing,initial.evidence.missing);
  assert.notEqual(next.version, initial.version);
  await assert.rejects(queue.decide(session,'approve',select(initial)), {status:409});
  await approve(next);
  t.mock.timers.tick(day);
  assert.deepEqual(await read(), []);
  assert.deepEqual(await read(), []);
  await assert.rejects(queue.decide(session,'approve',select(next)), {status:409});
  const saved = await store.get(w);
  assert.deepEqual(saved.improvementReviewAudit.events.map(e => e.action),
    ['review','approve','invalidated','review','approve','invalidated']);
  assert.deepEqual(saved.workRecords, []);
  assert.deepEqual(saved.orders,state.orders);
});
