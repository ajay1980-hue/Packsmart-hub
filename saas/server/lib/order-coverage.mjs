// Local, read-only comparison of an enrolled shop's redacted sample against
// retained identities. This module cannot import orders, call a provider or act.
import {createHash} from 'node:crypto';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {inspectMemoryOrderSource, MEMORY_ORDER_SOURCE_LIMIT} from './business-memory-order-source.mjs';
import {assertShopifySourceScope} from './shopify-order-source.mjs';

const schema = 'shopify-coverage-evidence/v1';
const flags = ['cancelled', 'test', 'paid', 'fulfilled', 'inTransit'];
const rowFields = ['externalId', 'createdAt', 'updatedAt', ...flags];
const signalledFields = [...rowFields, 'transactionSignal'];
const signals = new Set(['non_test_positive_capture', 'cancelled_zero_no_transactions', 'unverified']);
const sampleFields = ['schema', 'workspaceId', 'shopDomain', 'observedAt', 'retainedAt', 'complete', 'orders'];
const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const key = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const domain = value => typeof value === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(value);
const bounded = rows => Array.isArray(rows) && rows.length <= MEMORY_ORDER_SOURCE_LIMIT;
const stamp = time => Number.isSafeInteger(time) && time >= 0 && time < 253402300799999;
const byKey = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;
const empty = status => ({status, retained:0, seen:0, missing:0, cancelledMissing:0, transitMissing:0, testMissing:0,
  capturedMissing:0, zeroCancelledMissing:0, finding:null});

function exact(value, fields, workspaceId) {
  if (!evidenceInWorkspace(value, workspaceId) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== fields.length) return false;
  return fields.every(name => {
    const d = Object.getOwnPropertyDescriptor(value, name);
    return d?.enumerable && Object.hasOwn(d, 'value');
  });
}

function utc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return null;
  const parsed = Date.parse(value);
  return stamp(parsed) && new Date(parsed).toISOString() === (value.length === 20 ? value.slice(0,-1) + '.000Z' : value)
    ? parsed : null;
}

function enrolled(state, workspaceId, shopDomain) {
  if (!domain(shopDomain) || !bounded(state.connections)) return false;
  let match = false;
  for (const connection of state.connections) {
    if (!evidenceInWorkspace(connection, workspaceId) || typeof connection.provider !== 'string') return false;
    if (connection.provider !== 'shopify') continue;
    assertShopifySourceScope(connection, workspaceId);
    assertShopifySourceScope(connection.metadata, workspaceId);
    if (match || connection.status !== 'connected' || connection.metadata.shopDomain !== shopDomain) return false;
    match = true;
  }
  return match;
}

function comparedRows(sample, workspaceId) {
  const rows = new Map();
  for (const order of sample.orders) {
    const hasSignal = Object.hasOwn(order, 'transactionSignal');
    if (!exact(order, hasSignal ? signalledFields : rowFields, workspaceId) || !key(order.externalId) || rows.has(order.externalId)
      || flags.some(name => typeof order[name] !== 'boolean')) return null;
    const signal = hasSignal ? order.transactionSignal : 'unverified';
    if (!signals.has(signal) || (signal === 'non_test_positive_capture' && (order.test || order.cancelled || !order.paid))
      || (signal === 'cancelled_zero_no_transactions' && !order.cancelled)) return null;
    const created = utc(order.createdAt), updated = utc(order.updatedAt);
    if (created === null || updated === null || created > updated || updated > sample.observedAt) return null;
    rows.set(order.externalId, {created, updated, ...Object.fromEntries(flags.map(name => [name, order[name]])), signal});
  }
  return rows;
}

function retainedRows(state, workspaceId, sample, compared) {
  const source = inspectMemoryOrderSource(state, workspaceId, sample.retainedAt);
  if (!source.complete) return null;
  // The first observation is the collection descriptor. Match every other
  // observation exactly once. Even identical duplicates are ambiguous here.
  const facts = new Map(source.observations.slice(1).map(({value}) => [value.identity, value]));
  const rows = new Map(), localIds = new Set();
  for (const order of state.orders) {
    if (!evidenceInWorkspace(order, workspaceId)) return null;
    if (order.provider !== 'shopify') continue;
    const id = order.externalId;
    if (!key(id) || !compared.has(id) || rows.has(id)) return null;
    if (Object.hasOwn(order, 'id')) {
      if (typeof order.id !== 'string' || !order.id.trim() || order.id.length > 256 || localIds.has(order.id)) return null;
      localIds.add(order.id);
    }
    const fact = facts.get(hash([workspaceId, 'shopify', id]));
    if (!fact || fact.availability !== 'retained' || fact.sourceFormat === 'invalid' || fact.manifestStatus === 'invalid'
      || (order.shopDomain !== undefined && order.shopDomain !== sample.shopDomain)) return null;
    if (fact.sourceFormat === 'source') {
      const manifest = state.channelData?.shopify?.orderReads?.manifests?.[order.sourceReadRef];
      if (fact.manifestStatus !== 'retained' || !stamp(fact.sourceCapturedAt)
        || manifest?.requestDomain !== sample.shopDomain) return null;
    }
    const created = utc(order.createdAt);
    const updated = order.updatedAt === undefined ? created : utc(order.updatedAt);
    const cancellation = fact.cancelled === 'yes' ? utc(order.cancelledAt) : null;
    if (created === null || created !== compared.get(id).created || updated === null || updated < created || updated > sample.retainedAt
      || (fact.cancelled === 'yes' && (cancellation === null || cancellation < created || cancellation > sample.retainedAt))) return null;
    rows.set(id, [order.id ?? null, created, updated, cancellation, fact.financialStatus, fact.fulfillmentStatus, fact.sourceFormat,
      fact.manifestStatus, fact.sourceDigest]);
  }
  return rows.size === facts.size && rows.size === source.observations.length - 1 ? rows : null;
}

