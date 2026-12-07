// Read-only projection of an existing primary-state quote receipt. The caller
// supplies a freshly authenticated, validated exact approval. This neither
// validates provider eligibility nor grants execution/retry authority.
import {isDeepStrictEqual as same} from 'node:util';
import {parcel2GoCanonicalHash as hash} from './parcel2go-live-canonical.mjs';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const canonicalTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const exact = (value, keys) => value && !Array.isArray(value) && same(Object.keys(value).sort(), [...keys].sort());
const base = status => ({schema:'runvara-saved-quote-receipt/v1',status,replayAllowed:false,
  pricesRetained:false,bookingConfirmed:false,handoverConfirmed:false});

export function projectParcel2GoQuoteReceipt({state,approval,requestId,trustedBinding,now,attempted=false}) {
  const rows = state.parcel2goLiveQuoteRuns;
  // Never scan a partial collection or turn malformed storage into permission.
  if (!Array.isArray(rows) || rows.length > 20 || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) return base('unconfirmed');
  const matches = rows.filter(row => row.requestId === requestId || approval && row.exactApproval?.approvalId === approval.id);
  if (!matches.length) return base(attempted ? 'unconfirmed' : 'not_recorded');
  if (matches.length !== 1 || !approval || approval.status !== 'approved' || !Number.isSafeInteger(now)) return base('unconfirmed');
  const row = matches[0], op = approval.payload.operation, binding = trustedBinding;
  const keys = ['requestId','operation','connectionId','accountId','environment','status','termsReference','expiresAt','fingerprint','exactApproval'];
  if (row.status === 'completed') keys.push('completedAt','projectionHash','quoteCount');
  if (!exact(row, keys) || !['reserved','completed'].includes(row.status) || row.requestId !== requestId ||
      approval.requestIdentity.requestId !== requestId || approval.workspaceId !== binding.workspaceId ||
      op.workspaceId !== binding.workspaceId || op.accountId !== binding.accountId ||
      row.connectionId !== binding.connectionId || row.accountId !== binding.accountId ||
      row.environment !== binding.environment || row.environment !== 'live' || row.operation !== 'quote' ||
      row.termsReference !== op.termsReference || row.expiresAt !== op.expiresAt ||
      row.fingerprint !== hash(['live-quote-admission/v1',op.inputFingerprint,op.sessionFingerprint]) ||
      !same(row.exactApproval,{approvalId:approval.id,operationHash:approval.payload.operationHash,decisionHash:hash(approval.decisionEvidence)})) return base('unconfirmed');
  if (row.status === 'reserved') return base('reserved_unconfirmed');
  if (!canonicalTime(row.completedAt) || Date.parse(row.completedAt) < Date.parse(approval.decidedAt) ||
      Date.parse(row.completedAt) > now || Date.parse(row.completedAt) >= Date.parse(op.expiresAt) ||
      !digest(row.projectionHash) || !Number.isSafeInteger(row.quoteCount) || row.quoteCount < 0 || row.quoteCount > 50) return base('unconfirmed');
  return {...base('completed_saved'),completedAt:row.completedAt,quoteCount:row.quoteCount};
}
