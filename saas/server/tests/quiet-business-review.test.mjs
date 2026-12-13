import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {quietBusinessReview} from '../lib/quiet-business-review.mjs';
import {RUNTIME_RENEWAL_CONNECTION as id, RUNTIME_RENEWAL_WORKSPACE as workspaceId,
  RUNTIME_RENEWAL_DOMAIN as shopDomain} from '../lib/shopify-renewal-runtime-permit.mjs';
import {prepareShopifyOrderRead, stageShopifyOrderRead} from '../lib/shopify-order-source.mjs';
import {collectFindings, FINDINGS_SCHEMA} from '../lib/improvement-findings.mjs';
import {assessOrderCoverage} from '../lib/order-coverage.mjs';
import {retainedOrder, memoryFixtures} from './business-memory-fixtures.mjs';
import {dispatchFixture} from './improvement-evidence-fixtures.mjs';

const now = Date.UTC(2026,11,13,14), day = 86400000, iso = ms => new Date(ms).toISOString();
const hash = value => createHash('sha256').update(value).digest('hex');
function fixture() {
  const user = {id:'private-owner', role:'owner', active:true, sessionVersion:2, passwordChangeRequired:false};
  const session = {workspaceId, sub:user.id, role:user.role, sessionVersion:user.sessionVersion, exp:now/1000 + 3600};
  const state = {users:[user], workspace:{id:workspaceId}, workRecords:[],
    orders:[retainedOrder('private-order', {customerEmail:'private@example.test', raw:'PRIVATE'})],
    connections:[{id, provider:'shopify', status:'connected', metadata:{shopDomain}, encryptedCredentials:'PRIVATE'}]};
  return {state, user, session};
}
function addRead(state, finishedAt = now - 60000, count = 1, domain = shopDomain) {
  const rows = Array.from({length:count}, (_,i) => retainedOrder('private-read-' + finishedAt + '-' + i, {tax:null, refunds:null}));
  const read = prepareShopifyOrderRead({workspaceId, domain}, rows,
    [{rows:count, hasNextPage:false, cursorDigest:null, apiVersion:'2026-07'}], {
      query:'created_at:>=2026-12-01', startedAt:iso(finishedAt-1000), finishedAt:iso(finishedAt),
      legacyBytes:Buffer.byteLength(JSON.stringify(rows))});
  const prior = structuredClone(state);
  state.orders.push(...read.orders);
  stageShopifyOrderRead(state, read, prior);
  return read.ref;
}
function projection(auth) {
  const before = structuredClone(auth);
  const view = quietBusinessReview(auth, now);
  assert.deepEqual(auth, before);
  assert.ok(view);
  assert.deepEqual(quietBusinessReview(auth, now), view);
  assert.equal(view.schema, 'owner-reasoning/v1');
  assert.equal(view.mode, 'review_only');
  assert.equal(view.asOf, now);
  assert.equal(view.coverage, 'partial');
  assert.equal(view.executionAllowed, false);
  assert.equal(view.externalWrites, false);
  assert.equal(view.metrics.completed, 0);
  assert.equal(view.metrics.coverageFindings, 0);
  assert.equal(view.headline, view.checks[0].title);
  assert.equal(view.checks[0].code, 'retained_orders');
  assert.match(view.checks[0].reason, /incomplete.*cannot verify payment or carrier handover/i);
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE|@|SAMPLE|GBP|PAID|FULFILLED|myshopify|conn_|packsmart|sor[123]:|[a-f0-9]{64}|dispatch-fixture|business memory|improvement queue|order_gap|orders_match/i);
  return view;
}

