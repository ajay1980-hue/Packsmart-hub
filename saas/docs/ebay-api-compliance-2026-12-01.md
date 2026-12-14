# eBay source compatibility audit — 1 December 2026

## Source finding

Audited public repository base: `eb624b65d476b2198525f1db41f3366a192751a2`.
The direct adapter in `saas/server/lib/integrations.mjs` already uses OAuth and
modern REST APIs. No deprecated eBay transport, method or notification event was
found in this source. No application migration or runtime change is proposed.

| Method / endpoint | Source use |
| --- | --- |
| GET `https://auth.ebay.com/oauth2/authorize` | User consent URL |
| POST `https://api.ebay.com/identity/v1/oauth2/token` | Authorization-code exchange and refresh-token grant |
| GET `https://apiz.ebay.com/commerce/identity/v1/user/` | Seller identity |
| GET `https://api.ebay.com/sell/fulfillment/v1/order` | Orders and order status |
| GET `https://api.ebay.com/sell/inventory/v1/inventory_item` | Inventory-managed items |
| GET `https://api.ebay.com/sell/inventory/v1/offer` | SKU offers, listing IDs, price and quantity |
| GET `https://api.ebay.com/sell/marketing/v1/ad_campaign` | Campaign reads |
| GET `https://api.ebay.com/sell/marketing/v1/ad_campaign/{id}/ad` | Advertising reads |

Requested OAuth scope suffixes are `commerce.identity.readonly`,
`sell.fulfillment.readonly`, `sell.inventory.readonly`, and
`sell.marketing.readonly`, using eBay's standard scope prefix. There are no
direct resource mutations. Code exchange, callback state and tenant controls
remain unchanged in `server.mjs`, `security.mjs` and `connector-oauth.mjs`.

Consumed fields and compatibility aliases are defined in `mapEbayOrder` and
`mapEbayOAuthListing`. Identifiers containing `legacy` do not establish a legacy
transport. Inventory-only catalogue coverage and bounded order/inventory/
marketing pagination remain unchanged. Offers currently read one page per SKU;
the diagnostic does not claim complete catalogue coverage.

## External boundary

`ebay-manager/README.md` states that the separately hosted Manager API/OAuth
implementation is not in this repository. The Manager's application routes and
browser multipart contract do not reveal its upstream eBay APIs. Its source and
any subscriptions configured outside this repository require a separate audit
before end-to-end migration compliance can be certified.

No eBay Platform Notification receiver/subscription is implemented in this
checkout. Future functionality must use supported modern APIs and retain
existing execution and approval boundaries. Follow the official guide's listing
ownership rules when selecting Inventory versus GraphQL Listing APIs; do not
automatically convert existing listings.

## Manual Sandbox diagnostic

Run with Node 22:

```sh
node saas/server/tests/ebay-sandbox-check.mjs
```

Supply an existing Sandbox application/seller grant through a secure environment:

- `RUNVARA_EBAY_SANDBOX_CLIENT_ID`
- `RUNVARA_EBAY_SANDBOX_CLIENT_SECRET`
- `RUNVARA_EBAY_SANDBOX_REFRESH_TOKEN`
- `RUNVARA_EBAY_SANDBOX_SELLER`

The diagnostic exercises existing adapter methods via the injected fetch
interface. An exact method/route allowlist remaps requests to Sandbox only,
rejects writes and legacy routes, rejects redirects and limits execution to 32
network requests. It checks seller identity, orders, inventory, offers for at
most three existing SKUs, marketing and a second token refresh/identity check.
It does not fall back to production credentials or create persisted state.
Results contain only counts and stable status codes.

This is a read-only smoke check. Empty collections do not establish populated
field parity or live pagination; initial consent/code exchange requires a
separate Sandbox exercise. Missing credentials fail before any network call.
The automated tests are synthetic and do not establish live Sandbox acceptance.

Validation results and CI status are recorded in the draft PR. Deployment and
changes to permissions, subscriptions or external executors are separate steps.

## Official references

- [API deprecation status](https://developer.ebay.com/develop/get-started/api-deprecation-status)
- [Modern API migration guide](https://developer.ebay.com/develop/guides/sell/modern-apis-migration-guide)
- [Sell APIs](https://developer.ebay.com/develop/api/sell/)
- [Sandbox](https://developer.ebay.com/develop/tools/sandbox)
- [Sandbox health](https://developer.ebay.com/sandbox-api-health)
