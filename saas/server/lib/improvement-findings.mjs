import {createHash} from 'node:crypto';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {detectReopens} from './improvement-detection.mjs';
import {buildEvidence} from './improvement-evidence.mjs';
import {buildBrief} from './improvement-brief.mjs';
import {assessOrderCoverage} from './order-coverage.mjs';

// Bump when the detector, evidence format or brief generator changes.
export const FINDINGS_SCHEMA = 'dispatch-improvement-findings/v1';
const trusted = new Set();
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function owned(state, workspaceId) {
  return state?.workspace?.id === workspaceId && evidenceInWorkspace(state, workspaceId) &&
    evidenceInWorkspace(state.workspace, workspaceId);
}

function futureJobs(workspaceId, state, nowMs) {
  const pending = new Set();
  if (Array.isArray(state.workRecords)) {
    for (const record of state.workRecords) {
      if (record?.source === 'dispatch' && evidenceInWorkspace(record, workspaceId) &&
          Array.isArray(record.history) && record.history.some(event =>
            typeof event?.at === 'string' && Date.parse(event.at) > nowMs)) pending.add(record.id);
    }
  }
  return pending;
}

function buildFindings(workspaceId, state, nowMs, pending) {
  const items = [];
  for (const finding of detectReopens(state, workspaceId)) {
    // Never trim a future event to manufacture an apparently complete prefix.
    if (pending.has(finding.jobId)) continue;
    const evidence = buildEvidence(finding, workspaceId);
    if (evidence) items.push({evidence:{...evidence, workspaceId}, brief:buildBrief(evidence)});
  }
  const {finding} = assessOrderCoverage(state, workspaceId, nowMs);
  if (finding) items.push(finding);
  return items;
}

export function collectFindings(workspaceId, state, nowMs = Date.now()) {
  if (!owned(state, workspaceId) || !Number.isSafeInteger(nowMs) || nowMs < 0) return [];
  return buildFindings(workspaceId, state, nowMs, futureJobs(workspaceId, state, nowMs));
}

function resolve(workspaceId, state, candidate, nowMs = Date.now()) {
  const envelope = items => ({schema:FINDINGS_SCHEMA, workspaceId, items});
  if (!owned(state, workspaceId) || !Number.isSafeInteger(nowMs) || nowMs < 0) return envelope([]);

  // The existing cache authenticates dispatch history only. A sample may
  // expire or a future event become current without a workspace write. Neither
  // positive nor negative results for these inputs can use the history cache.
  const pending = futureJobs(workspaceId, state, nowMs);
  if (pending.size || Object.hasOwn(state, 'orderComparison')) {
    return envelope(buildFindings(workspaceId, state, nowMs, pending));
  }

  // A checksum read from disk cannot establish provenance. Only admit bytes
  // generated here from these exact retained inputs. On restart or eviction,
  // regenerate from the workspace history before trusting persisted rows.
  const source = digest([FINDINGS_SCHEMA, workspaceId, state.workRecords]);
  const fingerprint = items => digest([source, items]);
  if (candidate?.schema === FINDINGS_SCHEMA && candidate.workspaceId === workspaceId &&
      Array.isArray(candidate.items) && trusted.has(fingerprint(candidate.items))) {
    return envelope(structuredClone(candidate.items));
  }

  const items = buildFindings(workspaceId, state, nowMs, pending);
  trusted.add(fingerprint(items));
  if (trusted.size > 256) trusted.delete(trusted.values().next().value);
  return envelope(items);
}

export function readFindings(workspaceId, state, nowMs = Date.now()) {
  return resolve(workspaceId, state, state?.improvementFindings, nowMs).items;
}

export function prepareFindings(workspaceId, state, prior) {
  if (state?.workspace?.id !== workspaceId) {
    throw Object.assign(new Error('Workspace identity mismatch'), {status:403, code:'WORKSPACE_MISMATCH'});
  }
  // Only the committed predecessor can supply a cache hit on a save.
  return resolve(workspaceId, state, owned(prior, workspaceId) ? prior.improvementFindings : undefined);
}
