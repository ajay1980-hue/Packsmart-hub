import test from 'node:test';
import assert from 'node:assert/strict';
import * as providerModule from '../lib/ai-provider.mjs';
import { readFile } from 'node:fs/promises';
import { briefDigest } from '../lib/operator-brief-policy.mjs';
import { operatorBriefRoutingPolicyDigest } from '../lib/operator-brief-routing.mjs';
import { createStore, seedWorkspaceState } from '../lib/store.mjs';
import { runCommander } from '../lib/agents.mjs';
import { routeAiWork } from '../lib/ai-economics.mjs';
import { createAiProvider } from '../lib/ai-provider.mjs';
import { OPERATOR_BRIEF_ADAPTER, OPERATOR_BRIEF_ENDPOINT, OPERATOR_BRIEF_SHAPE } from '../lib/operator-brief-policy.mjs';

const NOW = Date.parse('2026-11-01T00:01:00.000Z');
const MODEL = 'gpt-5.6-luna';
const price = () => ({ version: 'synthetic-price-v1', adapterId: OPERATOR_BRIEF_ADAPTER, modelId: MODEL,
  verified: true, allInUpperBound: true, currency: 'USD', checkedAt: NOW - 1000, expiresAt: NOW + 3600000,
  inputMicrosPerMillionTokens: 1000000, cachedInputMicrosPerMillionTokens: 1000000,
  cacheWriteMicrosPerMillionTokens: 1000000, outputMicrosPerMillionTokens: 1000000, requestMicros: 10 });
const proof = () => ({ verified: true, allBillableInputTokensCovered: true, outputLimitCoversAllBillableOutput: true,
  requestShape: OPERATOR_BRIEF_SHAPE, endpoint: OPERATOR_BRIEF_ENDPOINT, maxBillableInputTokens: 10000,
  maxBillableOutputTokens: 2000, checkedAt: NOW - 1000, expiresAt: NOW + 3600000, cacheWriteMode: 'reported' });
