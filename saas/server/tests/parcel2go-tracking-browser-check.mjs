// Real Chromium, entirely intercepted synthetic HTTPS protocol. No external URL
// is allowed through the route handler and no carrier/AI transport is imported.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { protocol, script, path } from './parcel2go-tracking-ui-fixture.mjs';
const html = await readFile(new URL('../../parcel2go-owner-tracking.html', import.meta.url), 'utf8');
const origin = 'https://synthetic-tracking-ui.example.test';
const output = resolve(process.env.RUNVARA_TRACKING_BROWSER_EVIDENCE ?? '.tracking-browser-evidence');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const captures = [], errors = []; let checks = 0, blockedExternal = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };
try {
  for (const width of [390, 1200]) {
    const p = protocol(), requests = [], context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) { blockedExternal++; return route.abort(); }
        requests.push({ method: req.method(), path: url.pathname });
        const headers = { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
        if (url.pathname === '/parcel2go-owner-tracking.html') return route.fulfill({ body: html, contentType: 'text/html', headers });
        if (url.pathname === '/parcel2go-tracking-ui.js') return route.fulfill({ body: script, contentType: 'text/javascript', headers });
        if (url.pathname === '/api/auth/session') return route.fulfill({ json: p.session, headers });
        if (url.pathname !== path) { blockedExternal++; return route.abort(); }
        if (req.method() === 'POST') {
          check(req.headers()['x-csrf-token'] === p.session.csrf, 'same session CSRF');
          check(req.headers().origin === origin, 'same-origin POST');
          return route.fulfill({ json: p.action(req.postDataJSON()), headers });
        }
        return route.fulfill({ json: p.view, headers });
      });
      await page.goto(origin + '/parcel2go-owner-tracking.html', { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'Prepare tracking review', exact: true }).waitFor();
      check(requests.every(row => row.method === 'GET'), 'page load only reads retained state');
      check(await page.getByRole('button', { name: 'Prepare tracking review', exact: true }).isDisabled(), 'review acknowledgement required');
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'mobile and desktop input layout');
      await page.locator('[name="evidenceRef"]').fill('synthetic-booking-confirmation');
      await page.locator('[name="ownerReviewed"]').check();
      await page.getByRole('button', { name: 'Prepare tracking review', exact: true }).focus(); await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Approve exact tracking review', exact: true }).waitFor();
      check(await page.getByRole('button', { name: 'Approve exact tracking review', exact: true }).isDisabled(), 'approval separate from preparation');
      check(requests.filter(row => row.method === 'POST').length === 1, 'preparation only');
      await page.locator('[name="reviewed"]').check(); await page.getByRole('button', { name: 'Approve exact tracking review', exact: true }).click();
      await page.getByRole('button', { name: 'Read tracking once', exact: true }).waitFor();
      check(await page.getByRole('button', { name: 'Read tracking once', exact: true }).isDisabled(), 'execution has separate confirmation');
      check(requests.filter(row => row.method === 'POST').length === 2, 'approval does not execute');
      check(await page.getByRole('button', { name: 'Stop this permission', exact: true }).isEnabled(), 'stop is available');
      const reviewPath = resolve(output, 'tracking-review-' + width + '.png'); await page.screenshot({ path: reviewPath, fullPage: true }); captures.push(reviewPath);
      await page.locator('[name="readConfirmed"]').check(); await page.getByRole('button', { name: 'Read tracking once', exact: true }).click();
      await page.getByRole('heading', { name: 'Saved tracking result', exact: true }).waitFor();
      check(requests.filter(row => row.method === 'POST').length === 3, 'one execution action');
      check(await page.getByRole('button', { name: 'Read tracking once', exact: true }).count() === 0, 'no replay control');
      await page.reload({ waitUntil: 'networkidle' }); await page.getByRole('heading', { name: 'Saved tracking result', exact: true }).waitFor();
      check(requests.filter(row => row.method === 'POST').length === 3, 'reload makes no mutation');
      p.session.user.role = 'admin';
      await page.getByRole('button', { name: 'Reconcile saved status', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'owner session changed' }).waitFor();
      check(!((await page.locator('main').textContent()).includes('synthetic-order-1')), 'changed role clears retained details');
      check(await page.locator('input,button').count() === 0, 'changed role clears controls');
    } finally { await context.close(); }
  }
  check(errors.length === 0, 'no browser errors'); check(blockedExternal === 0, 'no external URL attempted');
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ checks, passed: true, widths: [390, 1200],
    externalRequests: 0, carrierRequests: 0, modelRequests: 0, syntheticOnly: true, chromium: browser.version(), captures }, null, 2) + '\n');
  console.log(JSON.stringify({ checks, passed: true, externalRequests: 0, carrierRequests: 0, modelRequests: 0, syntheticOnly: true }));
} finally { await browser.close(); }