test('quiet owner sees the retained Shopify subset and verified read time, never a fabricated dispatch job or a complete comparison', () => {
  const auth = fixture(), {state} = auth;
  state.orders = Array.from({length:60}, (_,i) => ({id:'private-ebay-' + i, provider:'ebay'}));
  state.orders.push(...Array.from({length:4}, (_,i) => retainedOrder('private-legacy-' + i)));
  state.workRecords = Array.from({length:100}, (_,i) => ({id:'private-' + i, source:'sync', status:'COMPLETED'}));
  state.connections.push({id:'other', provider:'ebay', status:'connected'});
  addRead(state);
  const first = projection(auth);
  assert.deepEqual(first.source, {retained:5, lastReadAt:iso(now-60000), dispatchJobs:0});
  assert.deepEqual(first.checks.map(x => x.code), ['retained_orders','dispatch_unknown']);
  assert.equal(first.metrics.openActions, 5);
  assert.equal(first.metrics.dispatchFindings, 0);
  assert.match(first.checks[0].observation, /5 Shopify orders.*within 24 hours/);
  addRead(state, now-1000, 3);
  const later = projection(auth);
  assert.deepEqual(later.source, {retained:8, lastReadAt:iso(now-1000), dispatchJobs:0});
  assert.equal(later.metrics.openActions, 8);
  assert.equal(Object.hasOwn(state,'businessMemory'), false);
});

test('unknown, failed and stale order reads are explicit, never inferred from sync activity or the display clock', () => {
  const auth = fixture(), {state} = auth;
  state.integrationStatus = {shopify:{lastSyncAt:iso(now), orderReadAttempt:{status:'complete', at:iso(now)}}};
  let view = projection(auth);
  assert.equal(view.source.lastReadAt, null);
  assert.match(view.checks[0].observation, /unverified/);
  addRead(state, now-day);
  view = projection(auth);
  assert.equal(view.source.lastReadAt, iso(now-day));
  assert.match(view.checks[0].observation, /at least 24 hours ago/);
  addRead(state);
  state.integrationStatus.shopify.orderReadAttempt.status = 'incomplete';
  assert.match(projection(auth).checks[0].observation, /needs attention/);
  delete state.channelData.shopify.orderReads.manifests[state.channelData.shopify.orderReads.lastSuccess];
  assert.equal(projection(auth).source.lastReadAt, null);
  state.orders = [];
  view = projection(auth);
  assert.equal(view.source.retained, 0);
  assert.equal(view.source.lastReadAt, null);
  assert.equal(view.metrics.openActions, 0);
});

test('stored comparisons and rehearsal receipts cannot supply independent order, settlement or carrier evidence', () => {
  const auth = fixture(), {state} = auth;
  state.orders[0].externalId = 'a'.repeat(64);
  const before = projection(auth);
  const {createdAt, updatedAt} = state.orders[0];
  state.orderComparison = {schema:'order-comparison/v1', workspaceId, shopDomain, observedAt:now, retainedAt:now,
    complete:true, orders:['a','b'].map(key => ({externalId:key.repeat(64), createdAt, updatedAt, cancelled:false,
      test:false, paid:true, fulfilled:true, inTransit:true, transactionSignal:'non_test_positive_capture'}))};
  assert.equal(assessOrderCoverage(state, workspaceId, now).missing, 1);
  const {paid,promise,label,labelNew,scan} = memoryFixtures(workspaceId, now);
  state.businessMemory = {schema:'runvara-business-memory/v1', entries:[paid,promise,label,labelNew,scan]};
  assert.deepEqual(projection(auth), before);
});

test('real dispatch history and current decisions survive, changed evidence removes the prior decision without writing back', () => {
  const auth = fixture(), {state} = auth;
  state.workRecords = dispatchFixture(workspaceId).workRecords;
  const items = collectFindings(workspaceId, state, now), {evidence,brief} = items[0];
  state.improvementFindings = {schema:FINDINGS_SCHEMA, workspaceId, items};
  const schema = 'runvara-improvement-review/v1', id = evidence.findingId;
  const evidenceDigest = evidence.basisDigest, briefDigest = hash(brief), generation = 0;
  const version = hash(JSON.stringify([schema,workspaceId,id,evidenceDigest,briefDigest,generation]));
  const event = {workspaceId, id, version, generation, evidenceDigest, briefDigest,
    actorUserId:auth.user.id, sessionVersion:auth.session.sessionVersion};
  state.improvementReviewAudit = {schema, events:[{...event, action:'review', at:now-2},
    {...event, action:'approve', approvedBrief:brief, at:now-1}]};
  const view = projection(auth);
  assert.equal(view.source.dispatchJobs, 1);
  assert.equal(view.metrics.dispatchFindings, 1);
  assert.equal(view.metrics.approved, 1);
  assert.deepEqual(view.checks.map(x=>x.code), ['retained_orders','reopened','improvement_review']);
  state.workRecords = dispatchFixture(workspaceId,3).workRecords;
  const changed = projection(auth);
  assert.equal(changed.metrics.approved, 0);
  assert.equal(changed.metrics.dispatchFindings, 1);
});

