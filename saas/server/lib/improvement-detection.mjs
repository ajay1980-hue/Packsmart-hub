import {createHash} from 'node:crypto';
import {WORK_STATUSES} from './events.mjs';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';

const verified = new WeakSet();
const statuses = new Set(WORK_STATUSES);
const openStatuses = new Set(['PLANNED', 'IN PROGRESS']);

export const isDetectedReopen = finding => verified.has(finding);

// Work history uses an ordered array with timestamps, rather than event IDs.
// This locator can be recomputed from the retained record without its title or log text.
export function dispatchHistoryRef(workspaceId, jobId, status, at) {
  return createHash('sha256').update(JSON.stringify(['workRecords.history', workspaceId, jobId, status, at])).digest('hex');
}

function normalizeHistory(record, workspaceId) {
  if (record.source !== 'dispatch' || !Array.isArray(record.history) || !record.history.length) return null;
  const events = [];
  const seen = new Map();
  let boundary = 0;
  for (const event of record.history) {
    if (!evidenceInWorkspace(event, workspaceId) || !statuses.has(event.status) || typeof event.at !== 'string') return null;
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || new Date(at).toISOString() !== event.at) return null;
    if (seen.has(at)) {
      const earlier = seen.get(at);
      if (earlier.status !== event.status || earlier.source !== event.source ||
          (earlier.sourceChanged === true) !== (event.sourceChanged === true)) return null;
      continue;
    }
    if (events.length && events.at(-1).at >= at) return null;
    if (event.sourceChanged === true) boundary = events.length;
    seen.set(at, event);
    events.push({at, status: event.status, source: event.source});
  }
  const current = events.slice(boundary);
  if (current.some(event => event.source !== undefined && event.source !== record.source)) return null;
  return events.at(-1).status === record.status ? current : null;
}

export function detectReopens(state, workspaceId) {
  if (state?.workspace?.id !== workspaceId || !evidenceInWorkspace(state, workspaceId) ||
      !evidenceInWorkspace(state.workspace, workspaceId) || !Array.isArray(state.workRecords)) return [];
  const jobs = new Map();
  for (const record of state.workRecords) {
    if (!evidenceInWorkspace(record, workspaceId) || typeof record.id !== 'string' ||
        !record.id.length || record.id.length > 256) continue;
    const events = normalizeHistory(record, workspaceId);
    const previous = jobs.get(record.id);
    if (previous === undefined) jobs.set(record.id, events);
    else if (previous && JSON.stringify(previous) !== JSON.stringify(events)) jobs.set(record.id, null);
  }
  const findings = [];
  for (const [jobId, events] of jobs) {
    if (!events) continue;
    const occurrences = [];
    let closed = null;
    for (const event of events) {
      if (event.status === 'COMPLETED') {
        closed ??= event;
        continue;
      }
      if (closed && openStatuses.has(event.status)) {
        occurrences.push(Object.freeze({
          closedId: dispatchHistoryRef(workspaceId, jobId, closed.status, closed.at),
          reopenedId: dispatchHistoryRef(workspaceId, jobId, event.status, event.at),
          closedAt: closed.at, reopenedAt: event.at
        }));
      }
      closed = null;
    }
    if (occurrences.length >= 2) {
      const finding = Object.freeze({workspaceId, jobId, occurrences: Object.freeze(occurrences)});
      verified.add(finding);
      findings.push(finding);
    }
  }
  return findings;
}
