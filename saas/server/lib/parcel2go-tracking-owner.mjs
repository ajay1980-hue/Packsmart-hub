// Finite, explicitly approved carrier reads for the existing protected owner.
// No general sync, synthetic memory writer, provider mutation or AI execution.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { createCredentialOwnerAuth } from './parcel2go-credential-owner-auth.mjs';
import { openParcel2GoLiveCredentials } from './parcel2go-live-credentials.mjs';
import { parcel2GoCanonicalHash as hash } from './parcel2go-live-canonical.mjs';
import { parcel2GoWorkspaceFingerprint as workspaceHash } from './parcel2go-workspace-fingerprint.mjs';
import { assertApprovalRequestActor, createApprovalRequest } from './approval-request.mjs';
import { assertQuietOwnerWorkspace } from './quiet-owner-workspace.mjs';
import { evidenceInWorkspace } from './business-evidence-scope.mjs';
import { metaStrictJson } from './meta-publication-bounded.mjs';
import { addAudit } from './events.mjs';
import { createParcel2GoTrackingHttp, consumeParcel2GoTrackingHttpCompletion } from './parcel2go-tracking-http.mjs';
import { normalizeParcel2GoTracking, assertRetainedCarrierState, trackingBindingVersion } from './business-memory-live-carrier-source.mjs';

export const PARCEL2GO_TRACKING_PAGE = '/parcel2go-owner-tracking.html';
export const PARCEL2GO_TRACKING_SCRIPT = '/parcel2go-tracking-ui.js';
export const PARCEL2GO_TRACKING_PATH = '/api/owner/parcel2go-tracking-review';
export const PARCEL2GO_TRACKING_FLAG = 'RUNVARA_QUIET_PARCEL2GO_TRACKING';
export const PARCEL2GO_TRACKING_CONFIG = 'RUNVARA_PARCEL2GO_TRACKING_CONFIG';
export const PARCEL2GO_TRACKING_APPROVAL_TYPE = 'protected_parcel2go_tracking';
const WORKSPACE = 'packsmart-solutions';
const TRACKING_SCHEMA = 'runvara-parcel2go-tracking-state/v1';
const bindingSchema = 'runvara-parcel2go-tracking-binding/v1';
const readSchema = 'runvara-parcel2go-tracking-read/v1';
const operationSchema = 'runvara-parcel2go-tracking-operation/v1';
const decisionSchema = 'runvara-parcel2go-tracking-decision/v1';
const permissions = new WeakMap(), completions = new WeakMap();
const MAX_COLLECTION_BYTES = 512 * 1024, MAX_READ_BYTES = 32 * 1024;
const uuid = x => typeof x === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const digest = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const reference = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(x);
const identifier = x => typeof x === 'string' && x.length > 0 && x.length <= 256 && x === x.trim() && !/[\x00-\x1f\x7f]/.test(x);
const evidenceReference = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(x);
const numericId = x => typeof x === 'string' && /^[1-9][0-9]{0,17}$/.test(x);
const parcelNumber = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(x);
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x));
const exact = (value, fields) => plain(value) && Reflect.ownKeys(value).length === fields.length && fields.every(field => {
  const d = Object.getOwnPropertyDescriptor(value, field); return d?.enumerable && Object.hasOwn(d, 'value');
});
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const deny = (code = 'UNAVAILABLE', status = 409) => { throw Object.assign(new Error('Parcel2Go tracking is unavailable. Review the saved outcome before another attempt.'), {code:'PARCEL2GO_TRACKING_' + code, status}); };
const privateHeaders = {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
const reply = (status, body) => new Response(JSON.stringify(body), {status, headers:{...privateHeaders, 'Content-Type':'application/json'}});
const without = (value, fields) => Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key)));
const bindingIdentity = value => without(value, ['status']);
const receiptDigest = value => hash(without(value, ['receiptDigest']));
const cooldownRequired = (row, now) => row.reason === 'PARCEL2GO_TRACKING_RETRY_AFTER_REVIEW_REQUIRED' ||
  row.retryAfter !== null && row.retryAfter !== undefined && Date.parse(row.retryAfter) > now;
const abortedError = () => Object.assign(new Error('Tracking request closed.'), {code:'PARCEL2GO_TRACKING_CLOSED',status:409});
// Abort the caller's wait as well as cancellable IO. Late resolutions remain
// observed, and every continuation must pass its synchronous authority guard.
function untilAbort(promise, signal) {
  return new Promise((resolve,reject) => {
    const abort=()=>reject(abortedError());
    if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(value=>{signal.removeEventListener('abort',abort);if(signal.aborted)abort();else resolve(value);},
      error=>{signal.removeEventListener('abort',abort);reject(error);});
  });
}

export const isParcel2GoTrackingPath = pathname => [PARCEL2GO_TRACKING_PAGE, PARCEL2GO_TRACKING_SCRIPT, PARCEL2GO_TRACKING_PATH].includes(pathname);
export function assertGenericTrackingDecisionAllowed(approval) {
  if (approval?.type === PARCEL2GO_TRACKING_APPROVAL_TYPE) deny('EXACT_APPROVAL_REQUIRED');
}

// Only this module can issue a permit. Store verification consumes it once.
// A JSON object, hash, fixture or externally constructed receipt cannot mint one.
export function assertParcel2GoTrackingPersistencePermit(permit, workspaceId, state) {
  const entry = permissions.get(permit); permissions.delete(permit);
  if (!entry || workspaceId !== WORKSPACE || entry.workspaceId !== workspaceId || state._revision !== entry.revision ||
      workspaceHash(structuredClone(state)) !== entry.fingerprint) deny('PERSISTENCE_INVALID');
  entry.assertCurrent();
  return Object.freeze({currentBytes:entry.currentBytes,signal:entry.signal});
}

function sourceState(state, now) {
  assertRetainedCarrierState(state, WORKSPACE, now);
  const value = state.channelData?.parcel2go?.tracking;
  return value ?? {schema:TRACKING_SCHEMA, workspaceId:WORKSPACE, bindings:[], reads:[]};
}

function putSource(state, tracking) {
  if (state.channelData !== undefined && !plain(state.channelData) || state.channelData?.parcel2go !== undefined && !plain(state.channelData.parcel2go)) deny('SOURCE_INVALID');
  state.channelData = {...(state.channelData ?? {}), parcel2go:{...(state.channelData?.parcel2go ?? {}), tracking}};
}

function assertNarrowChange(before, after) {
  if (before._revision !== after._revision || !uuid(before._revision)) deny('PERSISTENCE_INVALID');
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!['approvals', 'channelData', 'audit'].includes(key) && !same(before[key], after[key])) deny('PERSISTENCE_INVALID');
  }
  if (!same(without(before.channelData ?? {}, ['parcel2go']), without(after.channelData ?? {}, ['parcel2go'])) ||
      !same(without(before.channelData?.parcel2go ?? {}, ['tracking']), without(after.channelData?.parcel2go ?? {}, ['tracking']))) deny('PERSISTENCE_INVALID');
}

