import {createHash} from 'node:crypto';
import {isDetectedReopen} from './improvement-detection.mjs';

const projections = new WeakSet();
const displayLimit = 20;
const reference = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function isImprovementEvidence(value) {
  return projections.has(value);
}

// A review may display only the newest pairs. Its approval version still has
// to change when *any* supporting record changes, including an older pair.
export function buildEvidence(finding, expectedWorkspaceId) {
  if (!isDetectedReopen(finding) || finding.workspaceId !== expectedWorkspaceId) return null;
  const {workspaceId, jobId, occurrences} = finding;
  if (occurrences.length < 2) return null;
  const jobRef = reference('workRecords/job/v1', workspaceId, jobId);
  const findingId = reference('dispatch-reopen/v1', workspaceId, jobRef);
  const basisDigest = reference('dispatch-reopen/evidence/v1', findingId, occurrences.map(
    ({closedId, reopenedId, closedAt, reopenedAt}) => [closedId, reopenedId, closedAt, reopenedAt]
  ));
  const records = occurrences.slice(-displayLimit).map(({closedId, reopenedId, closedAt, reopenedAt}) =>
    Object.freeze({closedRef: closedId, reopenedRef: reopenedId, closedAt, reopenedAt})
  );
  const evidence = Object.freeze({
    schema: 'dispatch-reopen-evidence/v1',
    findingId, jobRef, basisDigest,
    count: occurrences.length,
    firstObservedAt: occurrences[0].reopenedAt,
    lastObservedAt: occurrences.at(-1).reopenedAt,
    impact: 'Work history shows dispatch work resumed after completion on multiple occasions.',
    records: Object.freeze(records)
  });
  projections.add(evidence);
  return evidence;
}
