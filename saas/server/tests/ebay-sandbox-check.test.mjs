import assert from 'node:assert/strict';
import test from 'node:test';
import { checkEbaySandbox, sandboxTransport } from './ebay-sandbox-check.mjs';
import { EBAY_READONLY_SCOPES } from '../lib/integrations.mjs';

test('Sandbox check never falls back to production credentials or makes an unauthorised request', async () => {
  let calls = 0;
  await assert.rejects(checkEbaySandbox({ EBAY_CLIENT_ID: 'production-id', EBAY_CLIENT_SECRET: 'production-secret', EBAY_REFRESH_TOKEN: 'production-refresh' }, async () => { calls++; }), { code: 'SANDBOX_CREDENTIALS_REQUIRED' });
  assert.equal(calls, 0);
});

test('Sandbox transport rejects writes, legacy APIs, foreign hosts and token redirect overrides', async () => {
  const calls = [], transport = sandboxTransport(async (...args) => { calls.push(args); return Response.json({}); });
  for (const [url, method] of [
    ['https://api.ebay.com/ws/api.dll', 'POST'],
    ['https://api.ebay.com/sell/inventory/v1/offer/123/publish', 'POST'],
    ['https://api.ebay.com/sell/inventory/v1/inventory_item', 'PUT'],
    ['https://api.ebay.com/sell/inventory/v1/inventory_item', 'DELETE'],
    ['https://api.ebay.com.evil.test/sell/fulfillment/v1/order', 'GET'],
    ['https://user:secret@api.ebay.com/sell/fulfillment/v1/order', 'GET'],
    ['https://api.ebay.com:444/sell/fulfillment/v1/order', 'GET'],
    ['http://api.ebay.com/sell/fulfillment/v1/order', 'GET']
  ]) await assert.rejects(transport(url, { method }), { code: 'SANDBOX_ROUTE_REJECTED' });
  await assert.rejects(transport('https://api.ebay.com/identity/v1/oauth2/token', { method: 'POST', body: 'grant_type=client_credentials' }), { code: 'SANDBOX_GRANT_REJECTED' });
  assert.equal(calls.length, 0);
  await transport('https://api.ebay.com/sell/fulfillment/v1/order?limit=200&offset=0', { method: 'GET', redirect: 'follow' });
  assert.equal(calls[0][0], 'https://api.sandbox.ebay.com/sell/fulfillment/v1/order?limit=200&offset=0');
  assert.equal(calls[0][1].redirect, 'error');
});

test('Sandbox smoke exercises existing refresh and paginated adapter reads without production traffic', async () => {
  const requests = [], offsets = { orders: [], inventory: [] };
  const result = await checkEbaySandbox({
    RUNVARA_EBAY_SANDBOX_CLIENT_ID: 'synthetic-sandbox-id',
    RUNVARA_EBAY_SANDBOX_CLIENT_SECRET: 'synthetic-sandbox-secret',
    RUNVARA_EBAY_SANDBOX_REFRESH_TOKEN: 'synthetic-refresh',
    RUNVARA_EBAY_SANDBOX_SELLER: 'synthetic-seller'
  }, async (input, options) => {
    const url = new URL(input); requests.push({ url, method: options.method });
    assert.ok(['api.sandbox.ebay.com', 'apiz.sandbox.ebay.com'].includes(url.hostname));
    assert.equal(options.redirect, 'error');
    if (url.pathname === '/identity/v1/oauth2/token') {
      assert.equal(options.method, 'POST');
      assert.equal(new URLSearchParams(options.body).get('scope'), EBAY_READONLY_SCOPES.join(' '));
      return Response.json({ access_token: 'synthetic-access', expires_in: 7200 });
    }
    assert.equal(options.method, 'GET');
    if (url.pathname.includes('/commerce/identity/')) return Response.json({ username: 'synthetic-seller' });
    const offset = Number(url.searchParams.get('offset'));
    if (url.pathname.endsWith('/order')) {
      offsets.orders.push(offset);
      return Response.json({ total: 201, orders: Array.from({ length: offset ? 1 : 200 }, (_, i) => ({ orderId: `order-${offset + i}` })) });
    }
    if (url.pathname.endsWith('/inventory_item')) {
      offsets.inventory.push(offset);
      return Response.json({ total: 201, inventoryItems: Array.from({ length: offset ? 1 : 200 }, (_, i) => ({ sku: `sku-${offset * 200 + i}` })) });
    }
    if (url.pathname.endsWith('/offer')) return Response.json({ offers: [{ offerId: 'synthetic-offer' }] });
    if (url.pathname.endsWith('/ad_campaign')) return Response.json({ campaigns: [] });
    throw new Error('Unexpected fixture request');
  });
  assert.deepEqual(offsets, { orders: [0, 200], inventory: [0, 1] });
  assert.equal(result.refreshes, 2);
  assert.equal(requests.filter(request => request.method === 'POST').length, 2);
  assert.equal(result.orders, 201);
  assert.equal(result.inventoryItems, 201);
  assert.equal(result.sampledOfferSkus, 3);
  assert.equal(JSON.stringify(result).includes('synthetic-'), false);
});

test('Sandbox transport bounds requests without issuing a 33rd request', async () => {
  let calls = 0;
  const transport = sandboxTransport(async () => { calls++; return Response.json({}); });
  for (let i = 0; i < 32; i++) await transport('https://apiz.ebay.com/commerce/identity/v1/user/', { method: 'GET' });
  await assert.rejects(transport('https://apiz.ebay.com/commerce/identity/v1/user/', { method: 'GET' }), { code: 'SANDBOX_REQUEST_LIMIT' });
  assert.equal(calls, 32);
});
