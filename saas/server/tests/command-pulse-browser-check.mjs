// Real local product entry point, synthetic workspaces only. No external calls.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import { createPacksmartServer } from '../server.mjs';
import { seedWorkspaceState } from '../lib/store.mjs';
import { createSessionToken } from '../lib/security.mjs';
import { planStockFromSources } from '../lib/business-memory-stock-sources.mjs';
import { openDispatchMemory } from '../lib/dispatch-memory-rehearsal.mjs';
import { createRestrictionTypographySession } from './objective-browser-typography.mjs';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'runvara-command-pulse-'));
const secret = randomBytes(32).toString('hex');
const env = { NODE_ENV: 'test', SESSION_SECRET: secret, CREDENTIALS_KEY: secret,
  SAAS_STATE_FILE: path.join(directory, 'state.json'), SHOPIFY_PUBLIC_SYNC_ENABLED: 'false' };
const providerCalls = [];
const dispatchOptions={mode:'synthetic-dispatch/v1',filename:path.join(directory,'dispatch.sqlite')};
let dispatch=openDispatchMemory(dispatchOptions);
const testOptions = {schedulerEnabled:false, agentOpsEnabled:false,
  fetchImpl: async () => { providerCalls.push(true); throw new Error('External calls are disabled'); }};
assert.throws(()=>createPacksmartServer({...env,NODE_ENV:'production'},{...testOptions,dispatchMemoryRehearsal:dispatch}), /local test fixture/);
function stockFixture(workspaceId,now) {
  if(workspaceId!=='pulse-example') return [];
  const make=sku=>{
    const locationId='test-warehouse';
    const base={sku,workspaceId,locationId,observedAt:now-1000,receivedAt:now-1000};
    const rule={...base,recordId:'verified-rule',sourceRef:'source-rule',sourceKind:'confirmed_owner_rule',
      authorRole:'owner',quantity:100,unit:'each'};
    const allocation=sku==='VIRTUAL-SKU';
    const count={...base,recordId:'stock-observation',sourceRef:'source-count',sourceKind:'verified_count',
      quantity:allocation?3:60,unit:allocation?'pack':'each',
      coverage:'exact_item_and_location',inventoryBasis:allocation?'storefront_allocation':'physical_available'};
    const held={...base,recordId:'held-supplier',sourceRef:'source-hold',sourceKind:'confirmed_owner_supplier_decision',
      authorRole:'owner',assignee:'test-buyer',dueAt:now-600, status:'hold'};
    return planStockFromSources({workspaceId,sku,locationId,now,sourceRows:[rule,count,held]});
  };
  return ['VIRTUAL-SKU','LOW-PHYSICAL-SKU'].map(make);
}
const newServer = () => createPacksmartServer(env,{...testOptions,dispatchMemoryRehearsal:dispatch,stockMemoryRehearsal:stockFixture});
let server = newServer();
const ts=Date.now()-10_000;
const promise={workspace:'pulse-example',job:'dispatch-demo',orderRef:'REPLACEMENT-TEST',owner:'Test dispatcher',
  promiseRef:'internal-proof-reference',promisedAt:ts,dueAt:ts+3600000};
const first={workspace:promise.workspace,job:promise.job,orderRef:promise.orderRef,booking:'label-a',bookedAt:ts+1,now:ts+1};
const second={...first,booking:'label-b',bookedAt:ts+2,now:ts+2};
const scan={...second,source:'verified_carrier_tracking',stage:'drop_off_scanned',proofRef:'internal-carrier-evidence',
  observedAt:ts+3,now:ts+3};