function issuePermit({before, after, auth, approvalId, requestId, phase, completion, assertCurrent, signal, now}) {
  assertCurrent(); assertNarrowChange(before, after);
  assertApprovalRequestActor(before, auth); assertApprovalRequestActor(after, {...auth, state:after});
  if (auth.session.workspaceId !== WORKSPACE || auth.user.role !== 'owner' || auth.user.id !== auth.session.sub) deny('OWNER_REQUIRED');
  const prior = sourceState(before, now), next = sourceState(after, now);
  if (bytes(next) > MAX_COLLECTION_BYTES || next.bindings.length > 20 || next.reads.length > 20) deny('CAPACITY');
  const otherApprovals = rows => rows.filter(row => row.id !== approvalId);
  if (!same(otherApprovals(before.approvals), otherApprovals(after.approvals))) deny('PERSISTENCE_INVALID');
  const beforeRun = prior.reads.filter(row => row.requestId === requestId), afterRun = next.reads.filter(row => row.requestId === requestId);
  if (beforeRun.length > 1 || afterRun.length > 1 || !same(prior.reads.filter(row => row.requestId !== requestId), next.reads.filter(row => row.requestId !== requestId))) deny('PERSISTENCE_INVALID');
  if (phase === 'prepare') {
    if (beforeRun.length || afterRun.length || !same(prior.reads, next.reads) || after.approvals.length !== before.approvals.length + 1) deny('PERSISTENCE_INVALID');
  } else if (phase === 'approve') {
    if (!same(prior.reads, next.reads)) deny('PERSISTENCE_INVALID');
  } else if (phase === 'reserve') {
    if (beforeRun.length || afterRun.length !== 1 || afterRun[0].status !== 'reserved' || !same(prior.bindings, next.bindings) || !same(before.approvals, after.approvals)) deny('PERSISTENCE_INVALID');
  } else if (phase === 'finish') {
    if (beforeRun.length !== 1 || beforeRun[0].status !== 'reserved' || afterRun.length !== 1 ||
        !['completed','unavailable'].includes(afterRun[0].status) || !same(prior.bindings, next.bindings) || !same(before.approvals, after.approvals)) deny('PERSISTENCE_INVALID');
    if (afterRun[0].status === 'completed') {
      const proof = completions.get(completion); completions.delete(completion);
      if (!proof || proof.requestId !== requestId || proof.bindingVersion !== afterRun[0].bindingVersion ||
          proof.rawResponseDigest !== afterRun[0].rawResponseDigest || proof.normalizedDigest !== afterRun[0].observation?.normalizedDigest) deny('COMPLETION_REQUIRED');
    } else if (completion !== undefined || afterRun[0].observation !== null || afterRun[0].transportAssurance !== null) deny('PERSISTENCE_INVALID');
  } else if (phase === 'revoke') {
    if (!same(prior.bindings, next.bindings) || afterRun.length !== beforeRun.length ||
        beforeRun.length && !(same(beforeRun, afterRun) || beforeRun[0].status === 'reserved' && afterRun[0].status === 'revoked')) deny('PERSISTENCE_INVALID');
  } else deny('PERSISTENCE_INVALID');
  if (!Array.isArray(before.audit) || !Array.isArray(after.audit) || after.audit.length !== before.audit.length + 1 ||
      !same(after.audit.slice(1), before.audit) || after.audit[0]?.actor !== auth.session.sub || !date(after.audit[0]?.createdAt)) deny('PERSISTENCE_INVALID');
  const permit = Object.freeze({});
  permissions.set(permit, {workspaceId:WORKSPACE, revision:after._revision, fingerprint:workspaceHash(structuredClone(after)),
    currentBytes:bytes(before), assertCurrent, signal});
  return permit;
}

function owner(auth, now) {
  assertQuietOwnerWorkspace(auth);
  const user = auth.state.users.find(row => row.id === auth.session.sub);
  if (!user || user.active !== true || user.role !== 'owner' || user.passwordChangeRequired !== false ||
      user.sessionVersion !== auth.session.sessionVersion || !Number.isSafeInteger(auth.session.sessionVersion) || auth.session.sessionVersion < 1 ||
      !Number.isSafeInteger(auth.session.exp) || auth.session.exp * 1000 <= now || !uuid(auth.state._revision)) deny('OWNER_REQUIRED', 403);
  return {...auth, user};
}

function orderIdentity(state, internalId) {
  if (!Array.isArray(state.orders) || state.orders.length > 5000 || !Array.isArray(state.connections)) deny('ORDER_BINDING_INVALID');
  const rows = state.orders.filter(row => row?.id === internalId);
  if (rows.length !== 1) deny('ORDER_BINDING_INVALID');
  const order = rows[0];
  if (!evidenceInWorkspace(order, WORKSPACE) || !['shopify','ebay'].includes(order.provider) || !identifier(order.externalId)) deny('ORDER_BINDING_INVALID');
  const links = state.connections.filter(row => row?.provider === order.provider);
  const linkedAccount = links.length === 1 ? links[0].metadata?.shopDomain ?? links[0].metadata?.account : undefined;
  const account = order.shopDomain ?? order.accountId ?? order.account ?? linkedAccount;
  if (!identifier(account) || linkedAccount !== undefined && linkedAccount !== account || links.some(row => !evidenceInWorkspace(row, WORKSPACE))) deny('ORDER_BINDING_INVALID');
  if (state.orders.filter(row => row?.provider === order.provider && row.externalId === order.externalId &&
      (row.shopDomain ?? row.accountId ?? row.account ?? linkedAccount) === account).length !== 1) deny('ORDER_BINDING_INVALID');
  return {internalId, provider:order.provider, account, externalId:order.externalId};
}

function credentialLink(state, config, now) {
  const binding = config.trustedBinding;
  if (!Array.isArray(state.connections) || !Array.isArray(state.parcel2goLiveQuoteRuns)) deny('CREDENTIAL_BINDING_INVALID');
  const rows = state.connections.filter(row => row?.provider === 'parcel2go-live' || row?.id === binding.connectionId);
  const receipts = state.parcel2goLiveQuoteRuns.filter(row => row?.requestId === config.credentialAdmissionRequestId);
  if (rows.length !== 1 || receipts.length !== 1) deny('CREDENTIAL_BINDING_INVALID');
  const connection = rows[0], receipt = receipts[0];
  if (![connection, connection.metadata, receipt].every(row => evidenceInWorkspace(row, WORKSPACE)) || connection.provider !== 'parcel2go-live' ||
      connection.id !== binding.connectionId || !same(connection.metadata, {account:binding.accountId, environment:'live', admissionRequestId:config.credentialAdmissionRequestId}) ||
      receipt.operation !== 'admit_credentials' || receipt.status !== 'completed' || receipt.environment !== 'live' || receipt.connectionId !== binding.connectionId ||
      receipt.accountId !== binding.accountId || receipt.termsReference !== config.termsReference || !digest(receipt.admissionSessionFingerprint) ||
      receipt.fingerprint !== hash(['live-credential-admission/v1', binding, receipt.admissionSessionFingerprint]) || receipt.connectionHash !== hash(connection) ||
      hash(receipt) !== config.expectedCredentialReceiptHash || !date(receipt.completedAt) || !date(receipt.expiresAt) ||
      Date.parse(receipt.completedAt) > now || Date.parse(receipt.completedAt) >= Date.parse(receipt.expiresAt) ||
      typeof connection.encryptedCredentials !== 'string' || !connection.encryptedCredentials.startsWith('v1.') || connection.encryptedCredentials.length > 32768) deny('CREDENTIAL_BINDING_INVALID');
  return {generation:hash(connection), envelope:{schema:'runvara-parcel2go-live-credentials/v1', binding,
    encryptedCredentials:connection.encryptedCredentials}};
}

