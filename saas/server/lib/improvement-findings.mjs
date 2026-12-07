import {createHash} from 'node:crypto';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {detectReopens} from './improvement-detection.mjs';
import {buildEvidence} from './improvement-evidence.mjs';
import {buildBrief} from './improvement-brief.mjs';

// Bump when the detector, evidence format or brief generator changes.
export const FINDINGS_SCHEMA = 'dispatch-improvement-findings/v1';
const trusted = new Set();
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function owned(state, workspaceId) {
  return state?.workspace?.id === workspaceId && evidenceInWorkspace(state, workspaceId) &&
    evidenceInWorkspace(state.workspace, workspaceId);
}

export function collectFindings(workspaceId, state) {
  const items = [];
  for (const finding of detectReopens(state, workspaceId)) {
    const evidence = buildEvidence(finding, workspaceId);
    if (evidence) items.push({evidence:{...evidence, workspaceId}, brief:buildBrief(evidence)});
  }
  return items;
}

function resolve(workspaceId, state, candidate) {
  const envelope = items => ({schema:FINDINGS_SCHEMA, workspaceId, items});
  if (!owned(state, workspaceId)) return envelope([]);

  // A checksum read from disk cannot establish provenance. Only admit bytes
  // generated here from these exact retained inputs. On restart or eviction,
  // regenerate from the workspace history before trusting persisted rows.
  const source = digest([FINDINGS_SCHEMA, workspaceId, state.workRecords]);
  const fingerprint = items => digest([source, items]);
  if (candidate?.schema === FINDINGS_SCHEMA && candidate.workspaceId === workspaceId &&
      Array.isArray(candidate.items) && trusted.has(fingerprint(candidate.items))) {
    return envelope(structuredClone(candidate.items));
  }

  const items = collectFindings(workspaceId, state);
  trusted.add(fingerprint(items));
  if (trusted.size > 256) trusted.delete(trusted.values().next().value);
  return envelope(items);
}

export function readFindings(workspaceId, state) {
  return resolve(workspaceId, state, state?.improvementFindings).items;
}

export function prepareFindings(workspaceId, state, prior) {
  if (state?.workspace?.id !== workspaceId) {
    throw Object.assign(new Error('Workspace identity mismatch'), {status:403, code:'WORKSPACE_MISMATCH'});
  }
  // Only the committed predecessor can supply a cache hit on a save.
  return resolve(workspaceId, state, owned(prior, workspaceId) ? prior.improvementFindings : undefined);
}