const limits = () => ({ maxRequests: 10, maxInputTokens: 100000, maxOutputTokens: 20000, maxTotalTokens: 120000, maxCostMicros: 2000000 });
function receiptBody() {
  return { id: 'resp_synthetic', object: 'response', model: MODEL, status: 'completed', output_text: 'Synthetic verified brief.',
    usage: { input_tokens: 1000, output_tokens: 20, total_tokens: 1020, input_tokens_details: { cached_tokens: 100, cache_write_tokens: 0 } } };
}
function response(body = receiptBody(), { status = 200, url = OPERATOR_BRIEF_ENDPOINT, redirected = false, raw = false } = {}) {
  const result = raw ? new Response(body, { status }) : Response.json(body, { status });
  Object.defineProperties(result, { url: { value: url }, redirected: { value: redirected } });
  return result;
}
function fixture() {
  let clock = NOW;
  const state = { workspace: { id: 'brief_fixture' }, aiEconomics: { monthlyCostLimitUsd: 2, governance: {
    version: 1, enabled: true, currency: 'USD', accountingStartAt: NOW - 60000, configuredAt: NOW - 60001,
    tenantLimits: limits(), providers: { openai: { enabled: true, allowedAdapters: [OPERATOR_BRIEF_ADAPTER], allowedModels: [MODEL],
      limits: limits(), adapters: { [OPERATOR_BRIEF_ADAPTER]: { enabled: true, atomicUsageCutoverAt: NOW - 60000, models: { [MODEL]: proof() } } }, pricing: [price()] } }
  } } };
  const jobContext = { workspaceId: state.workspace.id, jobId: 'job_fixture', type: 'agent_command', status: 'running',
    workerId: 'worker_fixture', attempt: 1, leaseUntil: new Date(NOW + 300000).toISOString(), createdAt: new Date(NOW - 1000).toISOString() };
  const env = { RUNVARA_OPENAI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic-local-test-key-only', RUNVARA_AI_MAX_OUTPUT_TOKENS: '500' };
  const args = { workspaceId: state.workspace.id, jobId: jobContext.jobId, jobContext, route: { provider: 'openai', model: MODEL, tier: 'economy' },
    command: 'Summarise recorded health', run: { summary: 'Recorded contribution £40.', priorities: [], urgentRisks: [], workStatus: 'COMPLETED' }, state };
  const events = [], reservations = new Map(), settlements = [], posts = [];
  const store = {
    provider: 'supabase',
    aiUsageSummary: async () => assert.fail('A paid admission must not scan legacy usage'),
    recordAiUsage: async () => assert.fail('Atomic settlement owns the legacy usage insert'),
    reserveProviderUsage: async (workspaceId, input) => {
      events.push('reserve');
      assert.equal(workspaceId, state.workspace.id);
      if (reservations.has(input.callKey)) {
        const previous = reservations.get(input.callKey);
        if (previous.input.requestFingerprint !== input.requestFingerprint) throw Object.assign(new Error('Conflict'), { code: 'AI_USAGE_RESERVATION_UNCERTAIN' });
        return { dispatchAllowed: false, reason: 'AI_LOGICAL_CALL_EXISTS', reservationId: previous.ack.reservationId, status: 'held' };
      }
      const ack = { dispatchAllowed: true, reservationId: 'provider_usage_fixture', status: 'held', windowStart: '2026-11-01',
        reservedRequests: 1, reservedInputTokens: input.inputTokenBound, reservedOutputTokens: input.outputTokenBound,
        reservedTotalTokens: input.inputTokenBound + input.outputTokenBound, reservedCostMicros: 10510, currency: 'USD', pricingVersion: input.pricingVersion };
      reservations.set(input.callKey, { input: structuredClone(input), ack: structuredClone(ack) }); return ack;
    },
    getOperatorBriefContext: async () => {
      events.push('context');
      return { workspaceId: state.workspace.id, aiEconomics: structuredClone(state.aiEconomics),
        executionPolicy: { agentOpsEnabled: state.agentOps?.enabled, agentOpsPaused: state.agentOps?.paused,
          commanderEnabled: state.agentSettings?.commander?.enabled },
        job: { ...jobContext, provider: 'openai', model: MODEL } };
    },
    settleProviderUsage: async (workspaceId, input) => {
      events.push('settle'); settlements.push(structuredClone(input));
      assert.equal(workspaceId, state.workspace.id);
      return input.outcome === 'complete' ? { reservationId: input.reservationId, status: 'settled', accountedCostMicros: 1030, idempotent: false }
        : { reservationId: input.reservationId, status: 'uncertain', heldCostMicros: 10510, reason: input.receipt.errorCode, idempotent: false };
    }
  };
  const f = { state, jobContext, env, args, store, events, reservations, settlements, posts,
    now: () => clock, advance: n => { clock += n; }, fetch: async (url, init) => { events.push('post'); posts.push({ url, init }); return response(); } };
  f.run = () => createAiProvider({ env, store, now: f.now, fetchImpl: (...a) => f.fetch(...a) }).enhanceCommander(args);
  f.proof = state.aiEconomics.governance.providers.openai.adapters[OPERATOR_BRIEF_ADAPTER].models[MODEL];
  return f;
}

function routedFixture() {
  const f = fixture();
  const binding = { workspaceId: f.args.workspaceId, provider: 'openai', adapterId: OPERATOR_BRIEF_ADAPTER,
    modelId: MODEL, requestShape: OPERATOR_BRIEF_SHAPE, endpoint: OPERATOR_BRIEF_ENDPOINT,
    credentialDigest: briefDigest(f.env.OPENAI_API_KEY), accountId: 'synthetic-billing-account' };
  const stamp = extra => ({ binding: { ...binding }, verified: true, checkedAt: NOW - 1000, expiresAt: NOW + 300000, ...extra });
  const policyDigest = operatorBriefRoutingPolicyDigest({ modelProof: f.proof, pricing: price() });
  f.routingEvidence = { accountId: binding.accountId, evidence: {
    account: stamp({ policyDigest }), configuration: stamp({ policyDigest, capabilities: ['intelligence.text', 'intelligence.reasoning'], contextWindowTokens: 128000 }),
    credentials: stamp({ state: 'configured' }), health: stamp({ status: 'healthy' }),
    metrics: stamp({ qualityScore: 90, reliabilityBps: 9900, latencyMs: 1000 }) } };
  f.readRoutingEvidence = async subject => {
    f.events.push('routing');
    assert.deepEqual(subject, { workspaceId: f.args.workspaceId, jobId: f.args.jobId, provider: 'openai', adapterId: OPERATOR_BRIEF_ADAPTER,
      modelId: MODEL, requestShape: OPERATOR_BRIEF_SHAPE, endpoint: OPERATOR_BRIEF_ENDPOINT, credentialDigest: binding.credentialDigest });
    assert.ok(Object.isFrozen(subject));
    return structuredClone(f.routingEvidence);
  };
  f.run = () => providerModule.createRoutingBoundAiProvider({ env: f.env, store: f.store, now: f.now,
    fetchImpl: (...args) => f.fetch(...args), readRoutingEvidence: (...args) => f.readRoutingEvidence(...args) }).enhanceCommander(f.args);
  return f;
}

function questionFixture() {
  const f = fixture();
  f.env.RUNVARA_GENERAL_QUESTIONS_ENABLED = 'true';
  f.state.agentSettings = { commander: { enabled: true } };
  f.args.question = 'How does a gearbox work?';
  f.args.verifyOwner = async () => true;
  f.args.expiresAt = NOW + 300000;
  f.adapter = f.state.aiEconomics.governance.providers.openai.adapters[OPERATOR_BRIEF_ADAPTER];
  f.adapter.generalQuestionModels = { [MODEL]: { ...proof(), requestShape: 'general-question:v1' } };
  f.options = { env: f.env, store: f.store, now: f.now, fetchImpl: (...args) => f.fetch(...args) };
  f.ask = () => createAiProvider(f.options).answerGeneralQuestion(f.args);
  f.available = () => createAiProvider(f.options).generalQuestionAvailable(f.args);
  return f;
}

test('general questions send only the question with fixed instructions and settle one job through the existing store', async () => {
  const f = questionFixture();
  useAtomicStoreAdapter(f);
  f.args.command = 'private-probe-command';
  f.args.run = { summary: 'private-probe-sales', priorities: [{ action: 'private-probe-action' }] };
  f.state.orders = [{ email: 'private-probe-customer@example.test' }];
  delete f.adapter.models;
  assert.equal(f.available(), true);
  assert.deepEqual(f.events, []);
  const results = await Promise.all([f.ask(), f.ask()]);
  const answer = results.find(value => value.used);
  assert.equal(answer.summary, 'Synthetic verified brief.');
  assert.equal(answer.effects.accountedCostMicros, 1030);
  assert.equal(results.filter(value => value.reason === 'AI_LOGICAL_CALL_EXISTS').length, 1);
  assert.equal(f.posts.length, 1);
  assert.equal(f.consumptions, 1);
  const { url, init } = f.posts[0], body = JSON.parse(init.body);
  assert.equal(url, OPERATOR_BRIEF_ENDPOINT);
  assert.equal(init.redirect, 'error');
  assert.deepEqual(body, { model: MODEL, input: f.args.question, instructions: body.instructions,
    max_output_tokens: 500, reasoning: { effort: 'low' }, store: false });
  assert.match(body.instructions, /no workspace data, live sources or tools/);
  assert.doesNotMatch(init.body, /private-probe|brief_fixture|job_fixture|synthetic-local-test-key/);
  assert.doesNotMatch(JSON.stringify(f.rpcCalls), /gearbox|private-probe|synthetic-local-test-key|Synthetic verified brief/);
  assert.equal((await f.run()).reason, 'AI_TOKEN_BOUND_UNVERIFIED');
});

test('question settlement requires consistent token and cost evidence and never repeats a submission', async () => {
  for (const [input, output, cost, expected] of [
    [83, 5, 98, true], [10000, 500, '10510', true],
    [10001, 5, 10016, false], [83, 501, 594, false],
    [83, 5, 10511, false], [83, 5, '900719925474099312345', false]
  ]) {
    const f = questionFixture(), settle = f.store.settleProviderUsage;
    f.fetch = async (...args) => {
      f.posts.push(args);
      return response({ ...receiptBody(), usage: {
        input_tokens: input, output_tokens: output, total_tokens: input + output,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }
      } });
    };
    f.store.settleProviderUsage = async (...args) => ({ ...await settle(...args), accountedCostMicros: cost });
    const answer = await f.ask();
    assert.equal(answer.used, expected);
    assert.equal(f.settlements[0].receipt.totalTokens, input + output);
    assert.equal(f.settlements[0].outcome, 'complete');
    if (!expected) {
      assert.equal(answer.reason, 'AI_USAGE_SETTLEMENT_UNCERTAIN');
      assert.equal(answer.effects.usageStatus, 'uncertain');
      assert.equal(answer.effects.accountedCostMicros, null);
      assert.equal(answer.summary, undefined);
    }
    assert.equal((await f.ask()).reason, 'AI_LOGICAL_CALL_EXISTS');
    assert.equal(f.posts.length, 1);
    assert.equal(f.settlements.length, 1);
  }
});