function normalizedTime(value, now) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) deny('DECLARATION_INVALID');
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time < 0 || time > now) deny('DECLARATION_INVALID');
  // Reject calendar overflow instead of accepting Date's coercion into March.
  const datePart = value.slice(0,10), [year, month, day] = datePart.split('-').map(Number);
  const [hour,minute,second]=value.slice(11,19).split(':').map(Number),offset=value.endsWith('Z')?'Z':value.slice(-6);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year,month,0)).getUTCDate() ||
      hour>23 || minute>59 || second>59 || offset==='-00:00' || offset!=='Z' &&
      (Number(offset.slice(1,3))>14 || Number(offset.slice(4))>59 || Number(offset.slice(1,3))===14 && Number(offset.slice(4))!==0)) deny('DECLARATION_INVALID');
  return new Date(time).toISOString();
}

function declaration(input, config, now) {
  if (!exact(input, ['targetHash','parcelCount','bookedAt','generationStartedAt','evidenceRef','acknowledgedOwnerReviewed','reuseBindingId','reuseBindingVersion']) ||
      input.targetHash !== hash(config.target) || input.parcelCount !== 1 || input.acknowledgedOwnerReviewed !== true || !evidenceReference(input.evidenceRef) ||
      !(input.reuseBindingId === null && input.reuseBindingVersion === null || typeof input.reuseBindingId === 'string' && /^p2g_binding_[a-f0-9-]{36}$/.test(input.reuseBindingId) && digest(input.reuseBindingVersion))) deny('DECLARATION_INVALID');
  const bookedAt = normalizedTime(input.bookedAt, now), generationStartedAt = normalizedTime(input.generationStartedAt, now);
  if (bookedAt !== null && generationStartedAt !== null && Date.parse(generationStartedAt) < Date.parse(bookedAt)) deny('DECLARATION_INVALID');
  return {...input, bookedAt, generationStartedAt};
}

function requestUsedElsewhere(state, config) {
  for (const key of ['parcel2goLiveQuoteRuns','parcel2goSandboxRuns']) {
    if (state[key] !== undefined && !Array.isArray(state[key])) deny('SOURCE_INVALID');
    if ((state[key] ?? []).some(row => row?.requestId === config.requestId)) deny('REQUEST_SPENT');
  }
  if (state.approvals.some(row => row?.requestIdentity?.requestId === config.requestId && row.type !== PARCEL2GO_TRACKING_APPROVAL_TYPE)) deny('REQUEST_SPENT');
}

function currentBinding(tracking, order) {
  const rows = tracking.bindings.filter(row => row.status === 'active' && row.order.internalId === order.internalId);
  if (rows.length > 1) deny('BINDING_INVALID');
  return rows[0] ?? null;
}

function sameTarget(binding, config, order, generation) {
  return same(binding.order, order) && binding.connectionId === config.trustedBinding.connectionId && binding.accountId === config.trustedBinding.accountId &&
    binding.environment === 'live' && binding.orderLineId === config.target.orderLineId && binding.parcelNumber === config.target.expectedParcelNumber &&
    binding.parcelCount === 1 && binding.credentialGeneration === generation && binding.credentialReceiptHash === config.expectedCredentialReceiptHash &&
    binding.credentialAdmissionRequestId === config.credentialAdmissionRequestId;
}

function makeBinding(auth, config, declared, tracking, credentials, now) {
  const order = orderIdentity(auth.state, config.target.internalOrderId), previous = currentBinding(tracking, order);
  if (declared.reuseBindingId !== null) {
    if (!previous || previous.id !== declared.reuseBindingId || previous.version !== declared.reuseBindingVersion ||
        !sameTarget(previous, config, order, credentials.generation) || previous.bookedAt !== declared.bookedAt ||
        previous.generationStartedAt !== declared.generationStartedAt || previous.evidenceRef !== declared.evidenceRef) deny('BINDING_CHANGED');
    return {binding:structuredClone(previous), reused:true};
  }
  if (tracking.bindings.length >= 20 || tracking.bindings.some(row => row.status === 'proposed' && row.order.internalId === order.internalId)) deny('CAPACITY');
  if (previous && declared.generationStartedAt !== null) {
    const priorTimes = tracking.bindings.filter(row => row.order.internalId === order.internalId).map(row => Date.parse(row.generationStartedAt ?? row.bookedAt)).filter(Number.isFinite);
    if (priorTimes.some(value => value >= Date.parse(declared.generationStartedAt))) deny('BOOKING_GENERATION_INVALID');
  }
  const binding = {schema:bindingSchema, id:'p2g_binding_' + randomUUID(), workspaceId:WORKSPACE, order,
    ...config.trustedBinding, credentialAdmissionRequestId:config.credentialAdmissionRequestId, credentialReceiptHash:config.expectedCredentialReceiptHash,
    credentialGeneration:credentials.generation, orderLineId:config.target.orderLineId, parcelNumber:config.target.expectedParcelNumber, parcelCount:1,
    generation:randomUUID(), bookedAt:declared.bookedAt, generationStartedAt:declared.generationStartedAt, evidenceRef:declared.evidenceRef,
    linkAssurance:'owner_reviewed', reviewedBy:auth.session.sub, reviewedAt:new Date(now).toISOString(), predecessorId:previous?.id ?? null,
    status:'proposed'};
  binding.version = trackingBindingVersion(binding);
  return {binding, reused:false};
}

