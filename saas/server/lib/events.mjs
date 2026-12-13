import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import crypto from 'node:crypto';

export function addAudit(state, event) {
  const entry = {
    id: `audit_${crypto.randomUUID()}`,
    type: String(event.type || 'event').slice(0, 100),
    actor: String(event.actor || 'system').slice(0, 160),
    detail: event.detail && typeof event.detail === 'object' ? event.detail : {},
    createdAt: event.createdAt || new Date().toISOString()
  };
  // Retention applies to API pages, never to the authoritative audit history.
  state.audit = [entry, ...(state.audit || [])];
  return entry;
}

export const WORK_STATUSES = Object.freeze(['PLANNED', 'IN PROGRESS', 'COMPLETED', 'FAILED', 'BLOCKED', 'REQUIRES APPROVAL']);

export function recordWork(state, { id = `work_${crypto.randomUUID()}`, status = 'PLANNED', ...details }, at = new Date().toISOString()) {
  if (!WORK_STATUSES.includes(status)) throw new Error('Invalid work status');
  if (status === 'COMPLETED' && !details.evidence?.length) throw new Error('Completed work requires evidence');
  const record = { id, ...details, status, updatedAt: at };
  const workspaceId = state.workspace?.id ?? state.workspaceId ?? details.workspaceId;
  if (workspaceId !== undefined && (!evidenceInWorkspace(state, workspaceId) || !evidenceInWorkspace(details, workspaceId))) {
    throw new Error('Work record workspace mismatch');
  }
  const matches = item => item?.id === id && (workspaceId === undefined
    ? !['workspaceId','workspace_id','tenantId','tenant_id','workspace','tenant'].some(key => Object.hasOwn(item, key))
    : evidenceInWorkspace(item, workspaceId));
  const previous = (state.workRecords || []).find(matches);
  if (workspaceId !== undefined) record.workspaceId = workspaceId;
  if (details.source === undefined && previous?.source !== undefined) record.source = previous.source;
  const event = { status, at: record.updatedAt };
  // The same work ID may be reassigned. Keep the full audit trail and mark
  // where observations for the current source begin.
  if (record.source !== undefined) {
    event.source = record.source;
    if (previous?.source !== undefined && previous.source !== record.source) event.sourceChanged = true;
  }
  record.history = [...(previous?.history || []), event];
  state.workRecords = [record, ...(state.workRecords || []).filter(item => !matches(item))];
  return record;
}