test('a brief and a general question cannot each spend against the same job', async () => {
  const f = questionFixture(), g = questionFixture();
  assert.equal((await f.ask()).used, true);
  assert.equal((await f.run()).used, false);
  assert.equal((await g.run()).used, true);
  assert.equal((await g.ask()).used, false);
  const key = 'job_fixture:operator-brief:v1';
  assert.notEqual(f.reservations.get(key).input.requestFingerprint, g.reservations.get(key).input.requestFingerprint);
  for (const run of [f, g]) {
    assert.equal(run.reservations.size, 1);
    assert.equal(run.posts.length, 1);
    assert.equal(run.settlements.length, 1);
  }
});

test('the pilot needs a dedicated switch, proof, capped policy and durable store, independent of ordinary brief authority', async () => {
  const changes = [
    f => { delete f.env.RUNVARA_GENERAL_QUESTIONS_ENABLED; },
    f => { f.env.RUNVARA_GENERAL_QUESTIONS_ENABLED = '1'; },
    f => { f.env.RUNVARA_OPENAI_ENABLED = 'false'; },
    f => { f.env.OPENAI_API_KEY = ''; },
    f => { f.env.OPENAI_API_BASE_URL = 'https://example.invalid'; },
    f => { f.store.provider = 'file'; },
    f => { f.args.workspaceId = 'another-tenant'; },
    f => { delete f.state.agentSettings; },
    f => { f.state.agentOps = { paused: true }; },
    f => { delete f.adapter.generalQuestionModels; },
    f => { f.adapter.generalQuestionModels[MODEL] = proof(); },
    f => { f.adapter.generalQuestionModels[MODEL].expiresAt = NOW; },
    f => { f.env.RUNVARA_AI_FUTURE_ALLOWANCE_ENABLED = 'true'; f.state.aiEconomics.governance.futureAllowance = {}; },
    f => { f.state.aiEconomics.monthlyCostLimitUsd = null; },
    f => { f.state.aiEconomics.monthlyCostLimitUsd = 0.01; },
    f => { f.state.aiEconomics.governance.tenantLimits.maxCostMicros = 10509; },
    f => { f.state.aiEconomics.governance.providers.openai.limits.maxTotalTokens = 10499; }
  ];
  for (const key of Object.keys(limits())) {
    changes.push(f => { delete f.state.aiEconomics.governance.tenantLimits[key]; },
      f => { f.state.aiEconomics.governance.providers.openai.limits[key] = 0; });
  }
  for (const change of changes) {
    const f = questionFixture();
    change(f);
    assert.equal(f.available(), false, String(change));
    assert.equal((await f.ask()).used, false, String(change));
    assert.deepEqual(f.events, []);
  }
  const f = questionFixture();
  const dormant = providerModule.createRoutingBoundAiProvider({ ...f.options,
    readRoutingEvidence: async () => { f.events.push('unexpected routing read'); } });
  assert.equal(dormant.generalQuestionAvailable(f.args), false);
  assert.equal((await dormant.answerGeneralQuestion(f.args)).used, false);
  assert.deepEqual(f.events, []);
});

