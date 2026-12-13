import { createHash } from 'node:crypto';
import { evidenceInWorkspace } from './business-evidence-scope.mjs';
import { canonicalBriefJSON } from './brief-history.mjs';
import {FINDINGS_SCHEMA, prepareFindings, readFindings, collectFindings} from './improvement-findings.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value);
const statuses = new Map([['review', 'reviewed'], ['approve', 'approved'], ['dismiss', 'dismissed']]);
const schema = 'runvara-improvement-review/v1';
const maxEvents = 2000;
const maxBytes = 2 * 1024 * 1024;
const ownerWrites = new WeakMap();
const invalidAudit = () => fail('IMPROVEMENT_AUDIT_INVALID', 409);
const versionFor = (workspaceId, id, evidenceDigest, briefDigest, generation) =>
  hash(JSON.stringify([schema, workspaceId, id, evidenceDigest, briefDigest, generation]));

function fail(code, status) {
  throw Object.assign(new Error(code), {code, status});
}

function assertOwner(state, session) {
  if (state?.workspace?.id !== session.workspaceId || !evidenceInWorkspace(state, session.workspaceId) ||
      !evidenceInWorkspace(state.workspace, session.workspaceId) || !Array.isArray(state.users))
    fail('IMPROVEMENT_OWNER_REQUIRED', 403);
  const matches = state.users.filter(user => user.id === session.userId);
  if (matches.length !== 1 || !evidenceInWorkspace(matches[0], session.workspaceId) ||
      matches[0].active !== true || matches[0].role !== 'owner' || matches[0].passwordChangeRequired ||
      matches[0].sessionVersion !== session.sessionVersion) fail('IMPROVEMENT_OWNER_REQUIRED', 403);
}

function allowed(previous, action) {
  if (action === 'approve') return previous === 'reviewed';
  if (action === 'review') return previous === 'open';
  return action === 'dismiss' && ['open', 'reviewed', 'approved'].includes(previous);
}

function readJournal(state, workspaceId) {
  const journal = state.improvementReviewAudit === undefined ? {schema, events: []} : state.improvementReviewAudit;
  if (!evidenceInWorkspace(journal, workspaceId) || journal.schema !== schema || !Array.isArray(journal.events) ||
      journal.events.length > 2 * maxEvents) invalidAudit();
  const bytes = Buffer.byteLength(JSON.stringify(journal));
  if (bytes > 2 * maxBytes) invalidAudit();
  let lastOwnerIndex = -1;
  const last = new Map();
  for (const [index, event] of journal.events.entries()) {
    if (!evidenceInWorkspace(event, workspaceId) || event.workspaceId !== workspaceId ||
        (event.action !== 'approve' && Object.hasOwn(event, 'approvedBrief')) || !digest(event.id) || !digest(event.version) ||
        !digest(event.briefDigest) || !digest(event.evidenceDigest) || !identifier(event.actorUserId) ||
        !Number.isSafeInteger(event.at) || !Number.isSafeInteger(event.sessionVersion) ||
        !Number.isSafeInteger(event.generation) || event.generation < 0 ||
        event.version !== versionFor(workspaceId, event.id, event.evidenceDigest, event.briefDigest, event.generation))
      fail('IMPROVEMENT_AUDIT_INVALID', 409);
    // Earlier queues also recorded owner-attributed invalidations. Only the
    // system/zero-session form can use the automatic invalidation reserve.
    const system = event.action === 'invalidated' && event.actorUserId === 'system' && event.sessionVersion === 0;
    if (!system) lastOwnerIndex = index;
    if ((!system && event.sessionVersion < 1) || (index >= maxEvents && !system)) invalidAudit();
    const prior = last.get(event.id);
    const expectedGeneration = prior ? prior.generation + Number(prior.action === 'invalidated') : 0;
    if (event.generation !== expectedGeneration) fail('IMPROVEMENT_AUDIT_INVALID', 409);
    if (event.action === 'invalidated') {
      if (!prior || prior.version !== event.version || prior.action === 'invalidated') fail('IMPROVEMENT_AUDIT_INVALID', 409);
    } else {
      const previous = prior?.version === event.version ? statuses.get(prior.action) ?? 'open' : 'open';
      if ((prior && prior.action !== 'invalidated' && prior.version !== event.version) || !allowed(previous, event.action) ||
          (event.action === 'approve' && (typeof event.approvedBrief !== 'string' || hash(event.approvedBrief) !== event.briefDigest)))
        fail('IMPROVEMENT_AUDIT_INVALID', 409);
    }
    last.set(event.id, event);
  }
  // Only automatic invalidations may occupy the reserved byte capacity.
  if (bytes > maxBytes) {
    const ownerPrefix = {...journal, events:journal.events.slice(0, lastOwnerIndex + 1)};
    if (Buffer.byteLength(JSON.stringify(ownerPrefix)) > maxBytes) invalidAudit();
  }
  return {events: journal.events, last};
}

