import { createHash } from 'node:crypto';
import { isLocalFileStore } from './store.mjs';
import { evidenceInWorkspace } from './business-evidence-scope.mjs';
import { detectReopens } from './improvement-detection.mjs';
import { buildEvidence } from './improvement-evidence.mjs';
import { buildBrief } from './improvement-brief.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value);
const statuses = new Map([['review', 'reviewed'], ['approve', 'approved'], ['dismiss', 'dismissed']]);
const schema = 'runvara-improvement-review/v1';
const maxEvents = 2000;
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
  const journal = state.improvementReviewAudit ?? {schema, events: []};
  if (journal.schema !== schema || !Array.isArray(journal.events) || journal.events.length > maxEvents)
    fail('IMPROVEMENT_AUDIT_INVALID', 409);
  const last = new Map();
  for (const event of journal.events) {
    if (!event || event.workspaceId !== workspaceId || !digest(event.id) || !digest(event.version) ||
        !digest(event.briefDigest) || !digest(event.evidenceDigest) || !identifier(event.actorUserId) ||
        !Number.isSafeInteger(event.at) || !Number.isSafeInteger(event.sessionVersion) ||
        !Number.isSafeInteger(event.generation) || event.generation < 0 ||
        event.version !== versionFor(workspaceId, event.id, event.evidenceDigest, event.briefDigest, event.generation))
      fail('IMPROVEMENT_AUDIT_INVALID', 409);
    const prior = last.get(event.id);
    const expectedGeneration = prior ? prior.generation + Number(prior.action === 'invalidated') : 0;
    if (event.generation !== expectedGeneration) fail('IMPROVEMENT_AUDIT_INVALID', 409);
    if (event.action === 'invalidated') {
      if (!prior || prior.version !== event.version || prior.action === 'invalidated') fail('IMPROVEMENT_AUDIT_INVALID', 409);
    } else {
      const previous = prior?.version === event.version ? statuses.get(prior.action) ?? 'open' : 'open';
      if (!allowed(previous, event.action) ||
          (event.action === 'approve' && (typeof event.approvedBrief !== 'string' || hash(event.approvedBrief) !== event.briefDigest)))
        fail('IMPROVEMENT_AUDIT_INVALID', 409);
    }
    last.set(event.id, event);
  }
  return {events: journal.events, last};
}

function collectFindings(state, workspaceId) {
  const items = [];
  for (const finding of detectReopens(state, workspaceId)) {
    const evidence = buildEvidence(finding, workspaceId);
    if (!evidence) continue;
    const brief = buildBrief(evidence);
    items.push({evidence, brief});
  }
  return items;
}

function project(state, workspaceId, last) {
  const items = [];
  // Existing rehearsal snapshots are readable before their next local commit.
  const findings = state.improvementFindings ?? collectFindings(state, workspaceId);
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

export function createImprovementQueue({store} = {}) {
  if (!isLocalFileStore(store)) fail('IMPROVEMENT_LOCAL_ONLY', 403);

  store.prepareImprovementSnapshot = (state, prior) => {
    const workspaceId = state.workspace.id;
    // Run in the existing revision-checked file transaction. Ignore derived
    // rows supplied by callers and publish history and findings in one rename.
    const sameHistory = prior?.improvementFindings && evidenceInWorkspace(prior, workspaceId) &&
      evidenceInWorkspace(state, workspaceId) && evidenceInWorkspace(prior.workspace, workspaceId) &&
      evidenceInWorkspace(state.workspace, workspaceId) &&
      JSON.stringify(prior.workRecords) === JSON.stringify(state.workRecords);
    state.improvementFindings = sameHistory ? prior.improvementFindings : collectFindings(state, workspaceId);
    if (!sameHistory && state.improvementReviewAudit) {
      const {events, last} = readJournal(state, workspaceId);
      const current = new Map(project(state, workspaceId, last).map(item => [item.id, item.version]));
      const invalid = [...last.values()].filter(event => event.action !== 'invalidated' && current.get(event.id) !== event.version);
      if (invalid.length) {
        const journal = {schema, events:events.concat(invalid.map(({approvedBrief, ...event}) => ({
          ...event, action:'invalidated', actorUserId:'system', sessionVersion:0, at:Date.now()
        })))};
        if (journal.events.length > maxEvents || Buffer.byteLength(JSON.stringify(journal)) > 2 * 1024 * 1024)
          fail('IMPROVEMENT_AUDIT_FULL',409);
        state.improvementReviewAudit = journal;
      }
    }
  };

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
      const {events, last} = readJournal(state, session.workspaceId);
      const items = project(state, session.workspaceId, last);
      const additions = [];
      const now = Date.now();
      const actor = {actorUserId: session.userId, sessionVersion: session.sessionVersion, at: now};
      const current = new Map(items.map(item => [item.id, item]));
      for (const prior of last.values()) {
        if (prior.action !== 'invalidated' && prior.version !== current.get(prior.id)?.version) {
          additions.push({workspaceId: session.workspaceId, id: prior.id, version: prior.version,
            generation: prior.generation, briefDigest: prior.briefDigest, evidenceDigest: prior.evidenceDigest, action: 'invalidated', ...actor});
        }
      }
      let conflict = false;
      if (action !== null) {
        const item = current.get(id);
        if (!item || item.version !== version) conflict = true;
        else if (item.status !== statuses.get(action)) {
          if (!allowed(item.status, action)) conflict = true;
          else {
            additions.push({workspaceId: session.workspaceId, id, version, evidenceDigest: item.evidence.basisDigest,
              generation: item.generation, briefDigest: hash(item.brief), action, ...actor,
              ...(action === 'approve' ? {approvedBrief: item.brief} : {})});
            item.status = statuses.get(action);
            item.decision = {actorUserId: actor.actorUserId, at: now, action};
          }
        }
      }
      if (additions.length) {
        const journal = {schema, events: events.concat(additions)};
        if (journal.events.length > maxEvents || Buffer.byteLength(JSON.stringify(journal)) > 2 * 1024 * 1024)
          fail('IMPROVEMENT_AUDIT_FULL', 409);
        state.improvementReviewAudit = journal;
        try { await store.save(session.workspaceId, state); }
        catch (error) {
          if (error.code === 'STATE_CONFLICT' && attempt < 5) continue;
          throw error;
        }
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
