import crypto from 'node:crypto';
import { AI_MODEL_CATALOG } from './ai-economics.mjs';
import { futureAllowanceEffects } from './future-allowance.mjs';
import { routeOperatorBrief } from './operator-brief-routing.mjs';
import { allowedGeneralQuestion, containsPrivateDetails } from './commander-calculator.mjs';
import { OPERATOR_BRIEF_ADAPTER, OPERATOR_BRIEF_SHAPE, OPERATOR_BRIEF_ENDPOINT, GENERAL_QUESTION_SHAPE, generalQuestionPolicy,
  briefDigest, briefSafeCode, briefUsageReceipt, briefExecutionAllowed, operatorBriefPolicy, validBriefJob } from './operator-brief-policy.mjs';

const truthy = value => ['1','true','yes','on'].includes(String(value || '').toLowerCase());
const safeText = (value, max = 1000) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
const DENIALS = new Set(['AI_LOGICAL_CALL_EXISTS', 'AI_JOB_LEASE_INVALID', 'AI_ROUTE_EXPIRED',
  'AI_GOVERNANCE_NOT_CONFIGURED', 'AI_ACCOUNTING_BASELINE_UNVERIFIED', 'AI_PROVIDER_NOT_ALLOWED',
  'AI_PROVIDER_OVERRUN_BLOCKED', 'AI_POLICY_LIMIT_INVALID', 'AI_PRICING_UNVERIFIED', 'AI_PRICING_EXPIRED',
  'AI_COST_BOUND_INVALID', 'AI_BUDGET_EXCEEDED', 'AI_ADMISSION_EVIDENCE_EXPIRED', 'AI_ADMISSION_WINDOW_CHANGED',
  'AI_FUTURE_ALLOWANCE_UNVERIFIED','AI_FUTURE_ALLOWANCE_EXHAUSTED']);
const exactCost = value => Number.isSafeInteger(value) && value >= 0
  || typeof value === 'string' && /^(?:0|[1-9][0-9]{0,59})$/.test(value);
const effects = () => ({ submissionAttempts: 0, confirmedSubmissions: 0, uncertainSubmissions: 0,
  reservationId: null, usageStatus: 'uncertain', costStatus: 'unknown', accountedCostMicros: null, currency: 'USD' });

function outputText(body) {
  if (typeof body?.output_text === 'string') return safeText(body.output_text, 2500);
  if (!Array.isArray(body?.output)) return '';
  return safeText(body.output.slice(0, 20).flatMap(item => Array.isArray(item?.content) ? item.content.slice(0, 20) : [])
    .filter(item => item?.type === 'output_text' && typeof item.text === 'string')
    .map(item => safeText(item.text, 2500)).filter(Boolean).join('\n'), 2500);
}

// No access to the workspace, Commander run, prior messages, or tools.
function questionBody(model, question, outputTokens) {
  return JSON.stringify({ model,
    instructions: 'Answer the general question in plain English in up to 150 words. Give a useful example when relevant. You have no workspace data, live sources or tools. Say what you cannot verify. Never claim to access private records, approve a request or perform an action. Do not request personal details or credentials.',
    input: question, max_output_tokens: outputTokens, reasoning: { effort: 'low' }, store: false });
}

function requestBody(workspaceId, route, command, run, outputTokens) {
  // Preserve bounded deterministic findings, with their existing currency.
  // Never add full datasets, customer identities or arbitrary nested payloads.
  const deterministic = {
    summary: safeText(run?.summary, 5000),
    priorities: (Array.isArray(run?.priorities) ? run.priorities : []).slice(0, 8)
      .map(item => ({ agentId: safeText(item?.agentId, 80), action: safeText(item?.action, 1000) })),
    urgentRisks: (Array.isArray(run?.urgentRisks) ? run.urgentRisks : []).slice(0, 8)
      .map(item => ({ code: safeText(item?.code, 80), severity: safeText(item?.severity, 30),
        affected: typeof item?.affected === 'number' && Number.isFinite(item.affected) ? item.affected : null })),
    workStatus: safeText(run?.workStatus, 80) || 'COMPLETED'
  };
  const input = ['User request: ' + safeText(command, 1000), 'Deterministic Runvara findings with explicit qualification limits:', JSON.stringify(deterministic),
    'Write a concise operator brief using only these findings. Do not invent metrics, actions, external results, or approvals. Do not claim an action was executed. Keep the final brief under 180 words.'].join('\n');
  return JSON.stringify({ model: route.model,
    instructions: 'You are Runvara Operator Brief. Summarise only supplied findings and preserve their qualification limits. Recorded imported-order subtotals are unverified evidence, not business revenue, profit or collected cash. Never combine currency/status cohorts or convert unavailable values to zero. You are read-only and must never claim to perform external actions.',
    input, max_output_tokens: outputTokens, reasoning: { effort: route.tier === 'quality' ? 'medium' : 'low' }, store: false,
    safety_identifier: crypto.createHash('sha256').update(workspaceId).digest('hex').slice(0, 32), prompt_cache_key: 'runvara-operator-brief-v1' });
}

