// Fabricated UI protocol only. No credentials, transport or production store.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
export const script = await readFile(new URL('../../parcel2go-tracking-ui.js', import.meta.url), 'utf8');
export const path = '/api/owner/parcel2go-tracking-review';
export function protocol() {
  const now = Date.now(), expiresAt = new Date(now + 240000).toISOString();
  const session = { workspace: { id: 'packsmart-solutions' }, user: { id: 'synthetic-owner', role: 'owner', passwordChangeRequired: false },
    csrf: 'synthetic-csrf-only-32-characters', expiresAt, maintenance: true, ownerWorkspace: true };
  const view = { schema: 'runvara-parcel2go-tracking-review/v1', requestId: '11111111-1111-4111-8111-111111111111',
    status: 'input_required', approvalId: null, revision: null, operationHash: null, expiresAt, remainingMs: 240000,
    target: { internalOrderId: 'synthetic-order', provider: 'shopify', account: 'synthetic-shop.myshopify.com', externalId: 'synthetic-order-1',
      orderLineId: '12345678', parcelNumberMasked: '******1234', parcelCount: 1, targetHash: 'a'.repeat(64) },
    binding: null, reusableBinding: null, canPrepare: true, canApprove: false, canExecute: false, canRevoke: false, result: null,
    automaticWorkPaused: true, maxTokenRequests: 1, maxTrackingRequests: 1, maxAiRequests: 0, maxSpendMinor: 0 };
  function action(body) {
    assert.equal(body.requestId, view.requestId);
    if (body.action === 'prepare') {
      assert.equal(view.status, 'input_required'); assert.equal(body.declaration.targetHash, view.target.targetHash);
      Object.assign(view, { status: 'pending', approvalId: 'approval_22222222-2222-4222-8222-222222222222', revision: 1,
        operationHash: 'b'.repeat(64), canPrepare: false, canApprove: true, canRevoke: true,
        binding: { id: 'p2g_binding_33333333-3333-4333-8333-333333333333', version: 'c'.repeat(64),
          bookedAt: body.declaration.bookedAt, generationStartedAt: body.declaration.generationStartedAt,
          evidenceRef: body.declaration.evidenceRef, linkAssurance: 'owner_reviewed' } });
    } else {
      assert.equal(body.approvalId, view.approvalId); assert.equal(body.confirmation.operationHash, view.operationHash);
      assert.equal(body.confirmation.confirmed, true);
      if (body.action === 'approve') Object.assign(view, { status: 'approved', canApprove: false, canExecute: true });
      else if (body.action === 'execute') Object.assign(view, { status: 'completed', canExecute: false, canRevoke: false,
        result: { status: 'completed', reason: 'validated', fetchedAt: new Date().toISOString(), reportedStage: 'Delivered',
          interpretation: 'delivery_reported', finishedAt: new Date().toISOString() } });
      else if (body.action === 'revoke') Object.assign(view, { status: 'revoked', canApprove: false, canExecute: false, canRevoke: false });
      else assert.fail('Unexpected action');
    }
    return structuredClone(view);
  }
  return { session, view, action };
}
export async function flush(predicate) {
  for (let n = 0; n < 100; n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail('UI did not reach expected state');
}
export async function uiFixture(t, options = {}) {
  const p = protocol(), calls = [];
  const f = { ...p, calls, transform: null, intercept: null };
  const dom = new JSDOM('<main></main>', { url: 'https://synthetic.example.test/fixture', runScripts: 'outside-only' });
  const w = dom.window; t.after(() => dom.window.close()); w.structuredClone = structuredClone;
  w.eval(script); const root = w.document.querySelector('main');
  const fetcher = async (url, opts) => {
    calls.push({ url, ...opts, body: opts.body ? JSON.parse(opts.body) : undefined });
    assert.ok(['/api/auth/session', path].includes(url), 'Only local session and saved-review URLs');
    assert.equal(opts.credentials, 'same-origin'); assert.equal(opts.cache, 'no-store'); assert.equal(opts.redirect, 'error');
    if (f.intercept) { const intercepted = await f.intercept(url, opts); if (intercepted) return intercepted; }
    const body = opts.body ? JSON.parse(opts.body) : null;
    let value = url === '/api/auth/session' ? structuredClone(p.session) : body ? p.action(body) : structuredClone(p.view);
    if (f.transform) value = await f.transform(url, body, value);
    return Response.json(value);
  };
  const ui = w.RunvaraTrackingUI.create({ mode: 'protected-owner-tracking-ui/v1', fetch: fetcher, ...options });
  Object.assign(f, { ui, w, root, dom });
  f.click = text => { const button = [...root.querySelectorAll('button')].find(node => node.textContent === text); assert.ok(button, text); button.click(); };
  f.check = name => { const node = root.querySelector('[name="' + name + '"]'); assert.ok(node, name); node.checked = true; node.dispatchEvent(new w.Event('change', { bubbles: true })); };
  f.prepare = async () => {
    root.querySelector('[name="evidenceRef"]').value = 'synthetic-booking-confirmation'; f.check('ownerReviewed');
    f.click('Prepare tracking review'); await flush(() => !!root.querySelector('[name="reviewed"]'));
  };
  f.approve = async () => { await f.prepare(); f.check('reviewed'); f.click('Approve exact tracking review'); await flush(() => !!root.querySelector('[name="readConfirmed"]')); };
  await ui.mount(root); return f;
}
