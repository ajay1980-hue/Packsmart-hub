// Read only the authenticated snapshot. There is no independent Shopify read
// on this route, so a retained order can never prove a match or an omission.
import {assertQuietOwnerWorkspace} from './quiet-owner-workspace.mjs';
import {assertRuntimeRenewalIdentity, RUNTIME_RENEWAL_CONNECTION as connectionId,
  RUNTIME_RENEWAL_DOMAIN as domain} from './shopify-renewal-runtime-permit.mjs';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {previewRetainedOrderMemory} from './business-memory.mjs';
import {MEMORY_ORDER_SOURCE_LIMIT} from './business-memory-order-source.mjs';
import {validateRetainedShopifyOrderState} from './shopify-order-source.mjs';
import {buildOwnerReasoning} from './owner-reasoning.mjs';
import {minimizeCarrierContext} from './business-memory-live-carrier-source.mjs';
import {WORK_STATUSES} from './events.mjs';

function enrolled(state) {
  if (!Array.isArray(state.connections) || state.connectionSettings?.shopify?.disconnected) return false;
  const shops = state.connections.filter(c => c.provider === 'shopify');
  return shops.length === 1 && shops[0].id === connectionId && shops[0].status === 'connected' &&
    shops[0].metadata?.shopDomain === domain && state.connections.filter(c => c.id === connectionId).length === 1;
}

// A dispatched work record must have an unambiguous identity and history.
// Other kinds of work, including order imports, never count as dispatch jobs.
function countDispatchJobs(records, now) {
  if (!Array.isArray(records) || records.length > 5000) return null;
  const ids = new Set(), jobs = new Set();
  for (const record of records) {
    const {id, source} = record;
    if (jobs.has(id)) return null;
    if (source === 'dispatch') {
      if (typeof id !== 'string' || !id.trim() || id.length > 256 || ids.has(id) ||
          !Array.isArray(record.history) || !record.history.length ||
          record.history.at(-1).status !== record.status) return null;
      let previous = -1, currentSource = true;
      for (const event of record.history) {
        const time = Date.parse(event.at);
        if (!Number.isFinite(time) || time <= previous || time > now || new Date(time).toISOString() !== event.at ||
            !WORK_STATUSES.includes(event.status)) return null;
        if (event.sourceChanged === true) currentSource = true;
        if (event.source !== undefined && event.source !== source) currentSource = false;
        previous = time;
      }
      if (!currentSource) return null;
      jobs.add(id);
    }
    ids.add(id);
  }
  return jobs.size;
}

function retainedSource(input, now) {
  if (!Array.isArray(input.orders) || input.orders.length > MEMORY_ORDER_SOURCE_LIMIT) return null;
  validateRetainedShopifyOrderState(input);
  const orders = input.orders.filter(row => row.provider === 'shopify');
  const reads = input.channelData?.shopify?.orderReads;
  if (reads && reads.workspaceId !== input.workspace.id) return null;
  const journal = previewRetainedOrderMemory(input, input.workspace.id, now);
  // The new, detached journal contains the collection descriptor and exactly
  // one entry per distinct Shopify identity. All manifests referenced below
  // have been checked by the retained-order reader, including their digest.
  const [collection, ...entries] = journal.entries;
  if (collection?.value.availability !== 'available' || entries.length !== orders.length ||
      entries.some(({value}) => value.availability !== 'retained' || value.sourceFormat === 'invalid' ||
        value.manifestStatus === 'invalid' || (value.manifestStatus === 'retained' && value.sourceCapturedAt === undefined))) return null;
  let lastReadAt = null;
  for (const order of orders) {
    if (order.shopDomain !== undefined && order.shopDomain !== domain) return null;
    for (const value of [order.updatedAt, order.cancelledAt]) {
      if (value == null) continue;
      const at = Date.parse(value);
      if (typeof value !== 'string' || !Number.isFinite(at) || at < Date.parse(order.createdAt) || at > now ||
          new Date(at).toISOString() !== (value.length === 20 ? value.replace(/Z$/, '.000Z') : value)) return null;
    }
    if (!order.sourceReadRef) continue;
    const manifest = reads?.manifests?.[order.sourceReadRef];
    if (!manifest) continue; // Older descriptors may have left the bounded map.
    if (manifest.requestDomain !== domain) return null;
    if (order.sourceReadRef === reads.lastSuccess) lastReadAt = manifest.finishedAt;
  }
  // A stale pointer cannot make an earlier read the most recent success.
  if (lastReadAt && entries.some(({value}) => value.sourceCapturedAt > Date.parse(lastReadAt))) return null;
  return {journal, retained:orders.length, lastReadAt};
}

