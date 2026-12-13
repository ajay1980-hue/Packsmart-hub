import crypto from 'node:crypto';
import { encryptCredentials, decryptCredentials } from './security.mjs';
import { allowedGeneralQuestion } from './commander-calculator.mjs';
import { routeAiWork } from './ai-economics.mjs';

export const QUESTION_SCHEMA = 'runvara-general-question/v1';
const prefix = 'general-question:';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const error = (code, status = 409) => Object.assign(new Error('General question unavailable'), { code, status });
const unavailable = () => error('GENERAL_QUESTION_UNAVAILABLE');
const missing = () => error('GENERAL_QUESTION_NOT_FOUND', 404);
export function questionJob(payload, key) {
  return payload?.schema === QUESTION_SCHEMA || Object.hasOwn(payload ?? {}, 'sealedQuestion') ||
    (typeof key === 'string' && key.startsWith(prefix));
}
function owner(state, workspaceId, auth) {
  const user = state?.users?.find(row => row.id === auth?.actorId);
  return state?.workspace?.id === workspaceId && user?.role === 'owner' && user.active === true &&
    !user.passwordChangeRequired && Number.isSafeInteger(auth.sessionVersion) && auth.sessionVersion > 0 &&
    user.sessionVersion === auth.sessionVersion;
}
function selectedRoute(state) {
  // Planning reads the workspace tier but must never mutate a bootstrap snapshot.
  return routeAiWork({ subscription:state.subscription, aiEconomics:state.aiEconomics }, { jobType:'general_question' });
}
export function questionReady(state, workspaceId, env, aiProvider) {
  if (env.RUNVARA_GENERAL_QUESTIONS_ENABLED !== 'true' || typeof env.CREDENTIALS_KEY !== 'string' ||
      env.CREDENTIALS_KEY.length < 32 || state?.workspace?.id !== workspaceId ||
      state.agentSettings?.commander?.enabled !== true || state.agentOps?.enabled === false ||
      state.agentOps?.paused || typeof aiProvider?.answerGeneralQuestion !== 'function') return false;
  try {
    return aiProvider.generalQuestionAvailable({state, workspaceId, route:selectedRoute(state)}) === true;
  } catch { return false; }
}

