// Manual diagnostic only; never imported by the server or run by npm test.
import { pathToFileURL } from 'node:url';
import { IntegrationService, EBAY_READONLY_SCOPES } from '../lib/integrations.mjs';

function blocked(code) { return Object.assign(new Error(code), { code }); }

// Exercise the existing adapter through its injected transport. No production
// environment switch, connection, grant, store or credential fallback is added.
export function sandboxTransport(fetchImpl = fetch) {
  let requests = 0;
  return async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method;
    const plain = url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash;
    const token = url.origin === 'https://api.ebay.com' && url.pathname === '/identity/v1/oauth2/token' && !url.search;
    const identity = url.origin === 'https://apiz.ebay.com' && url.pathname === '/commerce/identity/v1/user/' && !url.search;
    const read = url.origin === 'https://api.ebay.com' && (
      ['/sell/fulfillment/v1/order', '/sell/inventory/v1/inventory_item', '/sell/inventory/v1/offer', '/sell/marketing/v1/ad_campaign'].includes(url.pathname)
      || /^\/sell\/marketing\/v1\/ad_campaign\/[A-Za-z0-9_-]+\/ad$/.test(url.pathname));
    if (!plain || !(token && method === 'POST' || (identity || read) && method === 'GET')) throw blocked('SANDBOX_ROUTE_REJECTED');
    if (token) {
      const form = new URLSearchParams(options.body);
      if (form.get('grant_type') !== 'refresh_token'
        || form.get('scope') !== EBAY_READONLY_SCOPES.join(' ')
        || [...form.keys()].sort().join(',') !== 'grant_type,refresh_token,scope') throw blocked('SANDBOX_GRANT_REJECTED');
    }
    if (++requests > 32) throw blocked('SANDBOX_REQUEST_LIMIT');
    url.hostname = identity ? 'apiz.sandbox.ebay.com' : 'api.sandbox.ebay.com';
    return fetchImpl(url.toString(), { ...options, redirect: 'error', signal: AbortSignal.timeout(20000) });
  };
}

export async function checkEbaySandbox(env = process.env, fetchImpl = fetch) {
  // Deliberately accept only the separately named Sandbox secrets, never EBAY_*
  // production values. No request occurs unless all four inputs are available.
  const clientId = env.RUNVARA_EBAY_SANDBOX_CLIENT_ID;
  const clientSecret = env.RUNVARA_EBAY_SANDBOX_CLIENT_SECRET;
  const refreshToken = env.RUNVARA_EBAY_SANDBOX_REFRESH_TOKEN;
  const expectedAccount = env.RUNVARA_EBAY_SANDBOX_SELLER;
  if (![clientId, clientSecret, refreshToken, expectedAccount].every(value => typeof value === 'string' && value.length && value.length <= 8192 && !/[\r\n]/.test(value))) {
    throw blocked('SANDBOX_CREDENTIALS_REQUIRED');
  }
  const service = new IntegrationService({ EBAY_CLIENT_ID: clientId, EBAY_CLIENT_SECRET: clientSecret }, { fetchImpl: sandboxTransport(fetchImpl) });
  const config = { cacheKey: 'manual-sandbox-only', refreshToken };
  const token = await service.ebayAccessToken(config);
  const identity = await service.ebayIdentity(token);
  if (typeof identity.username !== 'string' || identity.username.toLowerCase() !== expectedAccount.toLowerCase()) throw blocked('SANDBOX_SELLER_MISMATCH');
  // Sequential reads keep the request bound clear and stop on first failure.
  const orders = await service.fetchEbayOrders(token);
  const inventory = await service.fetchEbayInventoryItems(token);
  // Limit offer discovery to three existing Sandbox SKUs; report that coverage.
  const offers = await service.fetchEbayOffers(token, inventory.slice(0, 3), 'EBAY_GB');
  const marketing = await service.fetchEbayMarketing(token, 'EBAY_GB');
  if (marketing.adFailures.length) throw blocked('SANDBOX_MARKETING_INCOMPLETE');
  // Force a second refresh without waiting or changing any persisted grant.
  service.ebayTokenCache.clear();
  const refreshedIdentity = await service.ebayIdentity(await service.ebayAccessToken(config));
  if (typeof refreshedIdentity.username !== 'string' || refreshedIdentity.username.toLowerCase() !== expectedAccount.toLowerCase()) throw blocked('SANDBOX_SELLER_MISMATCH');
  return { environment: 'sandbox', result: 'passed', refreshes: 2,
    orders: orders.length, inventoryItems: inventory.length,
    sampledOfferSkus: Math.min(inventory.length, 3), offers: offers.length,
    campaigns: marketing.campaigns.length, ads: marketing.ads.length,
    coverage: 'read-only smoke; empty collections do not prove populated mappings or pagination' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await checkEbaySandbox())); }
  catch (error) {
    // Never print upstream messages, request URLs, headers, response bodies or
    // stack traces; provider/network errors can contain credentials or data.
    const code = /^(SANDBOX_|EBAY_|UPSTREAM_|CONNECTION_)[A-Z0-9_]{1,80}$/.test(error?.code || '') ? error.code : 'SANDBOX_CHECK_FAILED';
    console.error(JSON.stringify({ environment: 'sandbox', result: 'blocked', code }));
    process.exitCode = 1;
  }
}