function orderCheck({retained, lastReadAt}, status, now) {
  const incomplete = status?.orderReadHold || status?.orderReadAttempt?.status === 'incomplete';
  const stale = lastReadAt && now - Date.parse(lastReadAt) >= 86400000;
  const timing = incomplete ? 'A Shopify order read needs attention.' :
    !lastReadAt ? 'The last successful read time is unverified.' :
    stale ? 'The last successful read was at least 24 hours ago.' : 'The last successful read was within 24 hours.';
  return {code:'retained_orders', priority:'blocked', route:'Shopify · Operations',
    title:incomplete || stale || !lastReadAt ? 'Check the latest Shopify orders' : 'Verify payment and handover',
    observation:retained + ' Shopify ' + (retained === 1 ? 'order' : 'orders') + ' retained in Runvara. ' + timing,
    reason:'The saved list may be incomplete. Order statuses alone cannot verify payment or carrier handover.',
    nextStep:'Compare order references with Shopify. Check test and cancelled orders separately, then match payment receipts and carrier scans.'};
}

export function quietBusinessReview(auth, now = Date.now()) {
  try {
    assertRuntimeRenewalIdentity(auth, now);
    assertQuietOwnerWorkspace(auth);
    const {state, session, user} = auth;
    if (!evidenceInWorkspace(session, session.workspaceId) || user !== state.users.find(u => u.id === session.sub) ||
        (session.iat !== undefined && (!Number.isSafeInteger(session.iat) || session.iat * 1000 > now)) ||
        !enrolled(state)) return null;
    const dispatchJobs = countDispatchJobs(state.workRecords, now);
    if (dispatchJobs === null) return null;
    // Orders supply the detached journal. Independently validated carrier
    // receipts supply separate observations; rehearsals never provide scan proof.
    const input = {workspace:state.workspace, orders:state.orders, channelData:state.channelData,
      workRecords:state.workRecords, improvementReviewAudit:state.improvementReviewAudit,
      improvementFindings:state.improvementFindings};
    const data = retainedSource(input, now);
    if (!data) return null;
    const reasoningInput = {...input, businessMemory:data.journal};
    if (state.channelData?.parcel2go?.tracking !== undefined) {
      // Preserve colliding approval IDs for fail-closed validation, while
      // unrelated approvals and encrypted credential envelopes stay out.
      const ids = new Set(Array.isArray(state.approvals)
        ? state.approvals.filter(a => a?.type === 'protected_parcel2go_tracking').map(a => a.id) : []);
      reasoningInput.approvals = Array.isArray(state.approvals) ? state.approvals.filter(a => ids.has(a?.id)) : state.approvals;
      reasoningInput.carrierContext = minimizeCarrierContext(state, session.workspaceId);
    }
    const brief = buildOwnerReasoning(reasoningInput, session.workspaceId, now);
    if (brief.coverage === 'unavailable') return null;
    const source = {retained:data.retained, lastReadAt:data.lastReadAt, dispatchJobs};
    const checks = [orderCheck(source, state.integrationStatus?.shopify, now)];
    for (const check of brief.checks) {
      // The specific order check already covers the entire ephemeral journal.
      if (check.code === 'memory_review' || check.code === 'limited') continue;
      if (check.code === 'reopened') checks.push({...check,
        nextStep:'Compare the recorded reopenings with the current booking and any replacement labels.'});
      else if (check.code === 'improvement_review') checks.push({...check,
        nextStep:'Check whether the current dispatch history still supports each decision.'});
      else checks.push(check);
    }
    return {...brief, coverage:'partial', headline:checks[0].title, checks, source};
  } catch { return null; }
}