function draft(evidence) {
  const {findingId, basisDigest, seen, retained, missing, cancelledMissing, transitMissing, testMissing} = evidence;
  return [
    '# Review Shopify order coverage',
    '',
    'Finding ' + findingId + '. Evidence version ' + basisDigest + '.',
    'Shopify sample observed at ' + new Date(evidence.observedAt).toISOString() + '. Retained snapshot read at ' + new Date(evidence.retainedAt).toISOString() + '.',
    'The Shopify sample contained ' + seen + ' orders. The retained snapshot contained ' + retained + ' matching orders. The difference was ' + missing + '.',
    'Among the missing orders, ' + cancelledMissing + ' were marked cancelled, ' + transitMissing + ' in transit and ' + testMissing + ' as tests. These groups can overlap.',
    'Recorded payment signals only. Non-test positive captures among missing orders numbered ' + evidence.capturedMissing +
      '. Cancelled orders marked zero with no transactions numbered ' + evidence.zeroCancelledMissing + '.',
    'The difference applies only to these snapshots. Its cause is unknown. These signals cannot establish settlement, refunds or carrier handover.',
    '',
    '## Check the evidence',
    'Compare both capture times and selection criteria. Determine whether both samples were expected to contain the same orders before proposing a change.',
    'Reproduce in isolation with synthetic orders in two workspaces. Check absent, duplicate, stale and conflicting rows. A complete match must clear the finding. Changed evidence requires a new review.',
    'Preserve order history and owner decisions. Do not import orders, dispatch parcels, contact customers or change settings. If a defect is confirmed, prepare a reversible patch for separate approval.'
  ].join('\n');
}

export function assessOrderCoverage(state, workspaceId, nowMs) {
  const invalid = () => empty('unavailable');
  try {
    if (state?.workspace?.id !== workspaceId || !evidenceInWorkspace(state, workspaceId)
      || !evidenceInWorkspace(state.workspace, workspaceId)) return invalid();
    if (!Object.hasOwn(state, 'orderComparison')) return empty('not_supplied');
    const sample = state.orderComparison;
    if (!exact(sample, sampleFields, workspaceId) || sample.schema !== 'order-comparison/v1'
      || sample.workspaceId !== workspaceId || sample.complete !== true || !stamp(nowMs)
      || !enrolled(state, workspaceId, sample.shopDomain) || !bounded(state.orders) || !bounded(sample.orders)
      || ![sample.observedAt, sample.retainedAt].every(at => stamp(at) && at <= nowMs)) return invalid();
    const compared = comparedRows(sample, workspaceId);
    if (!compared) return invalid();
    const retained = retainedRows(state, workspaceId, sample, compared);
    if (!retained) return invalid();
    if (nowMs - Math.min(sample.observedAt, sample.retainedAt) > 86400000) return empty('stale');
    const missing = [...compared].filter(([id]) => !retained.has(id)).map(([,order]) => order);
    const counts = {retained:retained.size, seen:compared.size, missing:missing.length,
      cancelledMissing:missing.filter(order => order.cancelled).length,
      transitMissing:missing.filter(order => order.inTransit).length,
      testMissing:missing.filter(order => order.test).length,
      capturedMissing:missing.filter(order => order.signal === 'non_test_positive_capture').length,
      zeroCancelledMissing:missing.filter(order => order.signal === 'cancelled_zero_no_transactions').length};
    if (!missing.length) return {status:'current', ...counts, finding:null};
    const findingId = hash(['shopify-coverage/v1', workspaceId, sample.shopDomain]);
    const {observedAt, retainedAt} = sample;
    const basisDigest = hash([schema, findingId, observedAt, retainedAt, [...compared].sort(byKey), [...retained].sort(byKey)]);
    const evidence = {schema, workspaceId, findingId, basisDigest, observedAt, retainedAt, ...counts,
      impact:'The two snapshots differ. Check order coverage before relying on the retained list.'};
    return {status:'current', ...counts, finding:{evidence, brief:draft(evidence)}};
  } catch { return invalid(); }
}
