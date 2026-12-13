import test from 'node:test';
import assert from 'node:assert/strict';
import { agentTeamSnapshot, defaultAgentSettings, recordAgentRun, routeCommand, runCommander } from '../lib/agents.mjs';
import { seedWorkspaceState } from '../lib/store.mjs';
import { routeAiWork } from '../lib/ai-economics.mjs';

function connectedState() {
  const state = seedWorkspaceState({});
  state.products = [{ id: 'p1', title: 'Protective Bubble Pouches Pack of 50', handle: 'bubble-pouches', status: 'active', description: 'Protective self-seal bubble pouches for ecommerce dispatch and reliable parcel protection.', image: 'https://cdn.shopify.com/p.png', variants: [{ id: 'v1', sku: 'BP-50', title: '50', price: 12, inventory: 4, available: true }] }];
  state.economics['BP-50'] = { landed: 3, packing: 0.2, delivery: 3, handling: 0.5, paymentFee: 0.3, channelFee: 0, advertising: 0, otherVariable: 0, marginFloor: 20 };
  state.integrationStatus.shopify = { status: 'connected', detail: 'Healthy', lastSyncAt: new Date().toISOString() };
  return state;
}

test('Commander routes natural Packsmart commands to relevant specialists', () => {
  assert.deepEqual(routeCommand('What stock do I need next week?'), ['stock']);
  assert.ok(routeCommand('Why were profits lower yesterday?').includes('finance'));
  const full = routeCommand('Sort Packsmart out today');
  for (const id of ['health_watch', 'finance', 'stock', 'pricing', 'shopify', 'ebay', 'sales']) assert.ok(full.includes(id));
});

test('the subject determines routing across review wording and workspace limits', () => {
  for (const [subject, agents, proTier] of [
    ['pending approvals', ['compliance'], 'quality'],
    ['spending limits', ['compliance'], 'quality'],
    ['customer data', ['compliance'], 'quality'],
    ['stock', ['stock'], 'balanced'],
    ['customer complaints', ['customer_service'], 'balanced']
  ]) {
    for (const command of [`Review ${subject}`, `Deep review of ${subject}`, `Full audit of ${subject}`]) {
      assert.deepEqual(routeCommand(command), agents, command);
      for (const [plan, routingMode, tier] of [
        ['pro', 'balanced', proTier], ['growth', 'balanced', 'balanced'], ['starter', 'balanced', 'economy'],
        ['pro', 'economy', 'economy'], ['starter', 'quality', 'economy']
      ]) {
        const state = { subscription: { plan }, aiEconomics: { routingMode } };
        const route = routeAiWork(state, { jobType: 'agent_command', payload: { command } });
        assert.equal(route.tier, tier, `${command} on ${plan} / ${routingMode}`);
        assert.equal(route.plannedOnly, true);
      }
    }
  }
  assert.deepEqual(routeCommand('Which private customer data do we store?'), ['compliance']);
  assert.deepEqual(routeCommand('Who can see information about our customers?'), ['compliance']);
  assert.deepEqual(routeCommand('Check customer privacy'), ['compliance']);
  assert.deepEqual(routeCommand('How much money can we spend?'), ['compliance']);
  assert.deepEqual(routeCommand('Review customer feedback'), ['customer_service']);
  assert.deepEqual(routeCommand('Check everything about pending approvals'), ['compliance']);
  assert.deepEqual(routeCommand('Full audit of stock and pending approvals'), ['stock', 'compliance']);
  assert.deepEqual(routeCommand('Full audit of customer data and complaints'), ['customer_service', 'compliance']);
  assert.deepEqual(routeCommand('Please run a full audit'), routeCommand('Sort Packsmart out today'));
});

test('questions about spending stay informational while action instructions still require approval', async () => {
  const state = connectedState();
  const before = state.approvals.length;
  for (const command of ['Review spend', 'Deep review of spend', 'Full audit of spend', 'What are our spend limits?', 'How much can we spend?', 'How much did we spend last month?']) {
    const run = await runCommander(state, command);
    assert.equal(run.approvalId, null, command);
    assert.equal(run.workStatus, 'COMPLETED', command);
    assert.equal(state.approvals.length, before);
  }
  for (const command of ['Pay £15', 'Can I spend £15?', 'Review spend and spend £15', 'Review spend and pay £15']) {
    const run = await runCommander(state, command);
    assert.ok(run.approvalId, command);
    assert.equal(run.workStatus, 'REQUIRES APPROVAL');
    assert.equal(run.executedExternally, false);
    assert.equal(state.approvals[0].status, 'pending');
  }
});

test('a named review outside the recognised subjects requests clarification locally', async () => {
  const state = connectedState();
  for (const command of ['Review upholstery', 'Deep review of upholstery', 'Full audit of upholstery']) {
    assert.equal(routeAiWork(state, { jobType: 'agent_command', payload: { command } }).tier, 'deterministic');
    const run = await runCommander(state, command);
    assert.deepEqual(run.routedAgents, []);
    assert.equal(run.workStatus, 'BLOCKED');
    assert.match(run.summary, /name the subject/i);
    assert.deepEqual(run.decisionContext, []);
  }
});

test('Commander runs specialists concurrently and returns a structured brief', async () => {
  const state = connectedState();
  const run = await runCommander(state, 'Sort Packsmart out today');
  assert.equal(run.results.length, run.routedAgents.length);
  assert.ok(run.summary.includes('variant'));
  assert.ok(run.priorities.length > 0);
  assert.equal(run.results.find(item => item.agentId === 'stock').status, 'Warning');
  assert.equal(run.results.find(item => item.agentId === 'ebay').data.connection.status, 'not_configured');
});

test('agent activity is auditable and does not store credentials', async () => {
  const state = connectedState();
  state.connections.push({ provider: 'shopify', encryptedCredentials: 'secret-ciphertext-value' });
  const run = await runCommander(state, 'Audit Shopify');
  recordAgentRun(state, run, 'owner');
  assert.equal(state.agentRuns[0].id, run.id);
  assert.ok(state.agentActivity.length >= 2);
  assert.equal(JSON.stringify(state.agentActivity).includes('secret-ciphertext-value'), false);
});

test('all agents default safely and financial workers do not execute actions', () => {
  const settings = defaultAgentSettings();
  assert.equal(settings.pricing.autonomy, 2);
  assert.equal(settings.finance.autonomy, 1);
  assert.ok(Object.values(settings).every(item => item.autonomy <= 2));
  const team = agentTeamSnapshot(seedWorkspaceState({}));
  assert.equal(team.length, 15);
  assert.equal(team.find(item => item.id === 'commander').lastFinding, 'Ready for a business command.');
});

test('failure behaviour reports missing integrations instead of inventing data', async () => {
  const state = seedWorkspaceState({});
  const run = await runCommander(state, 'Check eBay and Shopify');
  const ebay = run.results.find(item => item.agentId === 'ebay');
  const shopify = run.results.find(item => item.agentId === 'shopify');
  assert.match(ebay.finding, /Not configured|NOT CONNECTED|Secure read-only/i);
  assert.match(shopify.finding, /NOT CONNECTED|Secure Admin API/i);
  assert.ok(ebay.confidence < 0.5);
  assert.ok(shopify.confidence < 0.5);
});
