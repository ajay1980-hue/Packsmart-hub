# Private storefront support staging

Run the launcher as a separate file from a clean checkout of candidate
`569f171ae62d919e3064fdb2180b8aceaab79a3b`. Use Node 22 and the candidate’s
existing Playwright/Chromium installation. The operator files live on the
separate launcher branch, outside the candidate under test.

For the unattended check, run `node /path/to/launcher-files/check.mjs` from the
candidate root. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to the installed
Chromium executable when needed. Use a private staging job with synthetic
data, no production credentials and loopback networking. The check creates
a temporary random password, opens the widget in Chromium, and closes the
browser and listener after the result. The browser uses ordinary HTTP requests
with no Playwright request interception.

For a private operator session, have the staging-only launcher inject a random
32-character or longer base64url password in `RUNVARA_STAGING_PASSWORD`.
Run `node /path/to/launcher-files/launcher.mjs` from the candidate root.
Connect using the printed loopback address and username `staging` within that
private environment. The listener closes after 30 minutes. Do not configure a
public reverse proxy or publish the listener. No Render web service is required
for this private job.

The candidate checkout is pinned and stays unchanged. Only the copy of
`site.js` served to the staging browser substitutes the support URL. It uses the
same origin as the staged page. The gateway validates that origin and passes
only the support POST to the candidate’s own handler in-process, with the
storefront Origin used by the application contract. This exercises the widget
and its support handler together with synthetic Shopify-shaped data. It does
not qualify production CORS, live Shopify, Veeqo, carrier or Meta availability.

On 9 December 2026 the local Chromium run passed with two HTTP 200 support
responses for synthetic order `#SYN-101`, no external page requests, and the
expected unconfirmed-carrier reply. Hosted acceptance remains outstanding.