function makeIntent(auth, config, binding, now) {
  const operation = {schema:operationSchema, permission:'one_tracking_read_only', workspaceId:WORKSPACE, requestId:config.requestId,
    ownerId:auth.session.sub, sessionVersion:auth.session.sessionVersion, sessionFingerprint:hash(auth.session), issuedAt:new Date(now).toISOString(),
    bindingId:binding.id, bindingVersion:binding.version, connectionId:binding.connectionId, accountId:binding.accountId, environment:'live',
    credentialAdmissionRequestId:config.credentialAdmissionRequestId, credentialReceiptHash:config.expectedCredentialReceiptHash,
    credentialGeneration:binding.credentialGeneration, termsReference:config.termsReference, reviewBasisRevision:auth.state._revision,
    expiresAt:new Date(Math.min(Date.parse(config.expiresAt),auth.session.exp*1000)).toISOString(), maxTokenRequests:1,maxTrackingRequests:1,
    maxSpendMinor:0,maxAiRequests:0,bookingAllowed:false,labelsAllowed:false,messagesAllowed:false};
  const payload = {operation, operationHash:hash(operation), binding:structuredClone(binding)};
  const approval = {id:'approval_' + randomUUID(), type:PARCEL2GO_TRACKING_APPROVAL_TYPE,workspaceId:WORKSPACE,
    action:'Review one Parcel2Go tracking read',reason:'Exact owner review; no booking, messages or AI spending',financialImpact:0,
    expectedBenefit:'Review saved carrier evidence',risk:'One provider tracking read after separate confirmation',source:'parcel2go-tracking-review',
    payload,evidence:[],agentId:auth.session.sub,requestedBy:auth.session.sub,revision:1,history:[],status:'pending',workStatus:'REQUIRES APPROVAL',
    createdAt:operation.issuedAt,decidedAt:null,decidedBy:null,executedExternally:false,executionStatus:'not_connected',revocation:null};
  return {requestId:config.requestId,approval,contentSha256:hash({type:approval.type,payload})};
}

function readApproval(auth, config, now, {allowExpired=false}={}) {
  const rows = auth.state.approvals.filter(row => row?.requestIdentity?.requestId === config.requestId);
  if (rows.length > 1) deny('APPROVAL_INVALID');
  if (!rows.length) return null;
  const row = rows[0], operation = row.payload?.operation, identity = row.requestIdentity;
  const fields = ['schema','permission','workspaceId','requestId','ownerId','sessionVersion','sessionFingerprint','issuedAt','bindingId','bindingVersion',
    'connectionId','accountId','environment','credentialAdmissionRequestId','credentialReceiptHash','credentialGeneration','termsReference','reviewBasisRevision',
    'expiresAt','maxTokenRequests','maxTrackingRequests','maxSpendMinor','maxAiRequests','bookingAllowed','labelsAllowed','messagesAllowed'];
  if (row.type !== PARCEL2GO_TRACKING_APPROVAL_TYPE || row.workspaceId !== WORKSPACE || row.requestedBy !== auth.session.sub || row.revision !== 1 ||
      !exact(row.payload,['operation','operationHash','binding']) || !exact(operation,fields) || operation.schema !== operationSchema ||
      operation.permission !== 'one_tracking_read_only' || operation.workspaceId !== WORKSPACE || operation.requestId !== config.requestId ||
      operation.ownerId !== auth.session.sub || operation.sessionVersion !== auth.session.sessionVersion || operation.sessionFingerprint !== hash(auth.session) ||
      operation.connectionId !== config.trustedBinding.connectionId || operation.accountId !== config.trustedBinding.accountId || operation.environment !== 'live' ||
      operation.credentialAdmissionRequestId !== config.credentialAdmissionRequestId || operation.credentialReceiptHash !== config.expectedCredentialReceiptHash ||
      operation.termsReference !== config.termsReference || !digest(operation.credentialGeneration) || !uuid(operation.reviewBasisRevision) ||
      !date(operation.issuedAt) || !date(operation.expiresAt) || Date.parse(operation.issuedAt) > now || Date.parse(operation.expiresAt) <= Date.parse(operation.issuedAt) ||
      Date.parse(operation.expiresAt) > Date.parse(config.expiresAt) || Date.parse(operation.expiresAt) > auth.session.exp*1000 ||
      !allowExpired && Date.parse(operation.expiresAt) <= now || operation.maxTokenRequests !== 1 || operation.maxTrackingRequests !== 1 ||
      operation.maxSpendMinor !== 0 || operation.maxAiRequests !== 0 || operation.bookingAllowed !== false || operation.labelsAllowed !== false || operation.messagesAllowed !== false ||
      row.payload.operationHash !== hash(operation) || identity?.schema !== 'runvara-approval-request/v1' || identity.workspaceId !== WORKSPACE ||
      identity.actorId !== auth.session.sub || identity.contentSha256 !== hash({type:row.type,payload:row.payload}) ||
      !['pending','approved'].includes(row.status) || row.executedExternally !== false || row.executionStatus !== 'not_connected' ||
      operation.bindingId !== row.payload.binding.id || operation.bindingVersion !== row.payload.binding.version ||
      trackingBindingVersion(row.payload.binding) !== row.payload.binding.version) deny('APPROVAL_INVALID');
  const state = sourceState(auth.state, now), binding = state.bindings.filter(value => value.id === operation.bindingId);
  if (binding.length !== 1 || binding[0].version !== operation.bindingVersion || !same(bindingIdentity(binding[0]),bindingIdentity(row.payload.binding))) deny('BINDING_CHANGED');
  if (row.status === 'approved') {
    const expected = {schema:decisionSchema,operationHash:row.payload.operationHash,sessionFingerprint:hash(auth.session),ownerId:auth.session.sub,
      workspaceId:WORKSPACE,revision:1,decision:'approved',at:row.decidedAt};
    if (!same(row.decisionEvidence,expected) || !date(row.decidedAt) || Date.parse(row.decidedAt) < Date.parse(operation.issuedAt) || Date.parse(row.decidedAt) > now || row.decidedBy !== auth.session.sub) deny('APPROVAL_INVALID');
  }
  return row;
}

function initialRead(auth, config, approval, binding, now) {
  const row = {schema:readSchema,id:'p2g_read_'+config.requestId,requestId:config.requestId,workspaceId:WORKSPACE,provider:'parcel2go',
    connectionId:binding.connectionId,accountId:binding.accountId,environment:'live',bindingId:binding.id,bindingVersion:binding.version,bindingGeneration:binding.generation,
    credentialAdmissionRequestId:config.credentialAdmissionRequestId,credentialReceiptHash:config.expectedCredentialReceiptHash,credentialGeneration:binding.credentialGeneration,
    approvalId:approval.id,operationHash:approval.payload.operationHash,predecessorRevision:auth.state._revision,actorId:auth.session.sub,
    sessionVersion:auth.session.sessionVersion,sessionFingerprint:hash(auth.session),reservedAt:new Date(now).toISOString(),finishedAt:null,status:'reserved',reason:'awaiting_result',
    retryAfter:null,source:null,transportAssurance:null,linkAssurance:'owner_reviewed',rawResponseDigest:null,observation:null};
  row.receiptDigest = receiptDigest(row); return row;
}

