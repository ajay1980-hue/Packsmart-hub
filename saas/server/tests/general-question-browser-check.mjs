// Run using Node 22 from saas/server. Only localhost, synthetic data and a
// simulated accounting ledger. Never load production environment or credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createPacksmartServer } from '../server.mjs';
import { createStore, seedWorkspaceState } from '../lib/store.mjs';
import { createSessionToken } from '../lib/security.mjs';
import { createAiProvider } from '../lib/ai-provider.mjs';
import { OPERATOR_BRIEF_ENDPOINT } from '../lib/operator-brief-policy.mjs';

const folder = await mkdtemp(path.join(os.tmpdir(), 'question-ui-'));
const env = { NODE_ENV:'test', SESSION_SECRET:randomUUID(), CREDENTIALS_KEY:randomUUID(),
  SHOPIFY_PUBLIC_SYNC_ENABLED:'false', SAAS_STATE_FILE:path.join(folder,'workspace.json'),
  RUNVARA_GENERAL_QUESTIONS_ENABLED:'true', RUNVARA_OPENAI_ENABLED:'true', OPENAI_API_KEY:'local-synthetic-only-never-send' };
const store = createStore(env);
const now = Date.now(), workspaceId = 'illustration', model = 'gpt-5.6-luna';
const state = seedWorkspaceState({}, {workspaceId, name:'Example workspace', email:'owner@example.test', passwordHash:'fixture'});
const caps = {maxRequests:5, maxCostMicros:1000000, maxInputTokens:50000, maxOutputTokens:10000, maxTotalTokens:60000};
const freshness = {checkedAt:now-1000, expiresAt:now+3600000, verified:true};
state.aiEconomics = {monthlyCostLimitUsd:1, routingMode:'economy', governance:{
  version:1, enabled:true, currency:'USD', accountingStartAt:now-10000, configuredAt:now-20000, tenantLimits:caps,
  providers:{openai:{enabled:true, allowedAdapters:['openai-responses'], allowedModels:[model], limits:caps,
    adapters:{'openai-responses':{enabled:true, atomicUsageCutoverAt:now-10000, generalQuestionModels:{
      [model]:{...freshness, requestShape:'general-question:v1', endpoint:OPERATOR_BRIEF_ENDPOINT,
        allBillableInputTokensCovered:true, outputLimitCoversAllBillableOutput:true, maxBillableInputTokens:10000,
        maxBillableOutputTokens:2000, cacheWriteMode:'reported'}
    }}},
    pricing:[{...freshness, version:'synthetic', adapterId:'openai-responses', modelId:model, allInUpperBound:true,
      currency:'USD', inputMicrosPerMillionTokens:1000000, cachedInputMicrosPerMillionTokens:1000000,
      cacheWriteMicrosPerMillionTokens:1000000, outputMicrosPerMillionTokens:1000000, requestMicros:0}]
  }}}};
