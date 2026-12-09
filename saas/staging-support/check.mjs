// Exercise the staging launcher with a normal browser and real same-origin HTTP.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {startStaging, release} from './launcher.mjs';

const {chromium} = createRequire(resolve('saas/server/package.json'))('playwright');
const password = randomBytes(32).toString('hex');
const {url,close} = await startStaging(password);
let browser;
try {
  assert.equal((await fetch(url)).status, 401);
  const headers = {authorization:'Basic ' + Buffer.from('staging:' + password).toString('base64'),
    'content-type':'application/json'};
  assert.equal((await fetch(url + '/api/auth/session',{headers})).status,404);
  assert.equal((await fetch(url + '/api/public/support',{method:'POST',headers:{...headers,origin:'https://other.example.test'},body:'{}'})).status,403);
  browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args:['--disable-background-networking','--host-resolver-rules=EXCLUDE 127.0.0.1, MAP * ~NOTFOUND']});
  const context = await browser.newContext({serviceWorkers:'block',httpCredentials:{origin:url,username:'staging',password}});
  const outside = [], replies = [], errors = [];
  context.on('request', request => {if (new URL(request.url()).origin !== url) outside.push(request.url());});
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {if(response.request().method()==='POST') replies.push([response.url(),response.status()]);});
  page.setDefaultTimeout(5000);
  const navigation = await page.goto(url);
  assert.equal(navigation.status(),200);
  assert.match(navigation.headers()['content-security-policy'],/connect-src 'self'/);
  await page.locator('[data-ps-open]').click();
  await page.locator('[name="message"]').fill('Where is my order?');
  await page.locator('[data-ps-support-form] button[type=submit]').click();
  await page.locator('[name="orderNumber"]').fill('#SYN-101');
  await page.locator('[name="email"]').fill('buyer@example.test');
  await page.locator('[data-ps-order-fields] button[type=submit]').click();
  await page.getByText(/carrier collection is unconfirmed/i).waitFor();
  assert.deepEqual(replies,Array.from({length:2},()=>[url+'/api/public/support',200]));
  assert.deepEqual(outside,[]);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({release,passed:true,authenticatedBrowser:true,syntheticOrder:'#SYN-101',
    sameOriginSupportResponses:replies.map(([,status])=>status),externalPageRequests:outside.length}));
} finally {
  try { await browser?.close(); } finally { await close(); }
}