function validConfig(env, now) {
  let config;
  try {
    const text = env[PARCEL2GO_TRACKING_CONFIG];
    if (typeof text !== 'string' || Buffer.byteLength(text) > 8192) deny('CONFIG_INVALID');
    config = metaStrictJson(Buffer.from(text));
  } catch { deny('CONFIG_INVALID'); }
  if (!exact(config,['schema','requestId','trustedBinding','expectedClientId','credentialAdmissionRequestId','expectedCredentialReceiptHash','termsReference','target','expiresAt','scope']) ||
      config.schema !== 'runvara-parcel2go-tracking-activation/v1' || !uuid(config.requestId) || !uuid(config.credentialAdmissionRequestId) ||
      config.requestId === config.credentialAdmissionRequestId || !digest(config.expectedCredentialReceiptHash) || !reference(config.termsReference) ||
      typeof config.expectedClientId !== 'string' || !/^[^\x00-\x20\x7f]{8,4096}$/.test(config.expectedClientId) || config.scope !== 'one_tracking_read_only' ||
      !exact(config.trustedBinding,['workspaceId','connectionId','accountId','environment']) || config.trustedBinding.workspaceId !== WORKSPACE ||
      config.trustedBinding.environment !== 'live' || !reference(config.trustedBinding.connectionId) || !reference(config.trustedBinding.accountId) ||
      !exact(config.target,['internalOrderId','orderLineId','expectedParcelNumber','parcelCount']) || !identifier(config.target.internalOrderId) ||
      !numericId(config.target.orderLineId) || !parcelNumber(config.target.expectedParcelNumber) || config.target.parcelCount !== 1 ||
      !date(config.expiresAt) || !Number.isSafeInteger(now) || Date.parse(config.expiresAt)-now > 300000) deny('CONFIG_INVALID');
  return config;
}

// Authentication precedes body consumption. This Node-to-Fetch adapter is used
// only for the three exact protected paths, inside normal server request tracking.
function requestBody(req) {
  let pending, ended=false;
  const cleanup=()=>{req.off('readable',read);req.off('end',read);req.off('error',error);};
  const settle=()=>{const old=pending;pending=null;cleanup();old?.resolve();};
  const error=()=>{pending?.controller.error(Error('Request closed'));settle();};
  function read(){if(!pending)return;try{const chunk=req.read(4097);if(chunk!==null){pending.controller.enqueue(new Uint8Array(chunk));settle();}
    else if(req.readableEnded){pending.controller.close();ended=true;settle();}}catch{error();}}
  const stream=new ReadableStream({pull(controller){return new Promise(resolve=>{pending={controller,resolve};req.on('readable',read);req.on('end',read);req.on('error',error);read();});},
    cancel(){ended=true;settle();req.pause();}},{highWaterMark:0});
  return {stream,close(){if(!ended){pending?.controller.close();ended=true;settle();req.pause();}}};
}