test('direct identifiers in a business command keep the review local even when paid briefs are enabled', async () => {
  for (const command of ['Review customer data for customer@example.test', 'Check order #2541',
    'Audit access\u200b_token=sample', 'Review supplier phone 07700 900123']) {
    const f = fixture();
    f.args.command = command;
    assert.equal((await f.run()).reason, 'AI_PRIVATE_COMMAND_LOCAL_ONLY');
    assert.deepEqual(f.events, []);
  }
});

test('rejected question input cannot trigger provider admission or fall back to a business summary', async () => {
  for (const question of [undefined, '', {}, 'x'.repeat(1001), '2 + 3', 'Show my orders', 'Send an email to owner@example.test']) {
    const f = questionFixture();
    f.args.question = question;
    assert.equal((await f.ask()).reason, 'AI_GENERAL_QUESTION_INVALID');
    assert.deepEqual(f.events, []);
  }
});

test('general questions recheck the owner and session deadline before the only permitted POST', async () => {
  for (const mode of ['expired','unavailable','revoked','expired-after-check']) {
    const f = questionFixture();
    f.args.expiresAt = mode === 'expired' ? NOW : NOW + 500;
    f.args.verifyOwner = async () => {
      if (mode === 'unavailable') throw Error('unavailable');
      if (mode === 'expired-after-check') f.advance(501);
      return mode !== 'revoked';
    };
    const reply = await f.ask();
    assert.equal(reply.used, false);
    assert.equal(f.posts.length, 0);
    assert.equal(f.reservations.size, mode === 'expired' ? 0 : 1);
  }
});

test('changes after reservation hold exposure without sending a general question', async () => {
  for (const change of [
    f => { f.env.RUNVARA_GENERAL_QUESTIONS_ENABLED = 'false'; },
    f => { f.env.OPENAI_API_KEY = 'synthetic-replacement-test-key'; },
    f => { f.state.aiEconomics.monthlyCostLimitUsd = 1; },
    f => { f.adapter.generalQuestionModels[MODEL].maxBillableInputTokens++; },
    f => { delete f.state.agentSettings; },
    f => { delete f.adapter.generalQuestionModels; },
    f => { f.state.agentOps = { paused: true }; },
    (f, ack) => { ack.reservedCostMicros--; }
  ]) {
    const f = questionFixture(), reserve = f.store.reserveProviderUsage;
    f.store.reserveProviderUsage = async (...args) => {
      const ack = await reserve(...args);
      change(f, ack);
      return ack;
    };
    const result = await f.ask();
    assert.equal(result.used, false);
    assert.equal(result.effects.usageStatus, 'held');
    assert.equal(f.reservations.size, 1);
    assert.equal(f.posts.length, 0);
    assert.equal(f.settlements.length, 0);
  }
});

test('general questions respect atomic denials and never retry a lost response', async () => {
  const blocked = questionFixture();
  blocked.store.reserveProviderUsage = async () => ({ dispatchAllowed: false, reason: 'AI_BUDGET_EXCEEDED' });
  assert.equal(blocked.available(), true);
  assert.equal((await blocked.ask()).reason, 'AI_BUDGET_EXCEEDED');
  assert.equal(blocked.posts.length, 0);
  const f = questionFixture();
  let attempts = 0;
  f.fetch = async () => { attempts++; throw new Error('Synthetic lost response'); };
  assert.equal((await f.ask()).effects.usageStatus, 'uncertain');
  assert.equal((await f.ask()).reason, 'AI_LOGICAL_CALL_EXISTS');
  assert.equal(attempts, 1);
  assert.equal(f.settlements.length, 1);
  assert.equal(f.settlements[0].outcome, 'uncertain');
});

