import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPacksmartServer } from '../server.mjs';
import { seedWorkspaceState } from '../lib/store.mjs';
import { createSessionToken, verifySessionToken } from '../lib/security.mjs';

const endpoint = '/api/agents/questions';
const question = 'How does a gearbox work?';
const answer = 'Synthetic gearbox answer';
const draft = () => ({ requestId: randomUUID(), question });

async function fixture(t, enabled = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'runvara-questions-'));
  const secret = randomUUID();
  const calls = [];
  const aiProvider = {
    generalQuestionAvailable: () => true,
    async answerGeneralQuestion({ question, workspaceId, jobId, jobContext, state }) {
      calls.push({ question, workspaceId, jobId, worker: jobContext.workerId, fields: Object.keys(state).sort() });
      return { used: true, summary: answer, effects: { submissionAttempts: 1, confirmedSubmissions: 1,
        uncertainSubmissions: 0, usageStatus: 'settled', costStatus: 'accounted', currency: 'USD',
        accountedCostMicros: 42, reservationId: 'reserve_test' } };
    }
  };
  const server = createPacksmartServer({
    NODE_ENV: 'test', SAAS_STATE_FILE: path.join(directory, 'state.json'), SESSION_SECRET: secret,
    CREDENTIALS_KEY: randomUUID(), SHOPIFY_PUBLIC_SYNC_ENABLED: 'false',
    ...(enabled ? { RUNVARA_GENERAL_QUESTIONS_ENABLED: 'true' } : {})
  }, { aiProvider, schedulerEnabled: false, agentOpsEnabled: false,
    fetchImpl: async () => assert.fail('Unexpected outbound request') });
  const { store, agentOps } = server.packsmart;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const users = {};
  for (const workspaceId of ['alpha', 'beta']) {
    const state = seedWorkspaceState({}, { workspaceId, email: 'owner@' + workspaceId + '.test', passwordHash: 'fixture' });
    if (workspaceId === 'alpha') {
      for (const [id, role] of [['admin', 'admin'], ['second', 'owner']]) {
        state.users.push({ id, email: id + '@alpha.test', role, sessionVersion: 1, active: true, passwordChangeRequired: false });
      }
    }
    await store.save(workspaceId, state);
    for (const user of state.users) {
      const token = createSessionToken({ userId: user.id, workspaceId, email: user.email, role: user.role }, secret);
      users[user === state.users[0] ? workspaceId : user.id] = { token, csrf: verifySessionToken(token, secret).csrf };
    }
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(who, url, body, csrf = users[who].csrf) {
    const response = await fetch(base + url, { method: body === undefined ? 'GET' : 'POST',
      headers: { Cookie: 'packsmart_session=' + users[who].token, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  }
  return { calls, request, agentOps, store, aiProvider };
}

test('one explicit question produces one answer only for the requesting owner, outside business history', async t => {
  const { request, calls, agentOps, store } = await fixture(t);
  assert.equal((await request('alpha', '/api/bootstrap')).body.generalQuestionsEnabled, true);
  assert.notEqual((await request('admin', '/api/bootstrap')).body.generalQuestionsEnabled, true);
  const input = draft();
  const submitted = await request('alpha', endpoint, input);
  assert.equal(submitted.status, 202);
  const { jobId } = submitted.body;
  assert.match(jobId, /^job_[0-9a-f-]{36}$/);
  assert.deepEqual(submitted.body, { jobId, status: 'queued' });
  const url = endpoint + '/' + jobId;
  assert.equal((await request('alpha', endpoint, input)).body.jobId, jobId);
  assert.equal((await request('alpha', endpoint, { ...input, question: 'Why is the sky blue?' })).status, 409);
  assert.equal((await request('alpha', url)).body.status, 'queued');
  assert.deepEqual(calls, []);
  await agentOps.tick();
  assert.deepEqual((await request('alpha', endpoint, input)).body, { jobId, status: 'answered' });
  await agentOps.tick();
  assert.deepEqual(calls, [{ question, workspaceId: 'alpha', jobId, worker: agentOps.workerId,
    fields: ['agentOps', 'agentSettings', 'aiEconomics', 'workspace'] }]);
  const result = await request('alpha', url);
  assert.equal(result.status, 200);
  assert.equal(result.cache, 'no-store');
  assert.deepEqual(result.body, { jobId, status: 'answered', answer });
  assert.equal((await request('beta', url)).status, 404);
  assert.equal((await request('second', url)).status, 404);
  assert.equal((await request('admin', url)).status, 403);
  const state = await store.get('alpha');
  const jobs = await store.listAgentJobs('alpha');
  assert.equal(jobs.length, 1);
  assert.equal(state.agentRuns.length, 0);
  assert.equal(state.approvals.length, 0);
  assert.ok(state.audit.some(entry => entry.detail?.jobId === jobId));
  const snapshot = await request('admin', '/api/agent-ops');
  assert.equal(snapshot.status, 200);
  const sharedJob = snapshot.body.jobs.find(job => job.id === jobId);
  assert.ok(sharedJob);
  for (const field of ['payload', 'result', 'idempotency_key']) assert.ok(!Object.hasOwn(sharedJob, field));
  const records = JSON.stringify([state, jobs, snapshot.body]);
  for (const value of [question, answer]) assert.equal(records.includes(value), false);
});

test('owner and CSRF checks, input restrictions and the generic queue reject invalid questions before enqueue', async t => {
  const { request, store, calls } = await fixture(t);
  assert.equal((await request('admin', endpoint, draft())).status, 403);
  assert.equal((await request('alpha', endpoint, draft(), '')).status, 403);
  for (const body of [
    { ...draft(), workspaceId: 'beta' }, { ...draft(), model: 'override' }, { ...draft(), requestId: 'bad' },
    ...['What is 30% of £40?', 'Send an email', 'Who is buyer@example.test?', 'What is the weather today?',
      'What is my order #4521?', 'a'.repeat(1001)].map(question => ({ ...draft(), question }))
  ]) assert.equal((await request('alpha', endpoint, body)).status, 400);
  assert.equal((await request('alpha', '/api/agent-ops/jobs', {
    type: 'agent_command', payload: { schema: 'runvara-general-question/v1', command: question }
  })).status, 400);
  assert.deepEqual(await store.listAgentJobs('alpha'), []);
  assert.deepEqual(calls, []);
});

test('the question pilot stays off by default even with a ready provider', async t => {
  const { request, store } = await fixture(t, false);
  const bootstrap = await request('alpha', '/api/bootstrap');
  assert.equal(bootstrap.status, 200);
  assert.notEqual(bootstrap.body.generalQuestionsEnabled, true);
  assert.equal((await request('alpha', endpoint, draft())).status, 409);
  assert.deepEqual(await store.listAgentJobs('alpha'), []);
});

test('the existing daily AI budget blocks cloud questions before dispatch', async t => {
  const { request, store, calls, agentOps } = await fixture(t);
  await agentOps.configureWorkspace('alpha', { dailyAiUnitLimit: 0 });
  assert.equal((await request('alpha', endpoint, draft())).status, 429);
  assert.deepEqual(await store.listAgentJobs('alpha'), []);
  assert.deepEqual(calls, []);
});

test('signing out before a queued question runs revokes permission to submit it', async t => {
  const { request, calls, agentOps } = await fixture(t);
  assert.equal((await request('alpha', endpoint, draft())).status, 202);
  assert.equal((await request('alpha', '/api/auth/logout', {})).status, 200);
  await agentOps.tick();
  assert.deepEqual(calls, []);
});

test('uncertain settlement withholds the answer and replay never submits a second request', async t => {
  const { request, calls, agentOps, aiProvider } = await fixture(t);
  const respond = aiProvider.answerGeneralQuestion;
  aiProvider.answerGeneralQuestion = async input => {
    const reply = await respond(input);
    reply.effects.usageStatus = 'uncertain';
    return reply;
  };
  const input = draft();
  const { jobId } = (await request('alpha', endpoint, input)).body;
  await agentOps.tick();
  assert.deepEqual((await request('alpha', endpoint + '/' + jobId)).body, { jobId, status: 'unavailable' });
  assert.deepEqual((await request('alpha', endpoint, input)).body, { jobId, status: 'unavailable' });
  assert.equal((await request('alpha', '/api/agent-ops/jobs/' + jobId + '/retry', {})).status, 409);
  await agentOps.tick();
  assert.equal(calls.length, 1);
});