export function createParcel2GoTrackingOwnerMount({env={},store,withWorkspaceLock,now=Date.now,monotonic=()=>performance.now()}={}) {
  const flag=env[PARCEL2GO_TRACKING_FLAG]??'disabled/v1';
  if(flag==='disabled/v1')return null;
  if(flag!=='enabled/v1'||env.RUNVARA_STARTUP_MODE!=='quiet'||env.RUNVARA_QUIET_OWNER_WORKSPACE!=='enabled/v1')deny('CONFIG_INVALID');
  const start=now(),startMono=monotonic(),config=validConfig(env,start),expiry=Date.parse(config.expiresAt);
  if(!Number.isFinite(startMono))deny('CONFIG_INVALID');
  if(expiry<=start)return null;
  let origin;
  try{const u=new URL(env.APP_PUBLIC_URL);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/')deny('CONFIG_INVALID');origin=u.origin;}catch{deny('CONFIG_INVALID');}
  if(store?.provider!=='supabase'||typeof store.get!=='function'||typeof store.save!=='function'||typeof withWorkspaceLock!=='function'||
      typeof env.SESSION_SECRET!=='string'||env.SESSION_SECRET.length<32||typeof env.CREDENTIALS_KEY!=='string'||env.CREDENTIALS_KEY.length<32)deny('CONFIG_INVALID');
  const key=env.CREDENTIALS_KEY,authenticate=createCredentialOwnerAuth({enabled:true,store,sessionSecret:env.SESSION_SECRET,now});
  let closed=false,stopped=false,expired=false,last=start,lastMono=startMono,runner;
  const attempts=new Set(),active=new Set(),executing=new Set();
  const stopTransport=()=>{stopped=true;runner?.close();for(const controller of executing)controller.abort();};
  const close=()=>{closed=true;stopTransport();for(const controller of active)controller.abort();};
  const clock=(effect=true)=>{
    const time=now(),mono=monotonic();
    if(!Number.isSafeInteger(time)||!Number.isFinite(mono)||time<last||mono<lastMono){stopTransport();deny('CLOCK_INVALID');}
    last=time;lastMono=mono;
    if(time>=expiry||mono-startMono>=expiry-start){expired=true;runner?.close();}
    if(closed||effect&&(stopped||expired))deny(expired?'EXPIRED':'CLOSED');
    return time;
  };
  const authorize=async(request,effect=true)=>{
    clock(effect);const auth=owner(await authenticate({headers:Object.fromEntries(request.headers),signal:request.signal}),clock(effect));
    if(request.signal.aborted)deny('CLOSED');
    assertApprovalRequestActor(auth.state,auth);requestUsedElsewhere(auth.state,config);sourceState(auth.state,clock(effect));
    return auth;
  };
  const bound=(auth,effect=true)=>{
    const time=clock(effect),credentials=credentialLink(auth.state,config,time),order=orderIdentity(auth.state,config.target.internalOrderId);
    const tracking=sourceState(auth.state,time),approval=readApproval(auth,config,time,{allowExpired:!effect});
    if(approval&&(approval.payload.operation.credentialGeneration!==credentials.generation||!sameTarget(approval.payload.binding,config,order,credentials.generation)))deny('BINDING_CHANGED');
    return {time,credentials,order,tracking,approval};
  };

  const bindingView=binding=>binding?{id:binding.id,version:binding.version,bookedAt:binding.bookedAt,generationStartedAt:binding.generationStartedAt,
    evidenceRef:binding.evidenceRef,linkAssurance:'owner_reviewed'}:null;
  const view=auth=>{
    const context=bound(auth,false),{tracking,approval,order,credentials}=context;
    const reads=tracking.reads.filter(row=>row.requestId===config.requestId),read=reads[0],revoked=Boolean(approval?.revocation)||stopped;
    if(reads.length>1)deny('SOURCE_INVALID');
    let status=read?.status??approval?.status??'input_required';
    if(read?.status==='reserved'&&(!approval||expired||revoked))status='indeterminate';
    if(revoked&&status!=='completed'&&status!=='unavailable')status='revoked';
    else if(expired&&!read)status='expired';
    else if(attempts.has('execute')&&!read)status='indeterminate';
    const current=currentBinding(tracking,order),reusable=current&&sameTarget(current,config,order,credentials.generation)?current:null;
    const live=!expired&&!revoked&&!closed;
    const uncertain=tracking.reads.some(row=>row.status==='reserved');
    const cooldown=tracking.reads.some(row=>cooldownRequired(row,context.time));
    return {schema:'runvara-parcel2go-tracking-review/v1',requestId:config.requestId,status,approvalId:approval?.id??null,revision:approval?.revision??null,
      operationHash:approval?.payload.operationHash??null,expiresAt:approval?.payload.operation.expiresAt??config.expiresAt,
      remainingMs:Math.max(0,Math.floor(Math.min(expiry-context.time,expiry-start-(lastMono-startMono),auth.session.exp*1000-context.time))),
      target:{...order,internalOrderId:order.internalId,orderLineId:config.target.orderLineId,parcelNumberMasked:'…'+config.target.expectedParcelNumber.slice(-4),parcelCount:1,targetHash:hash(config.target)},
      binding:bindingView(approval?.payload.binding),reusableBinding:bindingView(reusable),
      canPrepare:live&&!approval&&!attempts.has('prepare')&&!uncertain&&!cooldown&&tracking.reads.length<20,
      canApprove:live&&approval?.status==='pending'&&!attempts.has('approve'),
      canExecute:live&&approval?.status==='approved'&&!read&&!attempts.has('execute')&&!uncertain&&!cooldown,
      canRevoke:!closed&&Boolean(approval)&&!approval.revocation,
      result:read?{status:read.status,reason:read.reason,finishedAt:read.finishedAt,fetchedAt:read.observation?.fetchedAt??null,
        reportedStage:read.observation?.reportedStage??null,interpretation:read.observation?
          read.observation.interpretation.kind+' ('+read.observation.interpretation.qualification+')':null,
        eventAt:read.observation?.interpretation.eventAt??null}:null,
      automaticWorkPaused:true,maxTokenRequests:1,maxTrackingRequests:1,maxAiRequests:0,maxSpendMinor:0};
  };

  const save=async({before,after,auth,phase,assertCurrent,completion,signal,acknowledgementRequired=false})=>{
    const approval=after.approvals.find(row=>row.requestIdentity?.requestId===config.requestId);
    if(!approval)deny('APPROVAL_INVALID');
    const permit=issuePermit({before,after,auth,approvalId:approval.id,requestId:config.requestId,phase,assertCurrent,completion,signal,now:now()});
    let saved;
    try{saved=await untilAbort(store.save(WORKSPACE,after,{ownedSnapshot:true,parcel2goTrackingPermit:permit,beforeEffects:assertCurrent,beforeCommit:assertCurrent}),signal);}
    catch{if(acknowledgementRequired)deny('RESERVATION_UNCONFIRMED');}
    assertCurrent();
    const latest=await untilAbort(store.get(WORKSPACE,{exactSnapshot:true}),signal);assertCurrent(latest);
    if(!same(latest.channelData?.parcel2go?.tracking,after.channelData?.parcel2go?.tracking)||
        !same(latest.approvals.find(row=>row.id===approval.id),approval))deny('SAVE_UNCONFIRMED');
    if(saved&&!same(saved,latest))deny('STATE_CHANGED');
    return latest;
  };

  async function handleRequest(request) {
    let timer,reader;
    const controller=new AbortController();active.add(controller);
    const abort=()=>controller.abort();request.signal.addEventListener('abort',abort,{once:true});
    const began=monotonic();let budget=2000;
    const check=(effect=true)=>{if(controller.signal.aborted||request.signal.aborted||monotonic()-began>=budget)deny('CLOSED');return clock(effect);};
    const scoped=new Request(request.url,{method:request.method,headers:request.headers,signal:controller.signal,
      ...(request.body?{body:request.body,duplex:'half'}:{})});
    const authenticated=async(effect=true)=>{check(effect);const auth=await untilAbort(authorize(scoped,effect),controller.signal);check(effect);return auth;};
    const setBudget=(ms,authorityUntil=Infinity)=>{budget=ms;clearTimeout(timer);timer=setTimeout(()=>controller.abort(),Math.max(1,
      Math.min(ms-(monotonic()-began),authorityUntil-now(),authorityUntil-start-(monotonic()-startMono))));};
    const parse=async()=>{
      reader=scoped.body?.getReader();if(!reader)deny('INPUT_INVALID');let length=0,count=0;const chunks=[];
      for(;;){check(false);const value=await untilAbort(reader.read(),controller.signal);check(false);if(value.done)break;
        if(!(value.value instanceof Uint8Array)||!value.value.byteLength||++count>128||(length+=value.value.byteLength)>4096)deny('INPUT_INVALID');chunks.push(value.value);}
      return metaStrictJson(Buffer.concat(chunks));
    };
    try {
      setBudget(2000);
      const url=new URL(scoped.url);
      if(closed||url.origin!==origin||url.search||url.hash||!isParcel2GoTrackingPath(url.pathname)||
          !['GET','POST'].includes(scoped.method)||url.pathname!==PARCEL2GO_TRACKING_PATH&&scoped.method!=='GET')return reply(404,{error:'Unavailable'});
      if(scoped.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(scoped.headers.get('sec-fetch-site')))return reply(403,{error:'Origin refused'});
      const initial=await authenticated(false);
      if(scoped.method==='GET') {
        const result=view(initial);check(false);
        if(url.pathname!==PARCEL2GO_TRACKING_PATH){
          const asset=url.pathname===PARCEL2GO_TRACKING_PAGE?'../../parcel2go-owner-tracking.html':'../../parcel2go-tracking-ui.js';
          return new Response(readFileSync(new URL(asset,import.meta.url)),{headers:{...privateHeaders,'Content-Type':url.pathname===PARCEL2GO_TRACKING_PAGE?'text/html; charset=utf-8':'text/javascript; charset=utf-8'}});
        }
        return reply(200,result);
      }
      if(scoped.headers.get('origin')!==origin||scoped.headers.get('x-csrf-token')!==initial.session.csrf||typeof initial.session.csrf!=='string'||initial.session.csrf.length<16||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(scoped.headers.get('content-type')??''))return reply(403,{error:'Request refused'});
      const body=await parse();
      if(!plain(body)||body.requestId!==config.requestId)deny('INPUT_INVALID');
      if(body.action==='prepare'){
        if(!exact(body,['action','requestId','declaration']))deny('INPUT_INVALID');
      }else if(!['approve','execute','revoke'].includes(body.action)||!exact(body,['action','requestId','approvalId','confirmation'])||
          !exact(body.confirmation,body.action==='approve'?['revision','operationHash','confirmed']:['operationHash','confirmed'])||
          body.confirmation.confirmed!==true||!digest(body.confirmation.operationHash)||body.action==='approve'&&body.confirmation.revision!==1)deny('INPUT_INVALID');
      setBudget(body.action==='execute'?15000:5000,body.action==='revoke'?Infinity:Math.min(expiry,initial.session.exp*1000));
      if(body.action==='execute')executing.add(controller);
      if(body.action==='revoke'){
        // An authenticated, exact stop is effective locally before awaiting a
        // lock held by an in-flight read. Durable closure is reported separately.
        const row=readApproval(initial,config,check(false),{allowExpired:true});
        if(!row||body.approvalId!==row.id||body.confirmation.operationHash!==row.payload.operationHash)deny('APPROVAL_INVALID');
        stopTransport();
      }
      const result=await untilAbort(withWorkspaceLock(WORKSPACE,async()=>{
        const effect=body.action!=='revoke',auth=await authenticated(effect);
        if(hash(auth.session)!==hash(initial.session))deny('SESSION_CHANGED');
        const context=bound(auth,effect),{tracking,credentials,approval}=context;
        const guard=state=>{
          check(effect);const a=owner({...auth,state:state??auth.state},now());
          if(hash(a.session)!==hash(initial.session))deny('SESSION_CHANGED');
          const c=bound(a,effect);if(c.credentials.generation!==credentials.generation)deny('CREDENTIAL_BINDING_INVALID');
          if(approval&&c.approval?.payload.operationHash!==approval.payload.operationHash)deny('APPROVAL_INVALID');
          return true;
        };
        if(body.action==='prepare'){
          const declared=declaration(body.declaration,config,check());
          if(approval){
            const b=approval.payload.binding;
            if(b.bookedAt!==declared.bookedAt||b.generationStartedAt!==declared.generationStartedAt||b.evidenceRef!==declared.evidenceRef||approval.revocation)deny('APPROVAL_INVALID');
            return view(auth);
          }
          if(attempts.has('prepare')||tracking.reads.length>=20||tracking.reads.some(row=>row.status==='reserved'||cooldownRequired(row,check())))deny('REQUEST_SPENT');
          const made=makeBinding(auth,config,declared,tracking,credentials,check()),intent=makeIntent(auth,config,made.binding,check());
          attempts.add('prepare');
          let confirmed;
          await untilAbort(createApprovalRequest({store,auth,intent,initialSnapshot:auth.state,readBack:async()=>{confirmed=await authenticated();return confirmed.state;},
            admit(state){guard(state);const next=structuredClone(tracking);if(!made.reused)next.bindings.push(made.binding);putSource(state,next);},
            beforeSave(state){const assertCurrent=candidate=>{check();owner({...auth,state:candidate??state},now());credentialLink(candidate??state,config,now());
              const row=(candidate??state).approvals.find(value=>value.id===intent.approval.id);if(!row||hash(row.payload)!==hash(intent.approval.payload))deny('APPROVAL_INVALID');return true;};
              return {beforeEffects:assertCurrent,beforeCommit:assertCurrent,parcel2goTrackingPermit:issuePermit({before:auth.state,after:state,auth,
                approvalId:intent.approval.id,requestId:config.requestId,phase:'prepare',assertCurrent,signal:controller.signal,now:check()})};}}),controller.signal);
          const latest=confirmed??await authenticated();check();return view(latest);
        }
        if(!approval||approval.id!==body.approvalId||approval.payload.operationHash!==body.confirmation.operationHash)deny('APPROVAL_INVALID');
        if(body.action==='revoke'){
          if(approval.revocation)return {...view(auth),localStopped:true,durableStopped:true};
          const next=structuredClone(auth.state),row=next.approvals.find(value=>value.id===approval.id),at=new Date(check(false)).toISOString();
          row.revocation={schema:'runvara-parcel2go-tracking-revocation/v1',requestId:config.requestId,operationHash:approval.payload.operationHash,workspaceId:WORKSPACE,
            actorId:auth.session.sub,sessionFingerprint:hash(auth.session),at};row.history.push({revision:1,status:'revoked',actor:auth.session.sub,at});
          const source=structuredClone(tracking);source.reads=source.reads.map(value=>{
            if(value.requestId!==config.requestId||value.status!=='reserved')return value;
            const out={...value,status:'revoked',reason:'permission_revoked',finishedAt:at};out.receiptDigest=receiptDigest(out);return out;
          });putSource(next,source);
          addAudit(next,{type:'parcel2go_tracking_revoked',actor:auth.session.sub,createdAt:at,detail:{requestId:config.requestId,approvalId:approval.id,operationHash:approval.payload.operationHash}});
          const latest=await save({before:auth.state,after:next,auth,phase:'revoke',assertCurrent:guard,signal:controller.signal});
          return {...view({...auth,state:latest}),localStopped:true,durableStopped:true};
        }
        if(approval.revocation)deny('REVOKED');
        if(body.action==='approve'){
          if(approval.status!=='pending'||attempts.has('approve'))deny('REQUEST_SPENT');
          attempts.add('approve');const next=structuredClone(auth.state),row=next.approvals.find(value=>value.id===approval.id),at=new Date(check()).toISOString();
          row.status='approved';row.decidedAt=at;row.decidedBy=auth.session.sub;row.workStatus='BLOCKED';
          row.decisionEvidence={schema:decisionSchema,operationHash:approval.payload.operationHash,sessionFingerprint:hash(auth.session),ownerId:auth.session.sub,
            workspaceId:WORKSPACE,revision:1,decision:'approved',at};row.history.push({revision:1,status:'approved',actor:auth.session.sub,at});
          const source=structuredClone(tracking),selected=source.bindings.find(value=>value.id===approval.payload.operation.bindingId);
          if(!selected)deny('BINDING_CHANGED');
          if(selected.status==='proposed'){
            const prior=currentBinding(source,selected.order);
            if((prior?.id??null)!==selected.predecessorId)deny('BINDING_CHANGED');
            if(prior)prior.status='superseded';selected.status='active';
          }else if(selected.status!=='active')deny('BINDING_CHANGED');
          putSource(next,source);addAudit(next,{type:'parcel2go_tracking_approved',actor:auth.session.sub,createdAt:at,
            detail:{requestId:config.requestId,approvalId:approval.id,operationHash:approval.payload.operationHash}});
          const latest=await save({before:auth.state,after:next,auth,phase:'approve',assertCurrent:guard,signal:controller.signal});return view({...auth,state:latest});
        }
        if(approval.status!=='approved'||attempts.has('execute')||tracking.reads.length>=20||tracking.reads.some(row=>row.requestId===config.requestId||row.approvalId===approval.id||row.status==='reserved'||cooldownRequired(row,check())))deny('REQUEST_SPENT');
        const binding=tracking.bindings.find(value=>value.id===approval.payload.operation.bindingId);
        if(!binding||binding.status!=='active'||currentBinding(tracking,binding.order)?.id!==binding.id)deny('BINDING_CHANGED');
        // Reserve maximum normalized growth before dispatch, including primary
        // storage/read envelopes. A response cannot consume unreserved capacity.
        if(bytes(tracking)+MAX_READ_BYTES+8192>MAX_COLLECTION_BYTES||bytes(auth.state)+MAX_READ_BYTES+32768>=2097152)deny('CAPACITY');
        const claim=structuredClone(auth.state),claimed=structuredClone(tracking),read=initialRead(auth,config,approval,binding,check());
        claimed.reads.push(read);putSource(claim,claimed);addAudit(claim,{type:'parcel2go_tracking_reserved',actor:auth.session.sub,createdAt:read.reservedAt,
          detail:{requestId:config.requestId,approvalId:approval.id,operationHash:approval.payload.operationHash}});
        attempts.add('execute');let state=await save({before:auth.state,after:claim,auth,phase:'reserve',assertCurrent:guard,signal:controller.signal,acknowledgementRequired:true});
        const sessionFingerprint=hash(auth.session),reservedDigest=read.receiptDigest;
        const refresh=async()=>{
          check();const latest=await authenticated();check();
          if(hash(latest.session)!==sessionFingerprint)deny('SESSION_CHANGED');
          const c=bound(latest),r=c.tracking.reads.filter(value=>value.requestId===config.requestId);
          if(c.approval?.status!=='approved'||c.approval.revocation||r.length!==1||r[0].status!=='reserved'||r[0].receiptDigest!==reservedDigest||
              c.credentials.generation!==credentials.generation||c.tracking.bindings.find(value=>value.id===binding.id)?.status!=='active')deny('REVOKED');
          if(!same(latest.state,state))deny('STATE_CHANGED');return true;
        };
        const activeGuard=candidate=>{
          guard(candidate??state);if(stopped)deny('REVOKED');
          const a=readApproval({...auth,state:candidate??state},config,check());if(a?.status!=='approved'||a.revocation)deny('REVOKED');return true;
        };
        let observation=null,rawResponseDigest=null,completion,status='unavailable',reason='request_unavailable',retryAfter=null,secretValues;
        try{
          await refresh();activeGuard();
          secretValues=openParcel2GoLiveCredentials({auth:{state,session:auth.session},trustedBinding:config.trustedBinding,
            envelope:credentials.envelope,key,expectedClientId:config.expectedClientId,now:check()});
          runner=createParcel2GoTrackingHttp({mode:'approved-live-tracking/v1',orderLineId:config.target.orderLineId,
            expiresAt:new Date(Math.min(Date.parse(approval.payload.operation.expiresAt),auth.session.exp*1000)).toISOString(),
            assertAuthorized:()=>activeGuard(),checkpoint:async()=>refresh(),signal:controller.signal,now,monotonic});
          const handle=await untilAbort(runner.read({credentials:secretValues}),controller.signal);await refresh();activeGuard();
          const received=consumeParcel2GoTrackingHttpCompletion(handle);
          observation=normalizeParcel2GoTracking(received.payload,{binding,fetchedAt:received.fetchedAt});
          if(observation.interpretation.reason==='empty_results'){observation=null;reason='empty_results';}
          else{
            if(received.transportAssurance!=='authenticated_live_http'||!digest(received.rawResponseDigest)||bytes(observation)>MAX_READ_BYTES)deny('RESPONSE_INVALID');
            rawResponseDigest=received.rawResponseDigest;status='completed';reason='received';completion=Object.freeze({});
            completions.set(completion,{requestId:config.requestId,bindingVersion:binding.version,rawResponseDigest,normalizedDigest:observation.normalizedDigest});
          }
        }catch(error){
          if(error?.code&&/^PARCEL2GO_TRACKING_[A-Z_]{1,80}$/.test(error.code))reason=error.code;
          if(Number.isSafeInteger(error?.retryAfterMs)&&error.retryAfterMs>=0&&error.retryAfterMs<=365*86400000){
            if(error.retryAfterMs>0)retryAfter=new Date(now()+error.retryAfterMs).toISOString();
          }
          else if(error?.retryAfterRequired===true)reason='PARCEL2GO_TRACKING_RETRY_AFTER_REVIEW_REQUIRED';
          observation=null;rawResponseDigest=null;completion=undefined;status='unavailable';
        }finally{runner?.close();runner=undefined;if(secretValues){secretValues.clientId=null;secretValues.clientSecret=null;}}
        await refresh();activeGuard();
        const final=structuredClone(state),source=structuredClone(sourceState(final,check())),at=new Date(check()).toISOString();
        source.reads=source.reads.map(value=>{
          if(value.requestId!==config.requestId)return value;
          const out={...value,status,reason,finishedAt:at,retryAfter,source:status==='completed'?'parcel2go_authenticated_tracking/v1':null,
            transportAssurance:status==='completed'?'authenticated_live_http':null,rawResponseDigest,observation};out.receiptDigest=receiptDigest(out);return out;
        });putSource(final,source);addAudit(final,{type:'parcel2go_tracking_finished',actor:auth.session.sub,createdAt:at,
          detail:{requestId:config.requestId,approvalId:approval.id,operationHash:approval.payload.operationHash,status,reason}});
        state=await save({before:state,after:final,auth:{...auth,state},phase:'finish',assertCurrent:activeGuard,completion,signal:controller.signal});
        return view({...auth,state});
      }),controller.signal);
      check(false);return reply(200,result);
    }catch(error){
      return reply(error?.status===403?403:409,{error:'Tracking outcome unconfirmed; review saved status before another attempt.',
        code:/^PARCEL2GO_TRACKING_[A-Z_]{1,80}$/.test(error?.code??'')?error.code:'PARCEL2GO_TRACKING_UNAVAILABLE',
        ...(stopped?{localStopped:true,durableStopped:false}:{} )});
    }finally{clearTimeout(timer);controller.abort();reader?.cancel().catch(()=>{});active.delete(controller);executing.delete(controller);request.signal.removeEventListener('abort',abort);}
  }

  return Object.freeze({handleRequest,close,async handle(req,res){
    const controller=new AbortController();let body;
    const abort=()=>controller.abort();req.once('aborted',abort);res.once('close',abort);
    try{
      if(req.method==='POST')body=requestBody(req);
      const response=await handleRequest(new Request(origin+req.url,{method:req.method,headers:req.headers,signal:controller.signal,
        ...(body?{body:body.stream,duplex:'half'}:{})}));
      let output=Buffer.from(await response.arrayBuffer());
      if(closed||controller.signal.aborted)output=Buffer.from(JSON.stringify({error:'Unavailable'}));
      if(!res.destroyed&&!res.writableEnded){const headers=Object.fromEntries(response.headers);if(req.method==='POST'&&!req.readableEnded)headers.connection='close';
        res.writeHead(closed?503:response.status,headers);res.end(output);}
    }catch{if(!res.destroyed&&!res.writableEnded){res.writeHead(409,{...privateHeaders,'Content-Type':'application/json',Connection:'close'});res.end(JSON.stringify({error:'Tracking unavailable'}));}}
    finally{body?.close();req.off('aborted',abort);res.off('close',abort);}
  }});
}