for (const [subject, expectedFinding] of [
  ['pending approvals', /approvals? (?:is|are) pending/i],
  ['spend limits', /budget|spending limit/i],
  ['customer data', /customer (?:records|data)/i]
]) {
  test(`operator brief stays focused on ${subject} across ordinary, deep and full audit requests`, async () => {
    let plainBody;
    for (const prefix of ['Review', 'Deep review of', 'Full audit of']) {
      const command = `${prefix} ${subject}`;
      const f = fixture();
      const state = Object.assign(seedWorkspaceState({}, { workspaceId: f.args.workspaceId, email: 'private-probe@example.test' }), f.state);
      state.approvals = [{ id: 'private-probe-approval', status: 'pending', action: 'private-probe-action' }];
      state.products = [{ id: 'p1', status: 'active', variants: [{ id: 'v1', sku: 'private-probe-sku', price: 10, inventory: 1, available: true }] }];
      state.economics['private-probe-sku'] = { landed: 12, packing: 0, handling: 0, delivery: 0, paymentFee: 0, channelFee: 0, advertising: 0, otherVariable: 0 };
      const approvalsBefore = structuredClone(state.approvals);
      const run = await runCommander(state, command, { now: new Date(NOW) });
      assert.deepEqual(run.routedAgents, ['compliance']);
      assert.deepEqual(state.approvals, approvalsBefore);
      Object.assign(f.args, { command, run, state, route: routeAiWork(state, { jobType: 'agent_command', payload: { command } }) });
      assert.equal((await f.run()).used, true);
      assert.equal(f.posts.length, 1);
      const body = JSON.parse(f.posts[0].init.body);
      const [echo, , json] = body.input.split('\n');
      assert.equal(echo, 'User request: ' + command);
      const findings = JSON.parse(json);
      assert.deepEqual(Object.keys(findings).sort(), ['priorities', 'summary', 'urgentRisks', 'workStatus']);
      assert.equal(findings.workStatus, 'COMPLETED');
      assert.match(findings.summary, expectedFinding);
      assert.doesNotMatch(json, /private-probe|stock|catalogue|revenue|shopify|retained order/i);
      if (subject !== 'pending approvals') assert.doesNotMatch(json, /approvals? (?:is|are) pending/i);
      const withoutEcho = { ...body, input: body.input.slice(echo.length + 1) };
      if (prefix === 'Review') plainBody = withoutEcho;
      else assert.deepEqual(withoutEcho, plainBody);
    }
  });
}

test('routing evidence binds one existing atomic reservation and is revalidated before one dispatch', async () => {
  const f = routedFixture(), result = await f.run();
  assert.equal(result.used, true);
  assert.deepEqual(f.events, ['routing', 'reserve', 'context', 'routing', 'post', 'settle']);
  const reserved = f.reservations.values().next().value.input;
  assert.equal(reserved.callKey, 'job_fixture:operator-brief:v1');
  assert.equal(reserved.routeValidUntil, new Date(NOW + 59000).toISOString());
  assert.equal(reserved.inputTokenBound, 10000); assert.equal(reserved.outputTokenBound, 500);
  assert.equal(f.reservations.size, 1); assert.equal(f.posts.length, 1); assert.equal(f.settlements.length, 1);
  assert.equal(result.effects.costStatus, 'accounted'); assert.equal(result.effects.accountedCostMicros, 1030);
  const ordinary = fixture(); await ordinary.run();
  assert.notEqual(reserved.requestFingerprint, ordinary.reservations.values().next().value.input.requestFingerprint);
  for (const secret of [f.env.OPENAI_API_KEY, f.routingEvidence.accountId, f.routingEvidence.evidence.account.policyDigest]) {
    assert.equal(JSON.stringify([result, reserved, f.settlements]).includes(secret), false);
  }
});

test('dormant construction requires a server reader and cannot be installed through ordinary options or job data', async () => {
  for (const readRoutingEvidence of [undefined, null, {}, { verified: true }]) {
    assert.throws(() => providerModule.createRoutingBoundAiProvider({ readRoutingEvidence }), { code: 'AI_ROUTING_READER_REQUIRED' });
  }
  const ordinary = fixture(); let reads = 0;
  assert.equal((await createAiProvider({ env: ordinary.env, store: ordinary.store, now: ordinary.now, fetchImpl: ordinary.fetch,
    readRoutingEvidence: () => { reads++; throw new Error('Must remain dormant'); } }).enhanceCommander(ordinary.args)).used, true);
  assert.equal(reads, 0);
  const f = routedFixture(); f.args.routingDecision = { status: 'selected', executionAuthorized: true };
  f.args.routingEvidence = f.routingEvidence; f.readRoutingEvidence = async () => null;
  assert.equal((await f.run()).used, false); assert.equal(f.reservations.size, 0); assert.equal(f.posts.length, 0);
});

test('missing, stale and forged routing sources stop before any reservation', async () => {
  for (const change of [f => { f.routingEvidence.evidence = {}; },
    f => { f.routingEvidence.evidence.health.expiresAt = NOW; },
    f => { f.routingEvidence.evidence.account.verified = false; },
    f => { f.routingEvidence.policySnapshot = { verified: true }; },
    f => { f.readRoutingEvidence = async () => { throw new Error('PRIVATE_SOURCE_FAILURE'); }; }]) {
    const f = routedFixture(); change(f); const result = await f.run();
    assert.equal(result.used, false); assert.equal(f.posts.length, 0); assert.equal(f.reservations.size, 0);
    assert.equal(result.effects.accountedCostMicros, null); assert.equal(JSON.stringify(result).includes('PRIVATE_SOURCE_FAILURE'), false);
  }
});

