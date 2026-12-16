// Run the checked-in Shopify widget in Chromium against Runvara's loopback support API.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createPacksmartServer} from '../server.mjs';
import {PUBLIC_SUPPORT_WORKSPACE, supportOrderProjection} from '../lib/customer-support.mjs';

const storefront = 'https://packsmartsolutions.com';
const endpoint = 'https://packsmart-ops.onrender.com/api/public/support';
const email = 'synthetic-buyer@example.test';
const emailHash = createHash('sha256').update(email).digest('hex');
const contact = 'mailto:sales@packsmartsolutions.com';
const snippet = await readFile(new URL('../../../shopify/snippets/home-packsmart-assistant.liquid', import.meta.url), 'utf8');
const visibilityControls = await readFile(new URL('../../../storefront/packsmart-ai-controls.js', import.meta.url), 'utf8');
const pageHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/assets/styles.css"><script defer src="/assets/site.js"></script></head><body>${snippet}</body></html>`;
const assets = new Map([[storefront + '/', {contentType:'text/html; charset=utf-8', body:pageHtml}]]);
for (const [name, contentType] of [['site.js','application/javascript'],['styles.css','text/css']]) {
  const body = await readFile(new URL('../../../shopify/assets/' + name, import.meta.url));
  assets.set(storefront + '/assets/' + name, {contentType, body});
}

