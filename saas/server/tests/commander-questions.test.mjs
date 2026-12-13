import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import * as questions from '../lib/commander-calculator.mjs';
import { runCommander } from '../lib/agents.mjs';
import { routeAiWork } from '../lib/ai-economics.mjs';
import { seedWorkspaceState } from '../lib/store.mjs';

const script = await readFile(new URL('../../commander-questions.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function browser(t, model, options) {
  const dom = new JSDOM(html, { url: 'https://local.test/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.isSecureContext = true;
  window.RunvaraCalculate = questions.localAnswer;
  window.RunvaraAllowQuestion = questions.allowedGeneralQuestion;
  window.TextEncoder = TextEncoder;
  Object.defineProperty(window, 'crypto', { value: webcrypto });
  window.LanguageModel = model;
  let calls = 0;
  window.fetch = () => { calls++; throw new Error('Unexpected network access'); };
  const panel = window.document.getElementById('commander-questions');
  const output = panel.querySelector('output'), input = panel.querySelector('textarea');
  const handoff = panel.querySelector('[data-handoff]');
  window.eval(script);
  let enabled = true;
  const controller = window.RunvaraQuestions.mount(panel, () => enabled, options);
  panel.hidden = false;
  panel.open = true;
  t.after(() => assert.equal(calls, 0));
  return {
    window, output, input, handoff, panel, controller, disable: () => { enabled = false; },
    cloud: panel.querySelector('[data-cloud]'), send: panel.querySelector('[data-ask-cloud]'),
    preview: handoff.querySelector('#question-copy'), share: handoff.querySelector('[data-share]'),
    copy: handoff.querySelector('[data-copy]'), feedback: handoff.querySelector('[data-feedback]'),
    async ask(text) {
      input.value = text;
      input.dispatchEvent(new window.Event('input'));
      panel.querySelector('[data-ask]').click();
      await tick();
      return output.textContent;
    }
  };
}

test('whole-expression arithmetic and units use local fixed-point calculations', () => {
  for (const [q, expected] of [
    ['30% of £40', '£12'], ['How much is 17.5 percent of £2.50?', '£0.4375'],
    ['convert 950 g to kg', '0.95 kg'], ['2.5 km in m', '2500 m'], ['2 + 2', '4'],
    ['What’s 0.1 plus 0.2?', '0.3'], ['10 divided by 3', '≈ 3.333333'], ['12 × 0.5', '6'],
    ['10 - 15', '−5'], ['1 ÷ 0', 'Division by zero is undefined.']
  ]) assert.equal(questions.localAnswer(q), expected, q);
  assert.match(questions.localAnswer('20 kg to cm'), /different/);
  assert.match(questions.localAnswer('Margin: cost £8, sell £10'), /margin 20% · Markup 25% · Difference £2/);
  assert.match(questions.localAnswer('Markup cost £10 sell £8'), /margin −25% · Markup −20%/);
  assert.match(questions.localAnswer('Margin cost £0 sell £5'), /Markup undefined/);
  assert.equal(questions.localAnswer('Margin cost £8 sell £10 and change prices'), null);
  for (const q of ['2 + 2 and buy stock', '4*5; delete data', '1/0 or 1', '5e5 + 1', '1'.repeat(1001), '1 + 1 + 1']) {
    assert.equal(questions.localAnswer(q), null);
  }
});

test('a local calculation reaches neither specialists nor decisions and obeys Commander policy', async () => {
  const state = seedWorkspaceState({});
  state.decisions = [{status:'active',content:'private'}];
  const run = await runCommander(state, '30% of £40', { specialist: () => assert.fail() });
  assert.equal(run.summary, '£12');
  assert.equal(run.workStatus, 'COMPLETED');
  assert.equal(run.modelCalls, 0);
  assert.deepEqual(run.routedAgents, []);
  assert.deepEqual(run.decisionContext, []);
  assert.equal(run.approvalId, null);
  state.agentSettings.commander = { enabled: false };
  await assert.rejects(runCommander(state, '30% of £40'), { code: 'COMMANDER_DISABLED' });
});

test('quality mode keeps quick facts local and keeps multi-part requests on the approval path', async () => {
  const state = seedWorkspaceState({});
  state.aiEconomics = { routingMode: 'quality' };
  state.subscription.plan = 'pro';
  const tier = command => routeAiWork(state, {jobType:'agent_command',payload:{command}}).tier;
  for (const [command, agent] of [
    ['How many pending approvals?', 'compliance'], ['How many orders are open?', 'operations'],
    ['Stock status','stock'], ['How many variants are out of stock?', 'stock']
  ]) {
    const run = await runCommander(state, command);
    assert.equal(tier(command), 'deterministic');
    assert.deepEqual(run.routedAgents, [agent]);
    assert.equal(run.localOnly, true);
    assert.deepEqual(run.decisionContext, []);
  }
  for (const command of ['2 + 2 and buy stock', 'How many pending approvals? Pay £20', 'Stock status and change prices']) {
    assert.equal(tier(command), 'quality');
    const run = await runCommander(state, command);
    assert.equal(run.workStatus, 'REQUIRES APPROVAL');
    assert.ok(run.approvalId);
    assert.equal(run.executedExternally, false);
  }
  const other = await runCommander(state, 'How does a gearbox work?');
  assert.deepEqual(other.routedAgents, []);
  assert.match(other.summary, /General question/);
});

test('no workspace or device model for calculations, private or time-sensitive questions', async t => {
  let probes = 0;
  const ui = browser(t, { availability() { probes++; }, create() { probes++; } });
  assert.match(await ui.ask('20% of £200'), /£40/);
  assert.match(await ui.ask('What was our revenue?'), /business command/);
  assert.match(await ui.ask('What was our\nrevenue?'), /business command/);
  assert.match(await ui.ask('2+2 and buy stock'), /No action was taken/);
  assert.match(await ui.ask('Please send a refund'), /No action was taken/);
  assert.ok(ui.handoff.hidden);
  assert.match(await ui.ask('Weather today?'), /reliable source/);
  assert.match(ui.handoff.querySelector('textarea').value, /current primary sources/);
  ui.disable();
  assert.equal(await ui.ask('Explain gravity'), '');
  assert.equal(probes, 0);
});

test('unavailable device gives a manual prompt without initiating a download', async t => {
  let created = 0;
  const ui = browser(t, { availability: async () => 'downloadable', create() { created++; } });
  assert.match(await ui.ask('Explain gravity'), /unavailable/);
  assert.equal(created, 0);
  assert.match(ui.handoff.querySelector('textarea').value, /Explain gravity/);
  ui.controller.reset();
  assert.equal(ui.input.value, '');
  assert.equal(ui.handoff.querySelector('textarea').value, '');
});

test('an outdated panel leaves the rest of the app running with handoff unavailable', t => {
  const ui = browser(t);
  const previous = ui.panel.cloneNode(true);
  previous.querySelector('[data-share]').remove();
  assert.equal(ui.window.RunvaraQuestions.mount(previous, () => true), null);
});

test('only a deliberate tap shares exactly the reviewed text, never a URL, previous prompt or tenant context', async t => {
  const ui = browser(t);
  const shared = [], copied = [];
  const nav = ui.window.navigator;
  nav.share = async data => { shared.push({...data}); };
  nav.canShare = data => !!data.text;
  nav.clipboard = {writeText: async text => { copied.push(text); }};
  await ui.ask('Explain gravity');
  await ui.ask('What is the weather today?');
  const {value} = ui.preview;
  assert.match(value, /current primary sources/);
  assert.doesNotMatch(value, /gravity|https?:|workspace/);
  assert.equal(ui.share.hidden, false);
  assert.deepEqual([shared, copied], [[], []]);
  const link = ui.handoff.querySelector('a');
  assert.equal(link.href, 'https://chatgpt.com/');
  assert.equal(link.referrerPolicy || link.getAttribute('referrerpolicy'), 'no-referrer');
  assert.ok(link.relList.contains('noreferrer') && link.relList.contains('noopener'));
  ui.share.click();
  ui.share.click();
  ui.copy.click();
  await tick();
  assert.deepEqual(shared, [{text:value}]);
  assert.deepEqual(copied, []);
  assert.match(ui.feedback.textContent, /selected app/);
  ui.copy.click();
  await tick();
  assert.deepEqual(copied, [value]);
  assert.match(ui.feedback.textContent, /Copied/);
});

test('cancellation and rejected sharing never trigger a clipboard write or navigation', async t => {
  const ui = browser(t);
  let writes = 0;
  ui.window.navigator.clipboard = {writeText: () => { writes++; }};
  for (const [name,expected] of [['AbortError', /cancelled/], ['NotAllowedError', /unavailable/]]) {
    ui.window.navigator.share = async () => { throw new ui.window.DOMException('private error', name); };
    await ui.ask('Explain gravity');
    ui.share.click();
    await tick();
    assert.match(ui.feedback.textContent, expected);
    assert.doesNotMatch(ui.feedback.textContent, /private error/);
    assert.match(ui.preview.value, /gravity/);
    assert.equal(ui.copy.disabled, false);
    assert.equal(ui.window.location.href,'https://local.test/');
  }
  assert.equal(writes, 0);
});

test('unsupported share, blocked permissions and offline files keep manual selection usable', async t => {
  const ui = browser(t), nav = ui.window.navigator;
  for (const setup of [
    () => {},
    () => { nav.share = async () => {}; nav.canShare = () => false; },
    () => { nav.canShare = () => { throw new Error(); }; nav.clipboard = {writeText: async () => { throw new Error(); }}; },
    () => { nav.canShare = () => true; ui.window.isSecureContext = false; }
  ]) {
    setup();
    await ui.ask('Explain gears');
    assert.equal(ui.share.hidden,true);
    ui.copy.click();
    await tick();
    assert.match(ui.feedback.textContent, /selected text/);
    assert.equal(ui.preview.selectionStart, 0);
    assert.equal(ui.preview.selectionEnd, ui.preview.value.length);
    assert.equal(ui.preview.ownerDocument.activeElement,ui.preview);
  }
});

test('no handoff for sensitive details, action requests or local calculations', async t => {
  const ui = browser(t);
  let transfers = 0;
  const nav = ui.window.navigator;
  nav.share = nav.canShare = () => { transfers++; return true; };
  nav.clipboard = {writeText() { transfers++; }};
  for (const text of ['20% of £50', 'My orders', 'Send a refund', 'Order #1234', 'Customer ID 1234',
    'API_KEY=example', 'Bearer example', 'Access\u200b_token=sample', 'What is alice@example.test?',
    'invoice number 12345', 'Review https://local.test/?code=sample', 'Call 01234 000 000']) {
    await ui.ask(text);
    assert.equal(ui.handoff.hidden, true, text);
    assert.equal(ui.preview.value, '');
    ui.share.click();
    ui.copy.click();
  }
  assert.equal(transfers, 0);
});

test('stale, hidden, modified and signed-out prompts cannot be transferred', async t => {
  const ui = browser(t);
  let calls = 0;
  ui.window.navigator.share = async () => { calls++; };
  ui.window.navigator.clipboard = {writeText: async () => { calls++; }};
  for (const change of [() => { ui.input.value = 'new'; }, () => { ui.preview.value = 'modified'; },
    () => { ui.panel.hidden = true; }, () => { ui.handoff.hidden = true; }, ui.disable]) {
    ui.panel.hidden = false;
    await ui.ask('Explain gravity');
    assert.equal(ui.handoff.hidden, false);
    change();
    ui.copy.click();
    ui.share.click();
    assert.equal(ui.preview.value,'');
    const click = new ui.window.MouseEvent('click', {bubbles:true,cancelable:true});
    ui.handoff.querySelector('a').dispatchEvent(click);
    assert.equal(click.defaultPrevented, true);
  }
  assert.equal(calls, 0);
});

test('a late chooser or clipboard result cannot restore a stale prompt after an edit, logout or expiry', async t => {
  const ui = browser(t);
  let finish;
  const pending = () => new Promise(resolve => { finish = resolve; });
  ui.window.navigator.share = pending;
  ui.window.navigator.clipboard = {writeText: pending};
  await ui.ask('Explain gravity');
  ui.share.click();
  await ui.ask('What are magnets?');
  finish();
  await tick();
  assert.equal(ui.feedback.textContent, '');
  assert.match(ui.preview.value,/magnets/);
  ui.copy.click();
  ui.controller.reset();
  finish();
  await tick();
  assert.equal(ui.feedback.textContent, '');
  assert.equal(ui.preview.value, '');
  ui.panel.open = true;
  await ui.ask('Explain daylight');
  ui.share.click();
  ui.disable();
  finish();
  await tick();
  assert.equal(ui.handoff.hidden, true);
  assert.equal(ui.feedback.textContent, '');
  assert.equal(ui.preview.value, '');
});

test('device answers are untrusted text with a new session for each question', async t => {
  const sent = [], setups = [];
  let destroyed = 0;
  const ui = browser(t, { availability: async () => 'available', async create(options) {
    setups.push(options.initialPrompts);
    return { async prompt(text) { sent.push(text); return '<img src=x onerror=prompt(1)>'; }, destroy() { destroyed++; } };
  }});
  for (const q of ['How does a gearbox work?', 'Explain photosynthesis']) {
    assert.match(await ui.ask(q), /Unverified answer/);
    assert.equal(ui.output.querySelector('img'), null);
    assert.ok(ui.handoff.hidden);
  }
  assert.deepEqual(sent, ['How does a gearbox work?', 'Explain photosynthesis']);
  assert.equal(setups.length, 2);
  assert.ok(setups.every(s => s.length === 1 && s[0].role === 'system' && !s[0].content.includes('gearbox')));
  assert.equal(destroyed, 2);
});

test('late model output cannot replace a newer answer or follow a logout', async t => {
  let complete, signal;
  const ui = browser(t, { availability: async () => 'available', async create(config) {
    signal = config.signal;
    return { prompt: () => new Promise(r => { complete = r; }), destroy() {} };
  }});
  await ui.ask('Explain gravity');
  await ui.ask('2+2');
  assert.ok(signal.aborted);
  complete('obsolete');
  await tick();
  assert.match(ui.output.textContent, /4$/);
  await ui.ask('Explain gravity');
  ui.controller.reset();
  complete('obsolete');
  await tick();
  assert.ok(signal.aborted);
  assert.equal(ui.output.textContent, '');
});

const safeQuestion = 'How does a gearbox work?';
const jobId = 'job_64fb3928-29fd-4ab8-856e-a67359f107ff';
const queued = { jobId, status: 'queued' };
const finished = { jobId, status: 'answered', answer: '<img src=x>Gears change speed and torque.' };
async function until(condition) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Question panel did not settle.');
}

test('a cloud answer needs an eligible session, a safe question and a separate owner click', async t => {
  const calls = [];
  let scope = null;
  const ui = browser(t, null, { questionScope: () => scope, request: async (path, config) => {
    calls.push([path, config]); return config.method === 'POST' ? queued : finished;
  }});
  await ui.ask(safeQuestion);
  assert.equal(ui.cloud.hidden, true);
  ui.send.click();
  scope = new Map();
  for (const text of ['2+2', 'Please send a refund', 'What was our revenue?', 'Order #1234',
    'What is alice@example.test?', 'What is the weather today?', 'I need legal advice', 'What is my API key?']) {
    await ui.ask(text);
    assert.equal(ui.cloud.hidden, true, text);
    ui.send.click();
  }
  await ui.ask(safeQuestion);
  assert.equal(ui.cloud.hidden, false);
  assert.match(ui.cloud.textContent, /OpenAI.*API credit/i);
  assert.equal(calls.length, 0);
  ui.send.click();
  ui.send.click();
  await until(() => !ui.send.disabled);
  assert.deepEqual(calls.map(([path, config]) => [path, config.method]),
    [['/api/agents/questions', 'POST'], ['/api/agents/questions/' + jobId, 'GET']]);
  const body = JSON.parse(calls[0][1].body);
  assert.deepEqual(Object.keys(body).sort(), ['question', 'requestId']);
  assert.equal(body.question, safeQuestion);
  assert.match(body.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(calls[1][1].body, undefined);
  assert.match(ui.output.textContent, /Unverified answer.*\n<img src=x>/);
  assert.equal(ui.output.querySelector('img'), null);
  assert.ok(ui.handoff.hidden && ui.cloud.hidden);
  assert.ok(!JSON.stringify([...scope]).includes('gearbox'));
});

test('lost acknowledgment and malformed job references cannot resubmit or direct a status request', async t => {
  for (const outcome of [null, {status: 'queued', jobId: '../other'}]) {
    const scope = new Map(), calls = [];
    const ui = browser(t, null, { questionScope: () => scope, request: async path => {
      calls.push(path);
      if (!outcome) throw new Error('private diagnostic');
      return outcome;
    }});
    for (let i = 0; i < 2; i++) {
      await ui.ask(safeQuestion);
      ui.send.click();
      await until(() => !ui.send.disabled);
      assert.match(ui.output.textContent, /unconfirmed/);
      assert.doesNotMatch(ui.output.textContent, /private diagnostic/);
      assert.equal(ui.cloud.hidden, true);
    }
    assert.deepEqual(calls, ['/api/agents/questions']);
  }
});

test('unknown or mismatched answer can only be checked again with the original job ID', async t => {
  const scope = new Map(), methods = [];
  const ui = browser(t, null, { questionScope: () => scope, request: async (_, config) => {
    methods.push(config.method);
    if (config.method === 'POST') return queued;
    return methods.length === 2 ? { ...finished, jobId: jobId + '1', answer: 'other answer' } : finished;
  }});
  await ui.ask(safeQuestion);
  ui.send.click();
  await until(() => !ui.send.disabled);
  assert.equal(ui.send.textContent, 'Check answer');
  assert.doesNotMatch(ui.output.textContent, /other answer/);
  ui.send.click();
  await until(() => !ui.send.disabled);
  assert.deepEqual(methods, ['POST', 'GET', 'GET']);
  assert.match(ui.output.textContent, /Gears/);
});

test('editing, signing out or switching sessions stops pending cloud results', async t => {
  for (const mode of ['edit', 'logout', 'switch']) {
    let finish, signal, scope = new Map();
    const ui = browser(t, null, { questionScope: () => scope, request: async (_, config) => {
      if (config.method === 'POST') return queued;
      signal = config.signal;
      return new Promise(resolve => { finish = resolve; });
    }});
    await ui.ask(safeQuestion);
    ui.send.click();
    await until(() => !!finish);
    if (mode === 'edit') await ui.ask('2+2');
    else if (mode === 'logout') ui.controller.reset();
    else scope = new Map();
    finish(finished);
    await tick();
    assert.ok(signal.aborted);
    assert.doesNotMatch(ui.output.textContent, /Gears/);
    assert.ok(ui.cloud.hidden);
    if (mode === 'edit') assert.match(ui.output.textContent, /4$/);
  }
});

test('polling stops after twelve reads and only a further click can read again', async t => {
  let posts = 0, reads = 0;
  const scope = new Map();
  const ui = browser(t, null, { questionScope: () => scope, request: async (_, config) => {
    if (config.method === 'POST') { posts++; return {jobId, status:'unavailable'}; }
    reads++;
    return reads < 13 ? { jobId, status:'running' } : finished;
  }});
  const delay = ui.window.setTimeout.bind(ui.window);
  ui.window.setTimeout = (fn, ms) => delay(fn, ms === 2000 ? 0 : ms);
  await ui.ask(safeQuestion);
  ui.send.click();
  await until(() => !ui.send.disabled);
  assert.equal(reads, 12);
  assert.equal(ui.send.textContent, 'Check answer');
  ui.send.click();
  await until(() => !ui.send.disabled);
  assert.equal(posts, 1);
  assert.equal(reads, 13);
  assert.match(ui.output.textContent, /Gears/);
});

function localPanel(t, model) {
  const dom = new JSDOM(html, { url: 'https://local.test/', runScripts: 'outside-only' });
  const { window } = dom;
  const panel = window.document.querySelector('#owner-brain');
  assert.equal(panel.hidden, true);
  panel.hidden = false;
  panel.open = true;
  const input = panel.querySelector('textarea'), output = panel.querySelector('output');
  window.isSecureContext = true;
  window.RunvaraCalculate = questions.localAnswer;
  window.RunvaraAllowQuestion = questions.allowedGeneralQuestion;
  window.LanguageModel = model;
  let enabled = true, transfers = 0;
  const unexpected = () => { transfers++; throw new Error('Unexpected transfer'); };
  window.fetch = window.open = window.navigator.share = window.navigator.canShare = window.navigator.sendBeacon = unexpected;
  window.navigator.clipboard = {writeText:unexpected};
  window.eval(script);
  // Even a mistakenly passed third argument cannot install cloud access.
  const controller = window.RunvaraQuestions.mountLocal(panel, () => enabled, {request:unexpected, questionScope:unexpected});
  t.after(() => {
    window.close();
    assert.equal(transfers, 0);
    assert.equal(panel.querySelectorAll('textarea, button, output').length, 3);
    assert.equal(panel.querySelector('a,[data-share],[data-cloud],[data-handoff]'), null);
  });
  return {
    panel, input, output, controller, window, disable: () => { enabled = false; },
    async ask(text) {
      input.value = text;
      input.dispatchEvent(new window.Event('input'));
      panel.querySelector('[data-ask]').click();
      await tick();
      return output.textContent;
    }
  };
}

test('restricted overview keeps calculations local and rejects actions, workspace details and live data before probing a model', async t => {
  let probes = 0;
  const ui = localPanel(t, {availability() { probes++; }, create() { probes++; }});
  assert.match(await ui.ask('30% of £40'), /£12$/);
  assert.match(await ui.ask('950 g in kg'), /0.95 kg$/);
  assert.match(await ui.ask('2+2 and buy stock'), /No action was taken/);
  assert.match(await ui.ask('How many orders do we have?'), /workspace records/);
  assert.match(await ui.ask('What is alice@example.test?'), /private details/);
  assert.match(await ui.ask('What is the latest news?'), /live information/);
  assert.match(await ui.ask('How can I update a customer address?'), /take actions/);
  assert.match(await ui.ask('What is an access\u200b_token?'), /private details/);
  ui.window.RunvaraAllowQuestion = undefined;
  assert.match(await ui.ask(safeQuestion), /general question/);
  assert.equal(probes, 0);
  ui.disable();
  assert.equal(await ui.ask('2+2'), '');
});

test('restricted overview never starts a download or offers a remote fallback', async t => {
  let starts = 0;
  const ui = localPanel(t, { availability: async () => 'downloadable', create() { starts++; } });
  assert.match(await ui.ask(safeQuestion), /On-device AI is unavailable.*calculate/);
  assert.equal(starts, 0);
  ui.window.LanguageModel = undefined;
  assert.match(await ui.ask(safeQuestion), /On-device AI is unavailable/);
  assert.doesNotMatch(ui.output.textContent, /prompt|ChatGPT|share|copy|OpenAI/i);
  assert.match(await ui.ask('2+2'), /4$/);
});

test('restricted overview passes only the typed question to an available device model and clears on close', async t => {
  const prompts = [];
  let closed = 0;
  const ui = localPanel(t, { availability: async () => 'available', async create() {
    return { prompt: async text => { prompts.push(text); return '<img src=x> Example'; }, destroy() { closed++; } };
  }});
  assert.match(await ui.ask(safeQuestion), /Device AI · Unverified answer\n<img/);
  assert.equal(ui.output.querySelector('img'), null);
  assert.equal(closed, 1);
  assert.deepEqual(prompts, [safeQuestion]);
  ui.panel.open = false;
  ui.panel.dispatchEvent(new ui.window.Event('toggle'));
  assert.equal(ui.input.value, '');
  assert.equal(ui.output.textContent, '');
});

test('restricted overview aborts late answers on reset and rechecks eligibility before displaying replies', async t => {
  let resolve, signal;
  const ui = localPanel(t, { availability: async () => 'available', async create(config) {
    signal = config.signal;
    return {prompt: () => new Promise(done => { resolve = done; }), destroy() {}};
  }});
  await ui.ask(safeQuestion);
  ui.controller.reset();
  assert.ok(signal.aborted);
  resolve('former owner reply');
  await tick();
  assert.equal(ui.output.textContent, '');
  assert.equal(ui.input.value, '');
  ui.panel.open = true;
  await ui.ask(safeQuestion);
  ui.disable();
  resolve('expired reply');
  await tick();
  assert.equal(ui.output.textContent, '');
  assert.equal(ui.input.value, '');
  assert.equal(ui.panel.open, false);
});