// The owner dashboard must not take the queue's reconciliation write path.
// Recompute from retained evidence. Only the current version can count as reviewed.
export function inspectCurrentImprovements(workspaceId, state, now) {
  if (state?.workspace?.id !== workspaceId || !evidenceInWorkspace(state,workspaceId) ||
      !evidenceInWorkspace(state.workspace,workspaceId)) fail('WORKSPACE_MISMATCH',403);
  const {events,last} = readJournal(state,workspaceId);
  if (events.some(event => event.at > now)) invalidAudit();
  const findings = collectFindings(workspaceId,state,now);
  return project(workspaceId,findings,requiresMigration(state,workspaceId,FINDINGS_SCHEMA) ? new Map() : last)
    .map(({evidence,status})=>({schema:evidence.schema,status}));
}

// Inspect a retained FileStore workspace without opening its queue. The digest
// covers the full journal, preserving event order and ignoring JSON key order.
export function inspectImprovementAudit(workspaceId, state) {
  if (state?.workspace?.id !== workspaceId || !evidenceInWorkspace(state, workspaceId) ||
      !evidenceInWorkspace(state.workspace, workspaceId)) fail('WORKSPACE_MISMATCH', 403);
  const counts = {review:0, approve:0, dismiss:0, invalidated:0};
  if (!Object.hasOwn(state, 'improvementReviewAudit')) {
    return {status:'absent', eventCount:0, counts, journalDigest:null};
  }

  let journalDigest;
  try {
    journalDigest = hash(canonicalBriefJSON(state.improvementReviewAudit, {maxBytes:2 * maxBytes}));
  } catch {
    invalidAudit();
  }
  const {events} = readJournal(state, workspaceId);
  for (const event of events) counts[event.action]++;
  return {status:'valid', eventCount:events.length, counts, journalDigest};
}

function project(workspaceId, findings, last) {
  const items = [];
  for (const {evidence, brief} of findings) {
    const id = evidence.findingId;
    const prior = last.get(id);
    const briefDigest = hash(brief);
    const changed = prior && (prior.evidenceDigest !== evidence.basisDigest || prior.briefDigest !== briefDigest);
    const generation = prior ? prior.generation + Number(prior.action === 'invalidated' || changed) : 0;
    const version = versionFor(workspaceId, id, evidence.basisDigest, briefDigest, generation);
    const status = prior?.version === version ? statuses.get(prior.action) ?? 'open' : 'open';
    const decision = prior?.version === version && status !== 'open'
      ? {actorUserId: prior.actorUserId, at: prior.at, action: prior.action} : null;
    items.push({id, version, generation, brief, evidence, status, decision});
  }
  return items;
}

// Reconciliation always starts with the retained journal. Caller-supplied
// audits and finding rows have no authority, including on the first save.
function reconcile(workspaceId, prior, findings, migration) {
  const {events, last} = readJournal(prior ?? {}, workspaceId);
  const items = project(workspaceId, findings, last);
  const current = new Map(items.map(item => [item.id, item]));
  const additions = [];
  const at = events.reduce((time, event) => Math.max(time, event.at), Date.now());
  for (const [id, event] of last) {
    if (event.action === 'invalidated') continue;
    const item = current.get(id);
    if (!migration && item?.version === event.version && hash(item.brief) === event.briefDigest) continue;
    const invalidation = {
      workspaceId, id, version:event.version, generation:event.generation, briefDigest:event.briefDigest,
      evidenceDigest:event.evidenceDigest, action:'invalidated', actorUserId:'system', sessionVersion:0, at
    };
    last.set(id, invalidation);
    additions.push(invalidation);
  }
  return {
    events:events.concat(additions), invalidated:additions.length > 0,
    items:additions.length ? project(workspaceId, findings, last) : items
  };
}

function requiresMigration(prior, workspaceId, currentSchema) {
  const cache = prior?.improvementFindings;
  return cache?.schema !== currentSchema || cache.workspaceId !== workspaceId || !Array.isArray(cache.items);
}