async function rehearse(browser, viewport, withVisibilityControls) {
  const orders = [
    {provider:'shopify', name:'#SYN-101', customerEmailHash:emailHash, fulfillmentStatus:'FULFILLED',
      financialStatus:'PAID', labelPurchased:true, trackingNumber:'SYN-PRIVATE-TRACK', statusPageUrl:storefront + '/orders/synthetic-status'},
    {provider:'shopify', name:'#SYN-102', customerEmailHash:emailHash, fulfillmentStatus:'UNFULFILLED', displayFulfillmentStatus:'DELIVERED'}
  ];
  const original = structuredClone(orders);
  const reads = [], forbidden = [], posts = [], pageErrors = [];
  let unavailable = false;
  const deny = operation => {forbidden.push(operation); throw new Error('Unexpected ' + operation);};
  const server = createPacksmartServer({
    NODE_ENV:'test', RUNVARA_STARTUP_MODE:'quiet', RUNVARA_QUIET_PUBLIC_SUPPORT:'enabled/v1',
    SESSION_SECRET:'synthetic-storefront-session-key-for-local-testing'
  }, {
    schedulerEnabled:false, agentOpsEnabled:false, fetchImpl:async () => deny('provider request'),
    store:{
      provider:'supabase', ping:async () => true,
      getPublicSupportOrders:async workspaceId => {
        reads.push(workspaceId);
        assert.equal(workspaceId, PUBLIC_SUPPORT_WORKSPACE);
        if (unavailable) throw new Error('synthetic support reader unavailable');
        return supportOrderProjection(orders);
      },
      get:async () => deny('workspace hydration'), save:async () => deny('store write'),
      integrityCheck:async () => deny('store repair'), listWorkspaceIds:async () => deny('workspace scan'),
      claimAgentJobs:async () => deny('agent job')
    }
  });
  let context;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const loopback = 'http://127.0.0.1:' + server.address().port + '/api/public/support';
    context = await browser.newContext({viewport, serviceWorkers:'block'});
    // Both named origins are virtual. Only the fixed numeric loopback URL is ever fetched.
    await context.route('**/*', async route => {
      const req = route.request();
      if (req.method() === 'GET' && assets.has(req.url())) return route.fulfill(assets.get(req.url()));
      if (req.url() !== endpoint || !['POST','OPTIONS'].includes(req.method())) {
        forbidden.push('unexpected browser request ' + req.method() + ' ' + req.url());
        return route.abort();
      }
      try {
        const headers = await req.allHeaders();
        assert.equal(new URL(req.frame().url()).origin, storefront);
        assert.ok(!headers.origin || headers.origin === storefront);
        if (req.method() === 'POST') posts.push(req.postDataJSON());
        const response = await route.fetch({url:loopback, headers:{...headers, origin:storefront}, maxRedirects:0, maxRetries:0});
        assert.equal(response.headers()['access-control-allow-origin'], storefront);
        await route.fulfill({response});
      } catch (error) {
        forbidden.push('loopback relay: ' + error.message);
        await route.abort().catch(() => {});
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(storefront + '/');
    if (withVisibilityControls) await page.addScriptTag({content:visibilityControls});
    await page.locator('[data-ps-open]').click();
    const messages = page.locator('[data-ps-messages]');
    const question = page.locator('[data-ps-support-form] [name="message"]');
    const send = page.locator('[data-ps-support-form] [type="submit"]');
    const details = page.locator('[data-ps-order-fields]');
    const orderNumber = details.locator('[name="orderNumber"]'), checkoutEmail = details.locator('[name="email"]');
    assert.equal(await checkoutEmail.isVisible(), false, 'order credentials must be hidden before the assistant asks');

    async function ask(value) {
      await question.fill(value);
      await send.click();
    }
    async function lookup(number, address) {
      await ask('Where is my order?');
      await details.waitFor({state:'visible'});
      await orderNumber.fill(number);
      await checkoutEmail.fill(address);
      assert.equal(await question.inputValue(), '', 'the original question was already submitted');
      await details.getByRole('button', {name:/check order/i}).click();
    }
    function lastPostHasNoOrderDetails() {
      for (const field of ['orderNumber','email']) assert.equal(Object.hasOwn(posts.at(-1), field), false,
        'ordinary questions must omit the ' + field + ' field');
    }
    async function detailsCleared() {
      for (const field of [orderNumber, checkoutEmail]) {
        assert.equal(await field.isVisible(), false);
        assert.equal(await field.isDisabled(), true);
        assert.equal(await field.inputValue(), '');
      }
    }

    await lookup('#SYN-101', email);
    await messages.getByText(/carrier collection is unconfirmed/i).waitFor();
    assert.equal(posts.length, 2);
    assert.deepEqual(reads, [PUBLIC_SUPPORT_WORKSPACE]);
    assert.equal(posts[1].orderNumber, '#SYN-101');
    assert.equal(posts[1].email, email);
    assert.doesNotMatch(await messages.innerText(), /SYN-PRIVATE-TRACK|synthetic-buyer@|\*\*/i);
    const tracking = messages.locator('a[href="' + storefront + '/orders/synthetic-status"]');
    assert.equal(await tracking.count(), 1);
    await detailsCleared();

    for(const [message,reply] of [
      ['What about my replacement?',/verify tracking for that parcel/i],
      ['Has it shipped?',/which parcel do you mean\?/i],
      ['Where’s the rest of my order?',/which parcel do you mean\?/i]
    ]){
      const answers=messages.locator('.is-assistant');
      const nextAnswer=answers.nth(await answers.count());
      await ask(message);
      const answer = nextAnswer.filter({hasText:reply});
      await answer.locator('a[href="' + contact + '"]').waitFor({state:'visible'});
      assert.equal(await answer.getByRole('link').count(), 1);
      assert.equal(await tracking.count(), 1, 'only the original answer may contain its tracking link');
      await detailsCleared();
      lastPostHasNoOrderDetails();
      assert.equal(reads.length, 1, 'a follow-up must not read the original order again');
    }

    await ask('Delivery options');
    await messages.getByText(/options and timings are shown at checkout/i).waitFor();
    lastPostHasNoOrderDetails();
    assert.equal(reads.length, 1);

    await lookup('#SYN-102', email);
    await messages.getByText(/not yet confirmed/i).waitFor();
    assert.equal(await messages.getByText(/not yet confirmed/i).locator('a[href="' + contact + '"]').count(), 1);
    assert.doesNotMatch(await messages.innerText(), /flagged|opened a ticket|created a ticket/i);

    await lookup('#SYN-101', 'someone-else@example.test');
    const unmatched = messages.getByText(/couldn't safely match/i);
    await unmatched.waitFor();
    assert.equal(await unmatched.locator('a[href="' + contact + '"]').count(), 1);
    assert.equal(await messages.locator('a[href="' + storefront + '/orders/synthetic-status"]').count(), 1, 'unmatched order received a tracking link');
    assert.doesNotMatch(await messages.innerText(), /flagged|opened a ticket|created a ticket/i);

    // A shopper can abandon partially entered order details for a different question.
    await ask('Track my order');
    await details.waitFor({state:'visible'});
    await orderNumber.fill('#SYN-102');
    await checkoutEmail.fill(email);
    await ask('Stock availability');
    await messages.getByText(/current availability/i).waitFor();
    lastPostHasNoOrderDetails();
    await detailsCleared();
    assert.equal(reads.length, 3);

    if (withVisibilityControls) {
      await ask('Where is my order?');
      await details.waitFor({state:'visible'});
      await orderNumber.fill('#SYN-101');
      await checkoutEmail.fill(email);
      await page.getByRole('button', {name:'Hide Packsmart assistant'}).click();
      await page.getByRole('button', {name:'Show Packsmart assistant'}).click();
      const launcher = page.locator('[data-ps-open]');
      assert.equal(await launcher.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('[data-ps-panel]').isVisible(), false);
      await launcher.click();
      await detailsCleared();
      assert.equal(reads.length, 3, 'Hide and Show must not complete an abandoned lookup');
    }

    unavailable = true;
    await lookup('#SYN-101', email);
    const unavailableReply = messages.getByText(/temporarily unavailable/i);
    await unavailableReply.waitFor();
    const fallback = unavailableReply.locator('a[href="' + contact + '"]');
    await fallback.waitFor({state:'visible'});
    assert.ok(await fallback.innerText(), 'fallback contact must be a labelled link');
    assert.equal(posts.length, withVisibilityControls ? 15 : 14, 'one POST per submitted question or order check');
    assert.equal(reads.length, 4, 'one store read per order lookup');
    assert.deepEqual(orders, original);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(forbidden, []);
    return {viewport, withVisibilityControls, supportPosts:posts.length, syntheticOrderReads:reads.length, externalRequests:0,
      providerCalls:0, writes:0, pageErrors:0};
  } finally {
    await context?.close();
    await server.packsmart.drain();
    await new Promise(resolve => server.close(resolve));
  }
}

const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  headless:true, args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
try {
  const results = [await rehearse(browser, {width:390,height:844}, false),
    await rehearse(browser, {width:1280,height:800}, true)];
  console.log(JSON.stringify({status:'passed', browser:browser.version(), results},null,2));
} finally {
  await browser.close();
}
