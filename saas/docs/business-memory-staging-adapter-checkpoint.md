# Business memory — protected-staging adapter checkpoint

7 December 2026, Europe/London (GMT). Follow-on to protected-staging qualification candidate `bc55c7b607266460e631d9c251cff64bfbf0d8dc`.

## Delivered

Runvara now has a provider-neutral, read-only preparation boundary for one reviewed reconciliation. The adapter accepts two explicitly injected reader capabilities: one for the workspace/service/account binding and one for the exact source readback. Their authority ID, source identity, verifier reference and callback must all be distinct and are fixed at trusted composition time, not selected by a request.

Both readers receive only a deeply frozen, bounded, non-secret request. Returned metadata must match the exact workspace, protected-staging service, release commit, provider account, provider object and source snapshot. Write-capable, stale, future, secret-shaped, copied, contradictory or extra-field metadata fails closed. Reader and clock errors are sanitized. The adapter has no built-in transport, environment lookup, credentials or provider default.

The read service rechecks the retained owner/session and exact reviewed proposal before and after the independent reads. It returns only opaque qualification and commit capabilities plus a safe non-production status. There is no HTTP route and no persistence in the read service.

Adapter-issued qualifications require their opaque commit permit. The permit is bound to the exact proposal/source scope and uses the adapter's trusted clock. Owner authority, current proposal/source basis, source freshness and permit expiry are checked again on every FileStore save attempt. FileStore now also rechecks the synchronous guard immediately before the first atomic rename and every retry, after temporary-file I/O. Expiry or mutation at that boundary commits nothing.

The Command Centre displays recorded protected-staging metadata as synthetic, read-only and not production authority. Missing, malformed and legacy-local qualification remains explicitly unverified. It exposes no provider-object, verifier, permit, credential or qualification-digest detail and adds no execution control.

## Verification

- 218 business-memory, staging-service, adversarial, UI and FileStore tests passed with zero failures or skips.
- The 85-test narrow staging/reconciliation/FileStore selection passed independently.
- The complete `saas/server/tests/*.test.mjs` regression completed successfully on the same working tree.
- Syntax and whitespace checks passed.
- Signed-in Command Centre acceptance passed across two synthetic workspaces and an actual child-process restart. The first workspace used the new adapter, service and commit permit; the second remained reviewed and unresolved. The UI stayed informational and tenant isolated. Provider calls, external browser requests and non-memory browser mutations were all zero.

See `business-memory-evidence/staging-adapter-tests.txt`, `business-memory-evidence/staging-adapter-static.txt` and `business-memory-evidence/staging-adapter-browser.txt`.

## Security and scope limits

This proves the local composition and protected-staging admission contract with fixture readers. It does not prove that two real external authorities are organizationally independent, that an authenticated hosted staging service is connected, or that production credentials exist. Injected readers run in process and must honor their abort signal; timeout does not forcibly cancel arbitrary callback I/O. The process-lifetime adapter reference registry must be bounded or rate-limited before this component becomes a long-running reachable service.

No provider call, credential read, public route, dependency, schema migration, Render change, Supabase write, customer interaction, label purchase, message, advert, publication or deployment occurred.

## Resume point

The next safe stage is an approved staging-only reader composition using two existing authenticated read-only metadata capabilities and an exact staging service/release identity. Before enabling any reachable service, add a bound for the process-lifetime adapter reference registry and verify reader cancellation/timeout behavior. Production activation, database migration, live provider effects and customer traffic remain separately gated.