assert.equal(dispatch.remember({...promise,owner:'Test-dispatcher'}),true);
assert.equal(dispatch.recordBooking(first),true);
assert.equal(dispatch.recordBooking(second),true);
assert.equal(dispatch.recordHandover({...scan,booking:'label-a'}),false);
const populated = seedWorkspaceState({}, { workspaceId: 'pulse-example', name: 'Example workspace · test data', email: 'pulse@example.test', passwordHash: 'fixture-only' });
const empty = seedWorkspaceState({}, { workspaceId: 'pulse-empty', name: 'Empty example workspace', email: 'empty@example.test', passwordHash: 'fixture-only' });
const rawOrder = (id, provider, daysAgo) => ({ id, externalId: id, provider, name: id,
  createdAt: new Date(Date.now() - daysAgo * 86400000).toISOString(), currency: provider === 'ebay' ? 'USD' : 'GBP',
  financialStatus: 'PAID', fulfillmentStatus: 'UNFULFILLED', total: '100', currentTotal: '100',
  lineItems: [{ id: 'line-' + id, sku: 'EXAMPLE', name: 'Example', quantity: '1', gross: '100', net: '100' }] });
populated.orders = [rawOrder('shop-1', 'shopify', 0.001), rawOrder('shop-2', 'shopify', 1),
  rawOrder('shop-3','shopify', 2), rawOrder('shop-4','shopify', 3), rawOrder('shop-5','shopify', 8),
  rawOrder('shop-6','shopify', 12), rawOrder('ebay-1', 'ebay', 10), rawOrder('ebay-2','ebay', 18)];
populated.products = [{ id: 'p1', title: 'Example retained product', status: 'active',
  variants: [{ id: 'v1', sku: 'EXAMPLE', price: 10, inventory: 1, available: true }] }];