// Domain-separated keys bind ciphertext to one job, tenant, owner and login
// version. A copied queue entry or substituted reply cannot be opened elsewhere.
function key(env, workspaceId, jobId, auth, purpose) {
  if (typeof env.CREDENTIALS_KEY !== 'string' || env.CREDENTIALS_KEY.length < 32) throw unavailable();
  return crypto.createHmac('sha256', env.CREDENTIALS_KEY)
    .update(JSON.stringify([QUESTION_SCHEMA, workspaceId, jobId, auth.actorId, auth.sessionVersion, auth.login, auth.expiresAt, purpose])).digest('hex');
}
function open(env, job, auth, purpose, value) {
  try { return decryptCredentials(value, key(env, job.workspace_id, job.id, auth, purpose)); }
  catch { throw missing(); }
}
export function makeQuestionJob(state, workspaceId, auth, body, env, aiProvider, job) {
  if (!owner(state, workspaceId, auth)) throw error('OWNER_APPROVAL_REQUIRED', 403);
  if (!body || Object.keys(body).length !== 2 || typeof body.requestId !== 'string' ||
      !uuid.test(body.requestId) || !allowedGeneralQuestion(body.question)) throw error('GENERAL_QUESTION_INVALID', 400);
  if (!Number.isSafeInteger(auth.expiresAt) || auth.expiresAt <= Date.now() || !/^[0-9a-f]{64}$/.test(auth.login) ||
      !questionReady(state, workspaceId, env, aiProvider)) throw unavailable();
  const route = selectedRoute(state);
  const idempotencyKey = prefix + crypto.createHash('sha256')
    .update(JSON.stringify([workspaceId, auth.actorId, auth.sessionVersion, body.requestId])).digest('hex');
  const sealedQuestion = encryptCredentials({question:body.question, idempotencyKey}, key(env, workspaceId, job.id, auth, 'input'));
  return { ...job, actor:auth.actorId, idempotencyKey, maxAttempts:1, aiProvider:route.provider,
    aiTier:route.tier, aiModel:route.model, payload:{schema:QUESTION_SCHEMA, sessionVersion:auth.sessionVersion, login:auth.login, expiresAt:auth.expiresAt, sealedQuestion} };
}
function readQuestion(env, job, auth) {
  if (!job || job.type !== 'agent_command' || job.payload?.schema !== QUESTION_SCHEMA ||
      job.actor !== auth.actorId || job.payload.sessionVersion !== auth.sessionVersion ||
      job.payload.login !== auth.login || job.payload.expiresAt !== auth.expiresAt ||
      !job.idempotency_key?.startsWith(prefix) || job.max_attempts !== 1) throw missing();
  const saved = open(env, job, auth, 'input', job.payload.sealedQuestion);
  if (saved.idempotencyKey !== job.idempotency_key || !allowedGeneralQuestion(saved.question)) throw missing();
  return saved.question;
}
export function verifyEnqueue(env, queued, submitted, auth, body) {
  if (queued?.workspace_id !== submitted.workspaceId || queued.idempotency_key !== submitted.idempotencyKey ||
      readQuestion(env, queued, auth) !== body.question) throw error('GENERAL_QUESTION_CONFLICT');
  const status = ['queued','running'].includes(queued.status) ? queued.status :
    queued.status === 'succeeded' && queued.result?.ai?.used === true ? 'answered' : 'unavailable';
  return {jobId:queued.id, status};
}
export async function runQuestion({state, job, jobContext, env, aiProvider, now, aiEffects, store}) {
  const workspaceId = job.workspace_id;
  const auth = {actorId:job.actor, sessionVersion:job.payload?.sessionVersion, login:job.payload?.login, expiresAt:job.payload?.expiresAt};
  const age = now() - Date.parse(job.created_at);
  if (job.attempts !== 1 || !Number.isSafeInteger(auth.expiresAt) || now() >= auth.expiresAt || !Number.isFinite(age) || age < 0 || age > 120000 ||
      !owner(state, workspaceId, auth) || !questionReady(state, workspaceId, env, aiProvider)) throw unavailable();
  const question = readQuestion(env, job, auth);
  const route = selectedRoute(state);
  if (job.ai_provider !== route.provider || job.ai_model !== route.model || job.ai_tier !== route.tier) throw unavailable();
  // No runCommander, business findings, history, or action handlers. Only the
  // settings needed for the trusted provider's admission checks cross here.
  const policy = {workspace:{id:workspaceId}, aiEconomics:state.aiEconomics,
    agentOps:{enabled:state.agentOps.enabled, paused:state.agentOps.paused},
    agentSettings:{commander:{enabled:state.agentSettings.commander.enabled}}};
  let reply;
  const verifyOwner = async () => owner(await store.getIdentity(workspaceId), workspaceId, auth);
  try {
    reply = await aiProvider.answerGeneralQuestion({workspaceId, jobId:job.id, jobContext, question, route, state:policy,
      verifyOwner, expiresAt:auth.expiresAt});
  }
  catch { reply = null; } // Never resubmit an uncertain request.
  const effects = aiEffects(reply?.effects);
  const used = reply?.used === true && effects.usageStatus === 'settled' && effects.costStatus === 'accounted' &&
    effects.confirmedSubmissions === 1 && typeof reply.summary === 'string' && !!reply.summary.trim() && reply.summary.length <= 2500;
  return {schema:QUESTION_SCHEMA, externalWrites:false, ai:{used, effects},
    ...(used ? {sealedAnswer:encryptCredentials({answer:reply.summary}, key(env, workspaceId, job.id, auth, 'output'))} : {})};
}
export function readQuestionResult(env, workspaceId, jobId, job, auth) {
  if (!job || job.id !== jobId || job.workspace_id !== workspaceId) throw missing();
  readQuestion(env, job, auth);
  if (['queued','running'].includes(job.status)) return {jobId, status:job.status};
  if (job.status !== 'succeeded' || job.result?.schema !== QUESTION_SCHEMA ||
      job.result.ai?.used !== true) return {jobId, status:'unavailable'};
  const {answer} = open(env, job, auth, 'output', job.result.sealedAnswer);
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 2500) throw missing();
  return {jobId, status:'answered', answer};
}