test('every routing proof binds tenant, provider, model, account, operation and credential', async () => {
  for (const field of ['account', 'configuration', 'credentials', 'health', 'metrics']) {
    for (const [key, value] of Object.entries({ workspaceId: 'other-tenant', provider: 'anthropic', modelId: 'gpt-5.6-sol',
      adapterId: 'other-adapter', accountId: 'other-account', requestShape: 'other-operation:v1',
      endpoint: 'https://unapproved.invalid', credentialDigest: 'f'.repeat(64) })) {
      const f = routedFixture(); f.routingEvidence.evidence[field].binding[key] = value;
      assert.equal((await f.run()).used, false, `${field}.${key}`);
      assert.equal(f.posts.length, 0); assert.equal(f.reservations.size, 0);
    }
  }
});

test('admitted evidence changes retain the existing hold without dispatch, cancellation or replacement', async () => {
  for (const change of [f => { f.routingEvidence.evidence.metrics.qualityScore--; },
    f => { f.routingEvidence.evidence.health.status = 'unavailable'; },
    f => { f.routingEvidence.evidence.account.binding.workspaceId = 'other-tenant'; },
    f => { f.routingEvidence.evidence.configuration.policyDigest = 'f'.repeat(64); },
    f => { f.routingEvidence.accountId = 'other-account'; },
    f => { f.advance(59000); },
    f => { f.readRoutingEvidence = async () => { throw new Error('Synthetic unavailable'); }; }]) {
    const f = routedFixture(), reserve = f.store.reserveProviderUsage;
    f.store.reserveProviderUsage = async (...args) => { const result = await reserve(...args); change(f); return result; };
    const result = await f.run();
    assert.equal(result.used, false); assert.equal(f.reservations.size, 1); assert.equal(f.posts.length, 0);
    assert.equal(f.settlements.length, 0); assert.equal(result.effects.usageStatus, 'held');
    assert.equal(result.effects.costStatus, 'unknown'); assert.equal(result.effects.accountedCostMicros, null);
  }
});

test('state and credentials changed during asynchronous final evidence reads cannot dispatch', async () => {
  for (const change of [f => { f.env.OPENAI_API_KEY = 'different-synthetic-test-key'; },
    f => { f.env.RUNVARA_OPENAI_ENABLED = 'false'; }, f => { f.env.RUNVARA_AI_MAX_OUTPUT_TOKENS = '600'; },
    f => { f.args.run.summary = 'Changed recorded source'; }, f => { f.jobContext.attempt++; },
    f => { f.jobContext.workspaceId = 'other-tenant'; }, f => { f.jobContext.workerId = 'other-worker'; },
    f => { f.advance(59000); }]) {
    const f = routedFixture(), read = f.readRoutingEvidence; let reads = 0;
    f.readRoutingEvidence = async subject => { const result = await read(subject); if (++reads === 2) change(f); return result; };
    const result = await f.run();
    assert.equal(result.used, false); assert.equal(f.posts.length, 0); assert.equal(f.reservations.size, 1);
    assert.equal(f.settlements.length, 0); assert.equal(result.effects.costStatus, 'unknown');
  }
});

test('acknowledged cost and token bounds must equal the exact routing upper bound', async () => {
  for (const patch of [{ reservedCostMicros: 10509 }, { reservedCostMicros: 10511 }, { reservedCostMicros: 0 },
    { reservedCostMicros: '10510' }, { reservedCostMicros: NaN }, { reservedInputTokens: 9999 },
    { reservedOutputTokens: 499 }, { reservedTotalTokens: 10499 }, { reservedRequests: 2 }, { currency: 'GBP' }]) {
    const f = routedFixture(), reserve = f.store.reserveProviderUsage;
    f.store.reserveProviderUsage = async (...args) => ({ ...await reserve(...args), ...patch });
    const result = await f.run();
    assert.equal(result.reason, 'AI_USAGE_RESPONSE_INVALID'); assert.equal(f.posts.length, 0);
    assert.equal(f.reservations.size, 1); assert.equal(f.settlements.length, 0); assert.equal(result.effects.costStatus, 'unknown');
  }
});

test('SQL denial and lost or malformed admission acknowledgments never dispatch or infer a refund', async () => {
  const denied = routedFixture();
  denied.store.reserveProviderUsage = async () => ({ dispatchAllowed: false, reason: 'AI_BUDGET_EXCEEDED' });
  assert.equal((await denied.run()).reason, 'AI_BUDGET_EXCEEDED'); assert.equal(denied.posts.length, 0);
  for (const malformed of [false, true]) {
    const f = routedFixture(), reserve = f.store.reserveProviderUsage;
    f.store.reserveProviderUsage = async (...args) => {
      const ack = await reserve(...args);
      if (!ack.dispatchAllowed) return ack;
      if (malformed) return { ...ack, reservationId: null };
      throw new Error('Lost committed reservation acknowledgment');
    };
    assert.equal((await f.run()).used, false);
    assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS');
    assert.equal(f.reservations.size, 1); assert.equal(f.posts.length, 0); assert.equal(f.settlements.length, 0);
  }
});

test('route fingerprint survives time passage but binds refreshed evidence without minting a new call key', async () => {
  const f = routedFixture(); await f.run();
  const reserved = f.reservations.values().next().value.input;
  f.advance(1000);
  assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS');
  f.routingEvidence.evidence.metrics.checkedAt++;
  assert.equal((await f.run()).used, false);
  assert.equal(f.reservations.size, 1); assert.equal(f.posts.length, 1); assert.equal(f.settlements.length, 1);
  assert.equal(f.reservations.values().next().value.input.callKey, reserved.callKey);
});

