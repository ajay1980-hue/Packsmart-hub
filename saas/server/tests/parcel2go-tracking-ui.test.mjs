import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { uiFixture, flush, script, path } from './parcel2go-tracking-ui-fixture.mjs';
const posts = f => f.calls.filter(call => call.method === 'POST');

test('tracking UI is disabled without consulting fetch or storage by default', async t => {
  const dom = new JSDOM('<main></main>', { url: 'https://synthetic.example.test/', runScripts: 'outside-only' });
  t.after(() => dom.window.close()); dom.window.eval(script);
  const ui = dom.window.RunvaraTrackingUI.create({ get fetch() { assert.fail('Disabled fetch read'); } });
  const root = dom.window.document.querySelector('main'); await ui.mount(root);
  assert.match(root.textContent, /disabled/); assert.equal(root.querySelector('button'), null);
});

test('load and reconcile only read saved state; prepare, approve and execute require separate confirmations', async t => {
  const f = await uiFixture(t); assert.deepEqual(f.calls.map(call => call.url), ['/api/auth/session', path]);
  f.click('Reconcile saved status'); await flush(() => !!f.root.querySelector('form')); assert.equal(posts(f).length, 0);
  assert.equal(f.root.querySelector('button').disabled, true);
  f.root.querySelector('[name="evidenceRef"]').value = 'a reference with spaces'; f.check('ownerReviewed');
  assert.equal(f.root.querySelector('button').disabled, true);
  await f.prepare(); assert.equal(posts(f).length, 1); assert.equal(posts(f)[0].body.action, 'prepare');
  assert.equal(f.root.querySelector('button').disabled, true);
  f.check('reviewed'); f.click('Approve exact tracking review'); await flush(() => !!f.root.querySelector('[name="readConfirmed"]'));
  assert.equal(posts(f).length, 2); assert.equal(f.root.querySelector('button').disabled, true);
  f.check('readConfirmed'); f.click('Read tracking once'); await flush(() => f.root.textContent.includes('Saved tracking result'));
  assert.deepEqual(posts(f).map(call => call.body.action), ['prepare', 'approve', 'execute']);
  assert.equal(f.root.querySelector('[name="readConfirmed"]'), null);
  for (const call of posts(f)) assert.equal(call.headers['X-CSRF-Token'], f.session.csrf);
  assert.equal(posts(f).some(call => 'orderLineId' in call.body || 'workspaceId' in call.body), false);
});

for (const field of ['workspace', 'role', 'csrf', 'maintenance']) test(`changed owner ${field} clears evidence before sending an action`, async t => {
  const f = await uiFixture(t); await f.approve();
  if (field === 'workspace') f.session.workspace.id = 'foreign';
  if (field === 'role') f.session.user.role = 'admin';
  if (field === 'csrf') f.session.csrf = 'different-signed-session-csrf';
  if (field === 'maintenance') f.session.maintenance = false;
  f.check('readConfirmed'); f.click('Read tracking once'); await flush(() => f.root.textContent.includes('unconfirmed'));
  assert.equal(posts(f).length, 2); assert.equal(f.root.querySelector('input'), null);
  assert.doesNotMatch(f.root.textContent, /synthetic-order-1|synthetic-booking/);
});

test('focus checks owner identity and clears a changed session without provider execution', async t => {
  const f = await uiFixture(t); await f.prepare(); f.session.csrf = 'different-session-after-login';
  f.w.dispatchEvent(new f.w.Event('focus')); await flush(() => f.root.textContent.includes('session changed'));
  assert.equal(posts(f).length, 1); assert.doesNotMatch(f.root.textContent, /synthetic-booking/);
});

test('unsafe DTO, extra spending and interpreted HTML never enable execution', async t => {
  const f = await uiFixture(t); f.view.maxAiRequests = 1; f.click('Reconcile saved status');
  await flush(() => f.root.textContent.includes('unavailable')); assert.equal(f.root.querySelector('button'), null);
  assert.equal(posts(f).length, 0);
  const x = await uiFixture(t); x.view.target.externalId = '<img src=x onerror="alert(1)">';
  x.click('Reconcile saved status'); await flush(() => x.root.textContent.includes('<img src=x'));
  assert.equal(x.root.querySelector('img'), null); assert.equal(posts(x).length, 0);
});

test('expired finite review clears details and pending controls', async t => {
  const f = await uiFixture(t); f.view.remainingMs = 20; f.click('Reconcile saved status');
  await flush(() => f.root.textContent.includes('Review expired'));
  assert.equal(f.root.querySelector('button'), null); assert.doesNotMatch(f.root.textContent, /synthetic-order-1/);
  assert.equal(posts(f).length, 0);
});

test('lost execute response stays consumed in the browser after reload', async t => {
  const f = await uiFixture(t); await f.approve();
  f.intercept = async (url, opts) => { if (opts.body && JSON.parse(opts.body).action === 'execute') throw Error('Synthetic lost response'); };
  f.check('readConfirmed'); f.click('Read tracking once'); await flush(() => f.root.textContent.includes('unconfirmed'));
  f.intercept = null; await f.ui.mount(f.root);
  assert.match(f.root.textContent, /attempt is recorded or unconfirmed/); assert.equal(f.root.querySelector('[name="readConfirmed"]'), null);
  assert.equal(posts(f).filter(call => call.body.action === 'execute').length, 1);
});

test('Stop remains available during execute and late execute response cannot replace revoked status', async t => {
  const f = await uiFixture(t); await f.approve(); let complete;
  f.intercept = async (url, opts) => {
    if (opts.body && JSON.parse(opts.body).action === 'execute') return new Promise(resolve => { complete = resolve; });
  };
  f.check('readConfirmed'); f.click('Read tracking once'); await flush(() => Boolean(complete));
  const stop = [...f.root.querySelectorAll('button')].find(node => node.textContent === 'Stop this permission');
  assert.equal(stop.disabled, false); stop.click(); await flush(() => f.root.textContent.includes('status: revoked'));
  complete(Response.json({ ...f.view, status: 'completed' }));
  await new Promise(resolve => setTimeout(resolve, 20)); assert.match(f.root.textContent, /status: revoked/);
  assert.deepEqual(posts(f).map(call => call.body.action), ['prepare', 'approve', 'execute', 'revoke']);
});

test('pagehide clears all saved details and controls', async t => {
  const f = await uiFixture(t); await f.prepare(); f.w.dispatchEvent(new f.w.Event('pagehide'));
  assert.equal(f.root.textContent, ''); assert.equal(f.root.querySelector('button'), null);
});

test('unconfirmed durable revocation distinguishes a confirmed local stop', async t => {
  const f = await uiFixture(t); await f.approve();
  f.intercept = async (url, opts) => opts.body && JSON.parse(opts.body).action === 'revoke'
    ? Response.json({ localStopped: true, durableStopped: false, error: '<untrusted>' }, { status: 409 }) : null;
  f.click('Stop this permission'); await flush(() => f.root.textContent.includes('Local stop confirmed'));
  assert.match(f.root.textContent, /Durable closure is unconfirmed/); assert.doesNotMatch(f.root.textContent, /<untrusted>/);
  assert.equal(f.root.querySelector('button'), null); assert.equal(posts(f).some(call => call.body.action === 'execute'), false);
});