const question = 'How does a gearbox work?', text = 'Synthetic answer. Different gear ratios change speed and torque.';
const reservations = new Set(), calls = [], settled = [], errors = [];
const ledger = {
  provider:'supabase',
  async reserveProviderUsage(id, data) {
    assert.equal(id, workspaceId);
    assert.ok(!reservations.has(data.callKey));
    reservations.add(data.callKey);
    return {dispatchAllowed:true, reservationId:'synthetic_' + data.jobId, status:'held', currency:'USD',
      reservedRequests:1, reservedInputTokens:10000, reservedOutputTokens:500, reservedTotalTokens:10500,
      reservedCostMicros:10500, windowStart:new Date().toISOString().slice(0,7)+'-01', pricingVersion:'synthetic'};
  },
  async getOperatorBriefContext(id, jobId) {
    const j = await store.getAgentJob(id,jobId);
    return {workspaceId:id, aiEconomics:(await store.get(id)).aiEconomics, executionPolicy:{commanderEnabled:true},
      job:{workspaceId:id, jobId, type:j.type, status:j.status, workerId:j.worker_id, attempt:j.attempts,
        leaseUntil:j.lease_until, createdAt:j.created_at, provider:j.ai_provider, model:j.ai_model}};
  },
  async settleProviderUsage(id, data) {
    settled.push(data.outcome);
    return {reservationId:data.reservationId, status:'settled', accountedCostMicros:60};
  }
};
const aiProvider = createAiProvider({env,store:ledger,fetchImpl:async (url,init) => {
  const body = JSON.parse(init.body);
  calls.push(body.input);
  assert.equal(url, OPERATOR_BRIEF_ENDPOINT);
  assert.equal(body.input, question);
  assert.equal(body.store, false);
  assert.doesNotMatch(init.body, /illustration|owner@example|Example workspace|synthetic-only|tools":/);
  const response = Response.json({id:'resp_'+randomUUID(), object:'response', model, status:'completed',
    output:[{content:[{type:'output_text',text}]}],
    usage:{input_tokens:50, output_tokens:10, total_tokens:60, input_tokens_details:{cached_tokens:0,cache_write_tokens:0}}});
  Object.defineProperty(response,'url',{value:url});
  return response;
}});
let browser, server;
try {
  await store.save(workspaceId,state);
  // Use a test-only origin for CSRF validation. Assign the ephemeral port
  // first, then hand the loopback listener to the real application.
  const { createServer } = await import('node:http');
  server = createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const app = createPacksmartServer({...env,APP_PUBLIC_URL:base}, {store,aiProvider,agentOpsEnabled:false,schedulerEnabled:false,
    fetchImpl:async () => {errors.push('external request'); throw Error('External calls disabled');}});
  server.on('request', (req,res) => app.emit('request',req,res));
  browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined});
  for (const width of [390,1440]) {
    const context = await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
    const user = state.users[0];
    const token = createSessionToken({userId:user.id,workspaceId,email:user.email,role:'owner'},env.SESSION_SECRET);
    await context.addCookies([{name:'packsmart_session',value:token,url:base,httpOnly:true,sameSite:'Strict'}]);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== base || (req.method() !== 'GET' && url.pathname !== '/api/agents/questions')) {
        errors.push('unexpected ' + req.method() + ' ' + url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(base,{waitUntil:'networkidle'});
    if (await page.locator('#mobile-menu').isVisible()) await page.locator('#mobile-menu').click();
    await page.locator('#main-nav [data-view="ai-team"]').click();
    const panel = page.locator('#commander-questions');
    await panel.locator('summary').click();
    const ask = async value => {
      await panel.locator('#general-question').fill(value);
      await panel.locator('[data-ask]').click();
    };
    const before = calls.length;
    await ask('30% of £40');
    assert.match(await panel.locator('output').innerText(),/£12/);
    assert.equal(await panel.locator('[data-cloud]').isVisible(),false);
    await ask('What is my order #5555?');
    assert.equal(await panel.locator('[data-cloud]').isVisible(),false);
    await ask(question);
    const cloud = panel.locator('[data-ask-cloud]');
    await cloud.waitFor();
    assert.equal(calls.length,before);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1),true);
    const submitted = page.waitForResponse(r => r.url() === base+'/api/agents/questions' && r.request().method() === 'POST');
    await cloud.click();
    assert.equal((await submitted).status(),202);
    await app.packsmart.agentOps.tick();
    await panel.locator('output').filter({hasText:text}).waitFor();
    assert.equal(calls.length,before+1);
    await ask(question);
    await cloud.click();
    await panel.locator('output').filter({hasText:text}).waitFor();
    assert.equal((await store.listAgentJobs(workspaceId)).length,before+1);
    assert.equal(calls.length,before+1);
    await context.close();
    console.log('Question flow passed at '+width+' px');
  }
  assert.deepEqual(errors,[]);
  assert.equal(reservations.size,2);
  assert.deepEqual(settled,['complete','complete']);
  assert.deepEqual(calls,[question,question]);
  await app.packsmart.drain();
} finally {
  await browser?.close();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await rm(folder,{recursive:true,force:true});
}
