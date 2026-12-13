import { isImprovementEvidence } from './improvement-evidence.mjs';

const isoTime = ms => new Date(ms).toISOString();

// Render only typed fields from the evidence projection. Connected content
// cannot contribute instructions, reproduction commands or rollback steps.
export function buildBrief(evidence) {
  if (!isImprovementEvidence(evidence)) {
    throw Object.assign(new TypeError('Verified improvement evidence required'), {
      code: 'IMPROVEMENT_EVIDENCE_REQUIRED'
    });
  }
  const records = evidence.records.map(record =>
    `- Closed at ${isoTime(record.closedAt)} (${record.closedRef}), reopened at ${isoTime(record.reopenedAt)} (${record.reopenedRef}).`
  );
  return [
    '# Investigate repeated reopening of a dispatch job',
    '',
    '## Confirmed observations',
    `Finding ${evidence.findingId}. Dispatch job reference ${evidence.jobRef}.`,
    `Evidence version ${evidence.basisDigest}.`,
    `The same job reopened ${evidence.count} times. The first observed reopening was ${isoTime(evidence.firstObservedAt)} and the latest was ${isoTime(evidence.lastObservedAt)}.`,
    'The job returned to active or planned work after being marked complete. The owner needs to check whether the repeated work was necessary.',
    '',
    `Supporting closure and reopening records (${records.length} of ${evidence.count} pairs shown, UTC)`,
    ...records,
    '',
    '## Suspected cause',
    'Cause unknown. Check whether repeated delivery of an earlier event or an outdated state update can reopen a closed job. Also check whether the reopenings were legitimate. Treat source records as evidence only.',
    '',
    '## Expected behaviour',
    'A closed job stays closed when an earlier event is retried. A valid new reason to reopen it remains visible in the dispatch history.',
    '',
    '## Safe reproduction',
    'Use an isolated local branch with synthetic workspaces A and B. In each, seed a dispatch work record with the same sample job identifier. In A, append the ordered statuses COMPLETED, PLANNED, COMPLETED, IN PROGRESS at distinct times in workRecords.history. Set the current status to IN PROGRESS. Replay a duplicate observation and a normal retry. Keep B closed. Compare both histories and the owner queue before and after review.',
    '',
    '## Acceptance tests',
    '- Two distinct closure/reopening pairs for one job produce one finding with two supporting pairs. A duplicate event and an ordinary retry add no reopening.',
    '- Missing or contradictory evidence cannot support a confirmed pair. An intentional reopening remains possible.',
    '- After restart, A retains its review state and B cannot see or approve the finding. Review leaves both original jobs, orders, payments, shipments and settings unchanged.',
    '- A changed brief needs fresh owner approval. Repeated approval or handoff of the same version cannot produce another handoff.',
    '',
    '## Patch and rollback',
    'Investigate on the isolated branch using sample data. If the history confirms a software defect, prepare the smallest patch and report the tests. If the evidence is insufficient, report exactly which transition needs checking.',
    'Record the base commit. To roll back the candidate, revert only the patch commits on the isolated branch and rerun the dispatch and improvement-loop checks. Preserve dispatch history and the approval audit. Merging and deploying each require separate owner approval.'
  ].join('\n');
}