populated.integrationStatus = { shopify: { status: 'connected' }, ebay: { status: 'degraded', lastError: 'Fixture connection needs review' } };
const output = process.env.RUNVARA_DASHBOARD_EVIDENCE_DIR;
if (output) await fs.mkdir(output, { recursive: true });
let browser, base;
const external = [], writes = [], pageErrors = [];
const chartValues = (page, id) => page.locator(id + ' .pulse-bar-value').allTextContents();
const launchConfig = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?
  { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {};
async function view(workspace, {width=1280, failure=false, incomplete=false, forgedWorkspace=false} = {}) {
  const context = await browser.newContext({ viewport: {width, height: 900}, reducedMotion: 'reduce' });
  if (workspace) {
    const [user] = workspace.users;
    const token = createSessionToken({ userId: user.id, workspaceId: workspace.workspace.id, email: user.email, role: 'owner', sessionVersion: 1 }, secret);
    await context.addCookies([{name: 'packsmart_session', value: token, url: base, httpOnly: true, sameSite: 'Strict'}]);
  }
  try {
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== base) { external.push(url.origin); return route.abort(); }
      if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
      if (forgedWorkspace && url.pathname === '/api/bootstrap')
        return route.continue({headers:{...request.headers(),'x-workspace-id':'pulse-example'}});
      if (failure && url.pathname === '/api/bootstrap') return route.fulfill({status: 503, json: {error: 'Synthetic snapshot did not load'}});
      if (incomplete && url.pathname === '/api/bootstrap') {
        const response = await route.fetch(), json = await response.json();
        json.dashboard.today.orders = null;
        json.dashboard.last30d.importedOrderEvidence.completeness.scanComplete = false;
        return route.fulfill({response, json});
      }
      return route.continue();
    });
    await page.goto(base, {waitUntil: 'networkidle'});
    return {page, context};
  } catch (error) {
    await context.close();
    throw error;
  }
}
try {
  await server.packsmart.store.save(populated.workspace.id, populated);
  await server.packsmart.store.save(empty.workspace.id, empty);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ headless: true, ...launchConfig });

  for (const width of [320, 390, 768, 1440]) {
    const {page, context} = await view(populated, {width});
    try {
      const pulse = page.getByRole('region', {name:'Business at a glance'});
      await pulse.waitFor({state:'visible'});
      const expectedToday = new Date().toISOString().slice(0, 10) === populated.orders[0].createdAt.slice(0, 10) ? '1' : '0';
      assert.deepEqual(await chartValues(page, '#pulse-order-chart'), [expectedToday, '4', '8']);
      assert.deepEqual(await chartValues(page, '#pulse-channel-chart'), ['6','2']);
      assert.equal(await pulse.locator('#pulse-connections').textContent(), '1');
      assert.equal(await pulse.locator('#pulse-stock').textContent(), '1');
      const dispatchCard=pulse.locator('#pulse-dispatch-memory');
      assert.match(await dispatchCard.textContent(),/REPLACEMENT-TEST/);
      assert.match(await dispatchCard.textContent(),/Hand the parcel to the carrier/);
      const payload=await page.evaluate(async()=>await (await fetch('/api/bootstrap')).json());
      assert.equal(payload.dashboard.dispatchMemory.items[0].status,'label_ready_handover_unverified');
      assert.deepEqual(Object.keys(payload.dashboard.dispatchMemory.items[0]).sort(),
        ['dueAt','nextAction','orderRef','owner','status','urgency']);
      const stocks=pulse.locator('#pulse-stock-memory');
      assert.match(await stocks.textContent(),/VIRTUAL-SKU.*current verified stock count.*LOW-PHYSICAL-SKU.*Review before ordering/s);
      assert.doesNotMatch(await stocks.textContent(),/Supplier follow-up is due/);
      assert.deepEqual(payload.dashboard.stockMemory.items.map(({sku,code})=>[sku,code]),
        [['VIRTUAL-SKU','check_available_stock'],['LOW-PHYSICAL-SKU','review_reorder']]);
      assert.deepEqual(Object.keys(payload.dashboard.stockMemory.items[0]).sort(),['code','reason','sku']);
      assert.match(await pulse.textContent(), /not a sales trend.*Source coverage is unverified/s);
      assert.equal(await pulse.locator('#pulse-order-chart .pulse-track-fill').last().getAttribute('width'), '120');
      assert.equal(await pulse.locator('#pulse-channel-chart .pulse-track-fill').last().getAttribute('width'), '40');
      assert.ok((await pulse.locator('.pulse-track').evaluateAll(nodes => nodes.every(node => node.getAttribute('aria-hidden')==='true'))));
      assert.equal(await pulse.evaluate(node => node.getAnimations({subtree: true}).length), 0);
      assert.ok(await pulse.evaluate(node => {
        const children = Array.from(node.querySelectorAll('.pulse-question,.pulse-card,.pulse-track'));
        return [node, ...children].every(element => {
          const box = element.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
        });
      }), 'signal board fits without horizontal overflow at ' + width);
      const typography = await pulse.evaluateHandle(createRestrictionTypographySession);
      await typography.evaluate(session => session.begin());
      try {
        await typography.evaluate(session => session.enlarge());
        assert.ok(await pulse.evaluate(node => {
          const elements = [node, ...node.querySelectorAll('.pulse-question,.pulse-card')];
          return elements.every(element => {
            const box = element.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
          });
        }), 'signal board fits at 200% text and ' + width + ' px');
      } finally { await typography.evaluate(session => session.restore()); }
      const approvals = pulse.getByRole('button', {name:/Approvals to decide/});
      await approvals.focus();
      assert.ok(await approvals.evaluate(button => button.matches(':focus-visible')));
      await page.keyboard.press('Tab');
      assert.ok(await pulse.getByRole('button', {name:/Connection issues/}).evaluate(button => button === document.activeElement));
      await page.keyboard.press('Tab');
      assert.ok(await pulse.getByRole('button', {name:/Catalogue stock risks/}).evaluate(button => button === document.activeElement));
      if (output && [390, 1440].includes(width)) {
        const fixtureLabel = await pulse.evaluateHandle(node => {
          document.activeElement.blur();
          const label = document.createElement('strong');
          label.className = 'tag neutral';
          label.textContent = 'SAMPLE DATA · LOCAL PREVIEW';
          node.prepend(label);
          return label;
        });
        await pulse.screenshot({path: path.join(output, 'Runvara Signal Board ' + (width === 390 ? 'mobile' : 'desktop') + '.png'), animations:'disabled'});
        await fixtureLabel.evaluate(label => label.remove());
      }
      await page.keyboard.press('Tab');
      await pulse.getByRole('button', {name:/Catalogue stock risks/}).focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.view.active').getAttribute('id'), 'view-profit');
      assert.equal(await page.locator('#product-status').inputValue(), 'low-stock');
    } finally { await context.close(); }
  }

  const noData = await view(empty,{forgedWorkspace:true});
  try {
    const pulse = noData.page.getByRole('region', {name:'Business at a glance'});
    await pulse.waitFor({state:'visible'});
    assert.match(await pulse.locator('#pulse-order-chart').textContent(), /does not mean there were no orders/);
    assert.equal(await pulse.locator('#pulse-order-chart .pulse-track-fill').count(), 0);
    assert.match(await pulse.locator('#pulse-channel-chart').textContent(), /No channel order counts are available yet/);
    assert.doesNotMatch(await pulse.locator('#pulse-dispatch-memory').textContent(),/REPLACEMENT-TEST/);
    assert.match(await pulse.locator('#pulse-dispatch-memory').textContent(),/No open dispatch promises/);
    assert.doesNotMatch(await pulse.locator('#pulse-stock-memory').textContent(),/VIRTUAL-SKU|LOW-PHYSICAL-SKU/);
  } finally { await noData.context.close(); }

  const incomplete = await view(populated, {incomplete:true});
  try {
    const pulse = incomplete.page.getByRole('region', {name:'Business at a glance'});
    await pulse.waitFor({state:'visible'});
    assert.deepEqual(await chartValues(incomplete.page, '#pulse-order-chart'), ['Unavailable', '4', '8']);
    const missingDay = pulse.locator('#pulse-order-chart li').first();
    assert.equal(await missingDay.locator('.pulse-track-fill').count(), 0);
    assert.equal(await missingDay.locator('.pulse-track-missing').count(), 1);
    assert.equal(await pulse.getByText('Some retained records could not be included.', {exact:false}).count(), 2);
  } finally { await incomplete.context.close(); }

  const failed = await view(populated, {failure:true});
  try {
    await failed.page.getByRole('button', {name:'Try again'}).waitFor({state:'visible'});
    assert.equal(await failed.page.getByRole('region', {name:'Business at a glance'}).isVisible(), false);
    assert.match(await failed.page.locator('#startup-error').textContent(), /Synthetic snapshot did not load/);
  } finally { await failed.context.close(); }

  const signedOut = await view(null);
  try {
    await signedOut.page.getByRole('button', {name:'Sign in securely'}).waitFor({state:'visible'});
    assert.equal(await signedOut.page.getByRole('region', {name:'Business at a glance'}).isVisible(), false);
    assert.deepEqual(await chartValues(signedOut.page, '#pulse-order-chart'), []);
  } finally { await signedOut.context.close(); }

  // Stop and recreate the actual server and reopen the durable fixture file.
  await new Promise(resolve => server.close(resolve));
  dispatch.close();
  dispatch=openDispatchMemory(dispatchOptions);
  server=newServer();
  server.listen(0,'127.0.0.1');await once(server,'listening');
  base='http://127.0.0.1:'+server.address().port;
  const restarted=await view(populated,{width:390});
  try {
    const card=restarted.page.locator('#pulse-dispatch-memory');
    await card.waitFor({state:'visible'});
    assert.match(await card.textContent(),/REPLACEMENT-TEST/);
    assert.equal(dispatch.recordHandover(scan),true);
    await restarted.page.reload({waitUntil:'networkidle'});
    await card.waitFor({state:'visible'});
    assert.match(await card.textContent(),/No open dispatch promises/);
    assert.doesNotMatch(await card.textContent(),/REPLACEMENT-TEST/);
  } finally {await restarted.context.close();}
  assert.deepEqual(providerCalls, []);
  assert.deepEqual(external, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(pageErrors, []);
  console.log('Command Centre Signal Board passed Chromium checks at 320, 390, 768 and 1440 px: retained counts, order windows, exact bars, keyboard, navigation, reduced motion, empty data, startup failure and signed-out protection. Dispatch also survives restart, stays workspace-scoped and clears only on the current carrier scan. Virtual allocation and physical stock produce separate next actions; held suppliers stay quiet. No provider calls or writes.');
} finally {
  if (browser) await browser.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  dispatch.close();
  await fs.rm(directory, {recursive:true, force:true});
}