test('provider timeout, provisional usage and malformed receipts preserve uncertainty and forbid retry', async () => {
  for (const fetch of [async () => { throw new Error('Synthetic response lost'); },
    async () => response({ ...receiptBody(), status: 'in_progress' }),
    async () => response({ ...receiptBody(), model: 'wrong-model' }),
    async () => response({ ...receiptBody(), usage: {} })]) {
    const f = routedFixture(); let posts = 0;
    f.fetch = async (...args) => { posts++; return fetch(...args); };
    const result = await f.run();
    assert.equal(result.used, false); assert.equal(result.effects.costStatus, 'unknown');
    assert.equal(result.effects.usageStatus, 'uncertain'); assert.equal(f.settlements[0].outcome, 'uncertain');
    assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS'); assert.equal(posts, 1);
    assert.equal(f.settlements.length, 1); assert.equal(f.reservations.size, 1);
  }
});

test('lost settlement acknowledgment remains unknown and cannot dispatch the logical call again', async () => {
  const f = routedFixture(), settle = f.store.settleProviderUsage;
  f.store.settleProviderUsage = async (...args) => { await settle(...args); throw new Error('Synthetic lost settlement ack'); };
  const result = await f.run();
  assert.equal(result.reason, 'AI_USAGE_SETTLEMENT_UNCERTAIN'); assert.equal(result.effects.accountedCostMicros, null);
  assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS'); assert.equal(f.posts.length, 1); assert.equal(f.settlements.length, 1);
});

// In-memory responses simulate the existing SQL contract only. The production
// code still uses its existing tables/RPCs; these fixtures are not PostgreSQL
// concurrency or financial-accounting acceptance evidence.
function useAtomicStoreAdapter(f) {
  const reserve = f.store.reserveProviderUsage;
  f.rpcCalls = []; f.consumptions = 0;
  const conflict = () => Response.json({ code: 'P0001', message: 'Synthetic identity conflict' }, { status: 409 });
  const store = createStore({ SUPABASE_URL: 'https://routing-fixture.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key-only' }, {
    fetchImpl: async (url, options) => {
      const name = new URL(url).pathname.split('/').at(-1), p = JSON.parse(options.body);
      f.rpcCalls.push({ name, params: p });
      assert.equal(p.p_workspace_id, f.args.workspaceId);
      if (name === 'runvara_reserve_provider_usage') {
        let ack;
        try { ack = await reserve(p.p_workspace_id, { jobId: p.p_job_id, workerId: p.p_worker_id, jobAttempt: p.p_job_attempt,
          callKey: p.p_call_key, requestFingerprint: p.p_request_fingerprint, provider: p.p_provider, adapterId: p.p_adapter_id,
          model: p.p_model, inputTokenBound: p.p_input_token_bound, outputTokenBound: p.p_output_token_bound,
          pricingVersion: p.p_pricing_version, routeValidUntil: p.p_route_valid_until }); } catch { return conflict(); }
        const row = f.reservations.get(p.p_call_key);
        if (!ack.dispatchAllowed) return Response.json({ dispatch_allowed: false, reason: 'AI_LOGICAL_CALL_EXISTS',
          reservation_id: ack.reservationId, status: row.status ?? 'held', window_start: '2026-11-01', reserved_cost_micros: 10510 });
        return Response.json({ dispatch_allowed: true, reservation_id: ack.reservationId, status: 'held', window_start: ack.windowStart,
          reserved_requests: ack.reservedRequests, reserved_input_tokens: ack.reservedInputTokens, reserved_output_tokens: ack.reservedOutputTokens,
          reserved_total_tokens: ack.reservedTotalTokens, reserved_cost_micros: ack.reservedCostMicros, currency: ack.currency, pricing_version: ack.pricingVersion });
      }
      assert.equal(name, 'runvara_settle_provider_usage');
      const row = [...f.reservations.values()].find(row => row.ack.reservationId === p.p_reservation_id);
      if (!row || row.input.requestFingerprint !== p.p_request_fingerprint || row.input.jobId !== p.p_receipt.jobId) return conflict();
      const receiptDigest = briefDigest(p.p_receipt);
      if (row.settlement) return row.receiptDigest === receiptDigest && p.p_outcome === 'complete'
        ? Response.json({ ...row.settlement, idempotent: true }) : conflict();
      if (p.p_outcome === 'uncertain') {
        row.status = 'uncertain';
        return Response.json({ reservation_id: p.p_reservation_id, status: 'uncertain', held_cost_micros: 10510,
          reason: p.p_receipt.errorCode, idempotent: false });
      }
      assert.equal(p.p_outcome, 'complete'); // No cancellation or refund path.
      f.consumptions++; row.status = 'settled'; row.receiptDigest = receiptDigest;
      row.settlement = { reservation_id: p.p_reservation_id, status: 'settled', accounted_cost_micros: 1030,
        window_start: '2026-11-01', idempotent: false };
      return Response.json(row.settlement);
    }
  });
  f.store.reserveProviderUsage = store.reserveProviderUsage.bind(store);
  f.store.settleProviderUsage = store.settleProviderUsage.bind(store);
}

