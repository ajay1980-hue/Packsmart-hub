# Business memory — protected-staging metadata qualification contract

7 December 2026, Europe/London (GMT). Follow-on to evidence-backed reconciliation candidate `3b712f85d45e2b011ef59915ae22fa0fee77238d`. This stage builds and tests the protected-staging admission contract locally. It does not claim that a hosted staging service, Shopify account or carrier account has been connected.

## Delivered contract

One reviewed reconciliation can now be recorded only when two separate opaque metadata receipts agree:

1. a read-only service/account binding for one workspace, environment, release commit, provider account and non-secret provider object; and
2. an exact source readback for the same identity, collection, observation time and snapshot digest.

The two receipts must use different verifier references and different evidence digests. Both are short-lived, bounded to five minutes, observed in the correct order and valid at the moment the journal write is attempted. The resulting opaque qualification is then bound to the exact workspace, proposal version and fresh source snapshot.

Copied JSON, caller-declared labels, write-capable access, secret-bearing payloads, excessive lifetime, a future observation, stale metadata, different workspaces/releases/services/accounts/provider objects, one verifier acting as both checks or a changed source snapshot all fail closed. The journal stores only the qualification type, its digest and the release commit; verifier metadata and provider object IDs are not displayed or copied into the resolution record.

The qualification is still `synthetic_protected_staging`, `productionReady: false` and `liveBinding: staging_metadata_only`. It is a tested composition contract, not an authentication system or proof that production credentials exist.

## Existing controls preserved

- There is still no resolution HTTP route or Command Centre execution button.
- The owner review, full disputed-record coverage and exact fresh payment/carrier receipt remain mandatory.
- The qualification receipt cannot count an order, clear a dispatch or activate a provider. The separately captured source snapshot remains the only activation evidence.
- A later refund, cancellation, conflict or source rebind blocks the source again, including when appended in the same millisecond.
- Concurrent duplicate writes append once. Optimistic retries re-read owner/session authority and the source basis before saving.
- Previous local resolution records remain readable as `legacy_local_synthetic`; they are never upgraded or displayed as protected-staging evidence.
- Tenant isolation, append-only history, journal bounds, approval gates and `executionAllowed: false` remain unchanged.

## Verification

Node 22.23.5 focused regression: **277 tests passed, zero failed, zero skipped**. New cases cover opaque staging receipts, exact identity and release binding, independent verifier/evidence requirements, read-only access, secret rejection, bounded lifetime, future/stale metadata, changed source scope, copied tokens, concurrent duplicate resolution, owner/session revocation, optimistic races and legacy resolution compatibility. See `business-memory-evidence/protected-staging-tests.txt`.

The complete `saas/server/tests/*.test.mjs` suite subsequently exited successfully on the same final working tree.

The signed-in Command Centre browser harness passed in two synthetic workspaces with actual child-process restarts. Packsmart's resolution displayed the protected-staging metadata qualification and release, remained at zero paid orders until the separately bound source snapshot was captured, then resolved with one genuine order and one test order excluded. The second workspace remained reviewed and unresolved. No provider request, external browser request or non-memory browser mutation occurred. See `business-memory-evidence/protected-staging-browser.txt`.

Changed-module syntax and whitespace checks passed. `recordSyntheticReconciliation` remains service-only. See `business-memory-evidence/protected-staging-static.txt`.

## Release and rollback boundary

No dependency, environment, workflow, route, production schema, live connector, credential, Render service or Supabase record changes in this stage. No message, label, advert, purchase, publishing action, deployment or schedule change occurred.

The new reader accepts both prior legacy and newly qualified resolution rows, so no data migration is required for this local candidate. Rollback to `3b712f85d45e2b011ef59915ae22fa0fee77238d` still requires a pre-interaction FileStore snapshot if newly qualified rows have been written, because the older reader does not know the additional qualification fields. Preserve the newer journal separately; never delete audit history to force compatibility.

## Resume point

Continue from this candidate on `codex/business-memory-release-candidate`. The next safe step is to implement an approved protected-staging adapter that obtains these two metadata receipts from authoritative read-only sources without reading secret values, then run the same exact-commit acceptance pack. That adapter needs an actual staging destination and approved authenticated read-only capability. Production deployment, Supabase migration, provider activation and customer traffic remain separately gated.