async function responseJson(response) {
  const reader = response.body?.getReader?.();
  if (!reader) throw new Error('Missing provider response');
  const chunks = []; let bytes = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 262144) { await reader.cancel(); throw new Error('Provider response exceeds bound'); }
      chunks.push(Buffer.from(part.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { reader.releaseLock(); }
}

// Only the separate dormant constructor installs this trusted reader. Neither a
// job payload nor a precomputed routing decision can supply admission authority.
async function readBriefRouting(read, { economics, workspaceId, jobId, route, config, accountDigest, now }) {
  try {
    const governance = economics.governance, provider = governance.providers.openai;
    const adapter = provider.adapters[OPERATOR_BRIEF_ADAPTER];
    const policySnapshot = structuredClone({ version: governance.version, enabled: governance.enabled, currency: governance.currency,
      configuredAt: governance.configuredAt, accountingStartAt: governance.accountingStartAt, tenantLimits: governance.tenantLimits,
      monthlyCostLimitUsd: economics.monthlyCostLimitUsd ?? null,
      provider: { enabled: provider.enabled, allowedAdapters: provider.allowedAdapters, allowedModels: provider.allowedModels,
        limits: provider.limits, pricing: provider.pricing },
      adapter: { enabled: adapter.enabled, atomicUsageCutoverAt: adapter.atomicUsageCutoverAt }, modelProof: adapter.models[route.model] });
    const source = await read(Object.freeze({ workspaceId, jobId, provider: 'openai', adapterId: OPERATOR_BRIEF_ADAPTER,
      modelId: route.model, requestShape: OPERATOR_BRIEF_SHAPE, endpoint: config.endpoint, credentialDigest: accountDigest }));
    if (!source || ![Object.prototype, null].includes(Object.getPrototypeOf(source)) || Reflect.ownKeys(source).length !== 2
      || ['accountId', 'evidence'].some(key => {
        const descriptor = Object.getOwnPropertyDescriptor(source, key);
        return !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value');
      })) throw new Error('Invalid trusted routing source');
    return routeOperatorBrief({ now: now(), workspaceId, selectedRoute: { provider: route.provider, model: route.model },
      endpoint: config.endpoint, credentialDigest: accountDigest, accountId: source.accountId, outputTokens: config.outputTokens,
      policySnapshot, evidence: source.evidence });
  } catch { return { status: 'blocked', reason: 'AI_ROUTING_EVIDENCE_UNAVAILABLE' }; }
}

function createProvider({ env = process.env, store, fetchImpl = fetch, now = Date.now } = {}, readRoutingEvidence = null) {
  const configuration = () => {
    const apiKey = String(env.OPENAI_API_KEY || '').trim();
    return { apiKey, enabled: truthy(env.RUNVARA_OPENAI_ENABLED) && apiKey.length >= 20,
      questionsEnabled: env.RUNVARA_GENERAL_QUESTIONS_ENABLED === 'true' && !readRoutingEvidence,
      futureAllowanceEnabled: truthy(env.RUNVARA_AI_FUTURE_ALLOWANCE_ENABLED),
      endpoint: String(env.OPENAI_API_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '') + '/responses',
      outputTokens: env.RUNVARA_AI_MAX_OUTPUT_TOKENS === undefined ? 500 : Number(env.RUNVARA_AI_MAX_OUTPUT_TOKENS) };
  };
  async function monthlyUsage(workspaceId, time = new Date()) {
    return store.aiUsageSummary(workspaceId, new Date(Date.UTC(time.getUTCFullYear(), time.getUTCMonth(), 1)).toISOString(),
      new Date(Date.UTC(time.getUTCFullYear(), time.getUTCMonth() + 1, 1)).toISOString());
  }

  const durableUsage = () => store?.provider === 'supabase' && typeof store.reserveProviderUsage === 'function'
    && typeof store.settleProviderUsage === 'function' && typeof store.getOperatorBriefContext === 'function';
  const supported = route => route?.provider === 'openai' && typeof route.model === 'string'
    && Object.hasOwn(AI_MODEL_CATALOG, route.model) && AI_MODEL_CATALOG[route.model].provider === 'openai';
  const workerEnabled = (state, general) => (!general || state?.agentSettings?.commander?.enabled === true)
    && briefExecutionAllowed({ agentOpsEnabled: state?.agentOps?.enabled,
      agentOpsPaused: state?.agentOps?.paused, commanderEnabled: state?.agentSettings?.commander?.enabled });

  // Configuration only. Neither reserves capacity nor grants admission.
  function generalQuestionAvailable({ state, workspaceId, route } = {}) {
    try {
      const config = configuration();
      return config.enabled && config.questionsEnabled && supported(route) && durableUsage() && workerEnabled(state, true)
        && generalQuestionPolicy({ state, workspaceId, model: route.model, outputTokens: config.outputTokens,
          endpoint: config.endpoint, now: now() }).allowed;
    } catch { return false; }
  }

  // The worker selects the operation by method. No caller-supplied payload
  // field can turn a business brief into a general question or vice versa.
  const enhanceCommander = input => dispatch(input, OPERATOR_BRIEF_SHAPE);
  const answerGeneralQuestion = input => dispatch(input, GENERAL_QUESTION_SHAPE);
  async function dispatch({ workspaceId, jobId, jobContext, route: proposedRoute, command, run, question, state, verifyOwner, expiresAt }, shape) {
    const general = shape === GENERAL_QUESTION_SHAPE;
    const readPolicy = general ? generalQuestionPolicy : operatorBriefPolicy;
    const route = Object.freeze({ provider: proposedRoute?.provider, model: proposedRoute?.model, tier: proposedRoute?.tier });
    const serialize = tokens => general ? questionBody(route.model, question, tokens) : requestBody(workspaceId, route, command, run, tokens);
    const outcome = effects();
    if (state?.aiEconomics?.governance?.futureAllowance !== undefined) Object.assign(outcome,futureAllowanceEffects());
    const result = (reason, extra = {}) => ({ used: false, reason, route, effects: { ...outcome }, ...extra });
    const config = configuration();
    if (!config.enabled) return result('PROVIDER_NOT_CONFIGURED');
    if (!general && containsPrivateDetails(command)) return result('AI_PRIVATE_COMMAND_LOCAL_ONLY');
    if (general && !config.questionsEnabled) return result('AI_GENERAL_QUESTIONS_DISABLED');
    if (general && (typeof verifyOwner !== 'function' || !Number.isSafeInteger(expiresAt) || now() >= expiresAt))
      return result('AI_QUESTION_OWNER_UNVERIFIED');
    if (general && !allowedGeneralQuestion(question)) return result('AI_GENERAL_QUESTION_INVALID');
    if (state?.aiEconomics?.governance?.futureAllowance !== undefined && !config.futureAllowanceEnabled) return result('AI_FUTURE_ALLOWANCE_DISABLED');
    if (!supported(route)) return result('ROUTE_NOT_SUPPORTED');
    if (!durableUsage()) return result('AI_USAGE_DURABLE_STORE_REQUIRED');
    if (!validBriefJob(jobContext, workspaceId, jobId, now())) return result('AI_JOB_LEASE_INVALID');
    if (!workerEnabled(state, general)) return result('AI_WORKER_POLICY_BLOCKED');
    const job = Object.freeze({ ...jobContext });
    const policy = readPolicy({ state, workspaceId, model: route.model, outputTokens: config.outputTokens, endpoint: config.endpoint, now: now() });
    if (!policy.allowed) return result(policy.reason);
    // The dormant routing-evidence constructor has a distinct whole-policy proof
    // contract. Do not silently reinterpret it as an additional-allowance proof.
    if (policy.futureAllowance && readRoutingEvidence) return result('AI_FUTURE_ROUTING_NOT_SUPPORTED');
    if (Date.parse(job.createdAt) < policy.jobNotBefore) return result('AI_LEGACY_JOB_DISPATCH_UNVERIFIED');
    let deadline = Math.min(policy.validUntil, Date.parse(job.leaseUntil), general ? expiresAt : Infinity);
    const body = serialize(config.outputTokens);
    if (Buffer.byteLength(body) > 65536) return result('AI_REQUEST_BYTES_EXCEEDED');
    const accountDigest = briefDigest(config.apiKey);
    if (policy.futureAllowance && policy.futureAllowance.credentialDigest !== accountDigest) return result('AI_FUTURE_ACCOUNT_MISMATCH');
    const routing = readRoutingEvidence ? await readBriefRouting(readRoutingEvidence, {
      economics: state.aiEconomics, workspaceId, jobId, route, config, accountDigest, now }) : null;
    if (routing && routing.status !== 'selected') return result(briefSafeCode(routing.reason, 'AI_ROUTING_EVIDENCE_UNAVAILABLE'));
    if (routing) {
      deadline = Math.min(deadline, routing.validUntil);
      if (now() >= deadline) return result('AI_ADMISSION_EVIDENCE_EXPIRED');
    }
    const requestFingerprint = briefDigest({ workspaceId, jobId, shape, provider: 'openai',
      adapterId: OPERATOR_BRIEF_ADAPTER, model: route.model, endpoint: config.endpoint, accountDigest,
      bodyDigest: briefDigest(body), policyFingerprint: policy.fingerprint,
      inputTokenBound: policy.inputTokenBound, outputTokenBound: policy.outputTokenBound,
      ...(routing ? { routingFingerprint: routing.bindingFingerprint } : {}) });
    // SQL's existing single-dispatch key belongs to the job, even if its
    // request shape changes. Only the fingerprint distinguishes the two bodies.
    const reservationInput = Object.freeze({ jobId, workerId: job.workerId, jobAttempt: job.attempt,
      callKey: `${jobId}:${OPERATOR_BRIEF_SHAPE}`, requestFingerprint, provider: 'openai', adapterId: OPERATOR_BRIEF_ADAPTER,
      model: route.model, inputTokenBound: policy.inputTokenBound, outputTokenBound: policy.outputTokenBound,
      pricingVersion: policy.pricingVersion, routeValidUntil: new Date(deadline).toISOString(),
      ...(policy.futureAllowance ? {futureGrantId:policy.futureAllowance.grantId,credentialDigest:accountDigest} : {}) });
    let reservation;
    try { reservation = await store.reserveProviderUsage(workspaceId, reservationInput); }
    catch (error) {
      const reason = briefSafeCode(error?.code, 'AI_USAGE_RESERVATION_UNCERTAIN');
      if (!['AI_USAGE_DURABLE_STORE_REQUIRED', 'AI_USAGE_INPUT_INVALID', 'AI_USAGE_MIGRATION_REQUIRED', 'AI_USAGE_NOT_CONFIGURED'].includes(reason)) {
        Object.assign(outcome, { usageStatus: 'uncertain', costStatus: 'unknown', accountedCostMicros: null });
      }
      return result(reason);
    }
    if (reservation?.dispatchAllowed !== true) {
      if (reservation?.dispatchAllowed !== false || !DENIALS.has(reservation.reason)) {
        Object.assign(outcome, { usageStatus: 'uncertain', costStatus: 'unknown', accountedCostMicros: null });
        return result('AI_USAGE_RESPONSE_INVALID');
      }
      if (reservation?.reason === 'AI_LOGICAL_CALL_EXISTS') Object.assign(outcome, {
        reservationId: reservation.reservationId || null, usageStatus: reservation.status || 'uncertain', costStatus: 'unknown', accountedCostMicros: null });
      return result(briefSafeCode(reservation?.reason, 'AI_USAGE_RESPONSE_INVALID'));
    }
    const validAck = typeof reservation.reservationId === 'string' && ID.test(reservation.reservationId)
      && reservation.status === 'held' && reservation.currency === 'USD' && reservation.reservedRequests === 1
      && reservation.reservedInputTokens === policy.inputTokenBound && reservation.reservedOutputTokens === policy.outputTokenBound
      && reservation.reservedTotalTokens === policy.inputTokenBound + policy.outputTokenBound
      && Number.isSafeInteger(reservation.reservedCostMicros) && reservation.reservedCostMicros >= 0
      && (!general || reservation.reservedCostMicros === policy.questionCostMicros)
      && (!routing || reservation.reservedCostMicros === routing.routingDecision.estimatedRequestBudget.costMicros)
      && typeof reservation.windowStart === 'string' && /^[0-9]{4}-(?:0[1-9]|1[0-2])-01$/.test(reservation.windowStart)
      && reservation.pricingVersion === policy.pricingVersion;
    Object.assign(outcome, { reservationId: validAck ? reservation.reservationId : null, usageStatus: 'held', costStatus: 'unknown', accountedCostMicros: null });
    if (!validAck) return result('AI_USAGE_RESPONSE_INVALID');
    const reservationId = reservation.reservationId;
    // Once admitted, every failure retains the hold. No retry, refund, alternate
    // provider, or new logical key is inferred from an unavailable read/receipt.
    let context;
    try { context = await store.getOperatorBriefContext(workspaceId, jobId); }
    catch { return result('AI_USAGE_CONTEXT_UNAVAILABLE'); }
    const liveJob = context?.job;
    if (!briefExecutionAllowed(context?.executionPolicy) || (general && context.executionPolicy.commanderEnabled !== true)) {
      return result('AI_WORKER_POLICY_BLOCKED');
    }
    if (context?.workspaceId !== workspaceId || !validBriefJob(liveJob, workspaceId, jobId, now())
      || liveJob.workerId !== job.workerId || liveJob.attempt !== job.attempt || liveJob.leaseUntil !== job.leaseUntil
      || liveJob.createdAt !== job.createdAt || Date.parse(liveJob.createdAt) < policy.jobNotBefore
      || liveJob.provider !== 'openai' || liveJob.model !== route.model) return result('AI_JOB_LEASE_INVALID');
    if (general) {
      try {
        if ((await verifyOwner()) !== true) return result('AI_QUESTION_OWNER_UNVERIFIED');
      } catch { return result('AI_QUESTION_OWNER_UNVERIFIED'); }
    }
    const current = configuration();
    const livePolicy = readPolicy({ state: { workspace: { id: context.workspaceId }, aiEconomics: context.aiEconomics },
      workspaceId, model: route.model, outputTokens: current.outputTokens, endpoint: current.endpoint, now: now() });
    if (!current.enabled || (policy.futureAllowance && !current.futureAllowanceEnabled) || !livePolicy.allowed || livePolicy.fingerprint !== policy.fingerprint
      || current.endpoint !== config.endpoint || briefDigest(current.apiKey) !== accountDigest
      || (general && (!current.questionsEnabled || !allowedGeneralQuestion(question)))
      || serialize(current.outputTokens) !== body) return result('AI_ADMISSION_CONTEXT_CHANGED');
    if (routing) {
      const liveRouting = await readBriefRouting(readRoutingEvidence, {
        economics: context.aiEconomics, workspaceId, jobId, route, config: current, accountDigest, now });
      if (liveRouting.status !== 'selected' || liveRouting.bindingFingerprint !== routing.bindingFingerprint) return result('AI_ROUTING_EVIDENCE_CHANGED');
      // The trusted evidence read is asynchronous. It must not conceal a local
      // credential, configuration or payload change while it was pending.
      const final = configuration();
      if (!final.enabled || (policy.futureAllowance && !final.futureAllowanceEnabled) || final.endpoint !== config.endpoint || briefDigest(final.apiKey) !== accountDigest
        || serialize(final.outputTokens) !== body) return result('AI_ADMISSION_CONTEXT_CHANGED');
    }
    const settleUncertain = async reason => {
      outcome.uncertainSubmissions = 1; outcome.usageStatus = 'uncertain';
      try { await store.settleProviderUsage(workspaceId, { reservationId, requestFingerprint, outcome: 'uncertain', receipt: { jobId, errorCode: reason } }); }
      catch { /* A durable held reservation already preserves the full exposure. */ }
      return result(reason);
    };
    if (!validBriefJob(jobContext, workspaceId, jobId, now())
      || jobContext.workerId !== job.workerId || jobContext.attempt !== job.attempt || jobContext.leaseUntil !== job.leaseUntil
      || jobContext.createdAt !== job.createdAt
      || now() >= deadline) return result('AI_ADMISSION_EVIDENCE_EXPIRED');
    outcome.submissionAttempts = 1;
    let response, responseBody;
    try {
      response = await fetchImpl(config.endpoint, { method: 'POST', headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json',
        ...(policy.futureAllowance ? {'OpenAI-Organization':policy.futureAllowance.organizationId,'OpenAI-Project':policy.futureAllowance.projectId} : {}) },
        body, redirect: 'error', signal: AbortSignal.timeout(45000) });
      if (!response.ok || response.redirected !== false || response.url !== OPERATOR_BRIEF_ENDPOINT) return settleUncertain('AI_PROVIDER_RECEIPT_UNVERIFIED');
      const returnedOrganization = response.headers?.get?.('openai-organization');
      if (policy.futureAllowance && returnedOrganization !== null && returnedOrganization !== undefined
        && returnedOrganization !== policy.futureAllowance.organizationId) return settleUncertain('AI_PROVIDER_RECEIPT_UNVERIFIED');
      responseBody = await responseJson(response);
    } catch { return settleUncertain('AI_PROVIDER_OUTCOME_UNCERTAIN'); }
    const receipt = briefUsageReceipt(responseBody, route.model, policy.cacheWriteMode, jobId);
    if (!receipt) return settleUncertain('AI_PROVIDER_USAGE_UNVERIFIED');
    outcome.confirmedSubmissions = 1;
    let settlement;
    try { settlement = await store.settleProviderUsage(workspaceId, { reservationId, requestFingerprint, outcome: 'complete', receipt }); }
    catch { outcome.usageStatus = 'uncertain'; return result('AI_USAGE_SETTLEMENT_UNCERTAIN'); }
    // The ledger needs the full receipt even on overrun. Never release a
    // question result when a "settled" acknowledgement contradicts the hold.
    if (settlement?.reservationId !== reservationId || !['settled', 'overrun'].includes(settlement.status)
      || !exactCost(settlement.accountedCostMicros)
      || (general && settlement.status === 'settled' && (
        receipt.inputTokens > policy.inputTokenBound || receipt.outputTokens > policy.outputTokenBound
        || BigInt(settlement.accountedCostMicros) > BigInt(policy.questionCostMicros)))) {
      outcome.usageStatus = 'uncertain';
      return result('AI_USAGE_SETTLEMENT_UNCERTAIN');
    }
    Object.assign(outcome, { usageStatus: settlement.status, costStatus: 'accounted', accountedCostMicros: settlement.accountedCostMicros });
    const usage = { ...receipt, accountedCostMicros: settlement.accountedCostMicros, currency: 'USD' };
    delete usage.jobId;
    const summary = responseBody.status === 'completed' && !responseBody.error ? outputText(responseBody) : '';
    if (!summary) return result('AI_RESPONSE_TEXT_UNAVAILABLE', { usage });
    return { used: true, route, summary, usage, requestId: receipt.providerRequestId, effects: { ...outcome } };
  }
  return { get enabled() { return configuration().enabled; }, enhanceCommander, generalQuestionAvailable, answerGeneralQuestion, monthlyUsage };
}

// Existing production callers retain their current contract and fingerprint.
export const createAiProvider = options => createProvider(options);

// Prepared integration only: no production caller, environment flag, issuer,
// budget, credential or accounting boundary is installed by this constructor.
export function createRoutingBoundAiProvider({ readRoutingEvidence, ...options } = {}) {
  if (typeof readRoutingEvidence !== 'function') throw Object.assign(new Error('AI_ROUTING_READER_REQUIRED'), { code: 'AI_ROUTING_READER_REQUIRED' });
  return createProvider(options, readRoutingEvidence);
}