test('two instances share one atomic admission and consumption through the real store adapter', async () => {
  const f = routedFixture(); useAtomicStoreAdapter(f);
  const results = await Promise.all([f.run(), f.run()]);
  assert.equal(results.filter(result => result.used).length, 1);
  assert.equal(results.filter(result => result.reason === 'AI_LOGICAL_CALL_EXISTS').length, 1);
  assert.equal(f.reservations.size, 1); assert.equal(f.posts.length, 1); assert.equal(f.consumptions, 1);
  const reserveCalls = f.rpcCalls.filter(call => call.name === 'runvara_reserve_provider_usage');
  assert.equal(reserveCalls.length, 2); assert.deepEqual(reserveCalls[0].params, reserveCalls[1].params);
  assert.equal(reserveCalls[0].params.p_call_key, 'job_fixture:operator-brief:v1');
  assert.equal(reserveCalls[0].params.p_provider, 'openai'); assert.equal(reserveCalls[0].params.p_adapter_id, OPERATOR_BRIEF_ADAPTER);
  const saved = f.rpcCalls.find(call => call.name === 'runvara_settle_provider_usage').params;
  const reconciliation = { reservationId: saved.p_reservation_id, requestFingerprint: saved.p_request_fingerprint,
    outcome: 'complete', receipt: saved.p_receipt };
  const repeated = await f.store.settleProviderUsage(f.args.workspaceId, reconciliation);
  assert.equal(repeated.idempotent, true); assert.equal(f.consumptions, 1);
  for (const patch of [{ requestFingerprint: 'f'.repeat(64) }, { receipt: { ...saved.p_receipt, jobId: 'wrong-job' } },
    { receipt: { ...saved.p_receipt, providerRequestId: 'different-receipt' } }]) {
    await assert.rejects(f.store.settleProviderUsage(f.args.workspaceId, { ...reconciliation, ...patch }));
  }
  assert.equal(f.consumptions, 1); assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS'); assert.equal(f.posts.length, 1);
  await assert.rejects(f.store.settleProviderUsage('other-tenant', reconciliation));
  assert.equal(f.consumptions, 1);
});

test('real store uncertainty receipt retains the hold and denies a second dispatch', async () => {
  const f = routedFixture(); useAtomicStoreAdapter(f);
  let posts = 0; f.fetch = async () => { posts++; throw new Error('Synthetic lost provider response'); };
  const result = await f.run();
  assert.equal(result.effects.usageStatus, 'uncertain'); assert.equal(result.effects.accountedCostMicros, null);
  assert.equal(f.consumptions, 0); assert.equal(f.reservations.values().next().value.status, 'uncertain');
  assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS'); assert.equal(posts, 1);
  assert.equal(f.rpcCalls.filter(call => call.name === 'runvara_settle_provider_usage').length, 1);
});

test('production entry points do not construct the dormant routing-bound provider', async () => {
  for (const file of ['server.mjs', 'lib/scheduler.mjs']) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /createRoutingBoundAiProvider|readRoutingEvidence/);
  }
});

test('existing category maximum and component rounding determine the exact acknowledged cost', async () => {
  const f = routedFixture(), pricing = f.state.aiEconomics.governance.providers.openai.pricing[0];
  Object.assign(pricing, { inputMicrosPerMillionTokens: 1, cachedInputMicrosPerMillionTokens: 2,
    cacheWriteMicrosPerMillionTokens: 3, outputMicrosPerMillionTokens: 4, requestMicros: 7 });
  const digest = operatorBriefRoutingPolicyDigest({ modelProof: f.proof, pricing });
  f.routingEvidence.evidence.account.policyDigest = digest; f.routingEvidence.evidence.configuration.policyDigest = digest;
  const reserve = f.store.reserveProviderUsage;
  f.store.reserveProviderUsage = async (...args) => {
    const ack = await reserve(...args);
    if (ack.dispatchAllowed) { ack.reservedCostMicros = 9; f.reservations.values().next().value.ack.reservedCostMicros = 9; }
    return ack;
  };
  const settle = f.store.settleProviderUsage;
  f.store.settleProviderUsage = async (...args) => ({ ...await settle(...args), accountedCostMicros: 9 });
  // ceil(10000 * max(1,2,3) / 1e6) + ceil(500 * 4 / 1e6) + 7 = 9.
  const result = await f.run(); assert.equal(result.used, true); assert.equal(f.posts.length, 1);
  assert.equal(result.effects.accountedCostMicros, 9);
  assert.equal(f.reservations.values().next().value.ack.reservedCostMicros, 9);
});

test('settlement overrun keeps the existing exact cost string and cannot reopen admission', async () => {
  const f = routedFixture();
  f.store.settleProviderUsage = async inputWorkspace => {
    assert.equal(inputWorkspace, f.args.workspaceId);
    return { reservationId: 'provider_usage_fixture', status: 'overrun', accountedCostMicros: '900719925474099312345', idempotent: false };
  };
  const result = await f.run();
  assert.equal(result.effects.usageStatus, 'overrun'); assert.equal(result.effects.accountedCostMicros, '900719925474099312345');
  assert.equal((await f.run()).reason, 'AI_LOGICAL_CALL_EXISTS'); assert.equal(f.posts.length, 1);
});