test('owner, session, connection and workspace must match the exact authorised snapshot', () => {
  for (const mutate of [
    a => a.session.workspaceId = a.state.workspace.id = 'other',
    a => a.session.tenantId = 'other',
    a => a.session.role = 'admin',
    a => a.user.role = 'admin',
    a => a.user.active = false,
    a => a.user.passwordChangeRequired = true,
    a => a.session.exp = now/1000,
    a => a.session.iat = now/1000 + 1,
    a => a.session.sessionVersion++,
    a => a.session.sub = 'other',
    a => a.user = {...a.user},
    a => a.state.users.push({...a.user}),
    a => a.state.users.push({...a.user, id:'other'}),
    a => a.state.connections = [],
    a => a.state.connections.push({...a.state.connections[0], id:'other'}),
    a => a.state.connections.push({provider:'ebay', id}),
    a => a.state.connections[0].id = 'other',
    a => a.state.connections[0].metadata.shopDomain = 'other.myshopify.com',
    a => a.state.connections[0].metadata.workspace_id = 'other',
    a => a.state.connections[0].status = 'disconnected',
    a => a.state.connectionSettings = {shopify:{disconnected:true}},
    a => a.state.orders[0].lineItems[0].tenantId = 'other',
    a => a.state.orders.push({provider:'ebay', workspaceId:'other'}),
    a => a.state.orders[0].shopDomain = 'other.myshopify.com'
  ]) {
    const auth = fixture();
    mutate(auth);
    assert.equal(quietBusinessReview(auth, now), null, String(mutate));
  }
  assert.equal(quietBusinessReview(null, now), null);
  assert.equal(quietBusinessReview(fixture(), NaN), null);
});

test('malformed, ambiguous, foreign, excessive or future evidence fails closed', () => {
  for (const mutate of [
    s => delete s.orders,
    s => s.orders.push({...s.orders[0]}),
    s => s.orders.push(retainedOrder('other', {externalId:s.orders[0].externalId})),
    s => s.orders = Array.from({length:101}, (_,i) => retainedOrder(String(i))),
    s => s.orders[0].createdAt = iso(now+1),
    s => s.orders[0].updatedAt = iso(now+1),
    s => s.orders[0].cancelledAt = '2026-02-31T00:00:00Z',
    s => s.orders[0].lineItems = [],
    s => s.orders[0].sourceReadRef = 'bad',
    s => addRead(s, now+1),
    s => addRead(s, now-1, 1, 'other.myshopify.com'),
    s => {const ref = addRead(s); s.channelData.shopify.orderReads.manifests[ref].finishedAt = iso(now);},
    s => {const ref = addRead(s); addRead(s, now-1); s.channelData.shopify.orderReads.lastSuccess = ref;},
    s => s.improvementReviewAudit = {},
    s => s.workRecords.push({...s.workRecords[0]}),
    s => s.workRecords[0].history = [],
    s => s.workRecords[0].history.at(-1).at = iso(now+1),
    s => s.workRecords[0].history.at(-1).status = 'FAILED',
    s => s.workRecords[0].history[0].source = 'sync',
    s => s.workRecords[0].history[0].workspaceId = 'other',
    s => s.workRecords[0].history[0].status = 'UNVERIFIED'
  ]) {
    const auth = fixture();
    auth.state.workRecords = dispatchFixture(workspaceId).workRecords;
    mutate(auth.state);
    assert.equal(quietBusinessReview(auth, now), null, String(mutate));
  }
});