// Every FileStore writer calls this inside its existing revision-checked
// transaction. Authorization tokens are private to this module and single use.
export function prepareImprovementSnapshot(store, workspaceId, state, prior, token) {
  const cache = prepareFindings(workspaceId, state, prior);
  state.improvementFindings = cache;
  let intent;
  if (token !== undefined) {
    intent = ownerWrites.get(token);
    ownerWrites.delete(token);
    if (!intent || intent.store !== store || intent.workspaceId !== workspaceId || intent.revision !== prior?._revision)
      fail('IMPROVEMENT_VERSION_OR_DECISION_CONFLICT',409);
    assertOwner(prior, intent.session);
    assertOwner(state, intent.session);
  }
  if (prior && Object.hasOwn(prior,'improvementReviewAudit')) {
    state.improvementReviewAudit = structuredClone(prior.improvementReviewAudit);
  } else {
    delete state.improvementReviewAudit;
    if (!intent) return;
  }
  let result;
  try {
    result = reconcile(workspaceId, prior, cache.items, requiresMigration(prior, workspaceId, cache.schema));
  } catch (error) {
    // A damaged journal disables improvement review until repaired. Keep its
    // evidence intact and allow unrelated dispatch saves to continue.
    if (intent || error.code !== 'IMPROVEMENT_AUDIT_INVALID') throw error;
    return;
  }
  if (intent?.action) {
    const item = result.items.find(row => row.id === intent.id && row.version === intent.version);
    if (!item || !allowed(item.status, intent.action)) fail('IMPROVEMENT_VERSION_OR_DECISION_CONFLICT',409);
    const {action, session} = intent;
    result.events.push({workspaceId, id:item.id, version:item.version, generation:item.generation,
      briefDigest:hash(item.brief), evidenceDigest:item.evidence.basisDigest, action,
      actorUserId:session.userId, sessionVersion:session.sessionVersion, at:Date.now(),
      ...(action === 'approve' ? {approvedBrief:item.brief} : {})});
    const journal = {schema, events:result.events};
    if (journal.events.length > maxEvents || Buffer.byteLength(JSON.stringify(journal)) > maxBytes)
      fail('IMPROVEMENT_AUDIT_FULL',409);
  }
  // Above the normal admission limit, only bounded system invalidations
  // may be appended (at most one per previously active owner decision).
  if (result.invalidated || intent?.action) state.improvementReviewAudit = {schema,events:result.events};
}

export function localQueueOperations(store) {
  if (store.provider !== 'file') fail('IMPROVEMENT_LOCAL_ONLY', 403);
  async function run(identity, action, request) {
    if (!identifier(identity?.workspaceId) || !identifier(identity.userId) ||
        !Number.isSafeInteger(identity.sessionVersion) || identity.sessionVersion < 1)
      fail('IMPROVEMENT_OWNER_REQUIRED', 403);
    const session = {workspaceId: identity.workspaceId, userId: identity.userId, sessionVersion: identity.sessionVersion};
    let id, version;
    if (action !== null) {
      if (!statuses.has(action) || !request || Object.keys(request).length !== 2 ||
          !Object.hasOwn(request, 'id') || !Object.hasOwn(request, 'version') ||
          !digest(request.id) || !digest(request.version)) fail('IMPROVEMENT_REQUEST_INVALID', 400);
      ({id, version} = request);
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const state = await store.get(session.workspaceId);
      assertOwner(state, session);
      const findings = readFindings(session.workspaceId, state);
      const migration = requiresMigration(state, session.workspaceId, FINDINGS_SCHEMA);
      const result = reconcile(session.workspaceId, state, findings, migration);
      let decision = null;
      let conflict = false;
      if (action !== null) {
        const item = result.items.find(row => row.id === id && row.version === version);
        if (!item) conflict = true;
        else if (item.status !== statuses.get(action)) {
          if (allowed(item.status, action)) decision = action;
          else conflict = true;
        }
      }
      let items = result.items;
      if (result.invalidated || decision) {
        const token = {};
        ownerWrites.set(token,{store, workspaceId:session.workspaceId, revision:state._revision, session, action:decision, id, version});
        try {
          const saved = await store.save(session.workspaceId, state, {improvementDecision:token});
          items = project(session.workspaceId, saved.improvementFindings.items, readJournal(saved, session.workspaceId).last);
        } catch (error) {
          if (error.code === 'STATE_CONFLICT' && attempt < 5) continue;
          throw error;
        } finally { ownerWrites.delete(token); }
      }
      if (conflict) fail('IMPROVEMENT_VERSION_OR_DECISION_CONFLICT', 409);
      return {items, automaticSending: false, delivery: 'manual_copy'};
    }
  }
  return Object.freeze({
    read: session => run(session, null),
    decide: (session, action, request) => statuses.has(action)
      ? run(session, action, request) : Promise.reject(Object.assign(new Error('IMPROVEMENT_REQUEST_INVALID'), {status: 400}))
  });
}
