# Business memory — retained order source checkpoint

Follow-on: [audited local owner correction and acknowledgement controls](business-memory-owner-controls-checkpoint.md). Counts below describe this retained-source milestone, not the later interaction candidate.

7 December 2026, Europe/London (GMT). Follow-on to local RC `bc519f79984481b8119c31c09172804d35224e84`; production base remains `a6ca46c75537d57f8dfffc72ee161d21730a2b02`. This is local implementation and qualification, not a production activation or a live integration result.

## Delivered behaviour

The existing shared workspace journal now has a bounded reader for `state.orders`, using the existing imported-order evidence reconciler and Shopify read-descriptor validator. The only writer is `captureRetainedOrders(session, now)` on the existing local-only memory service. It takes no caller-supplied order payload. It reads the authenticated owner's workspace snapshot and saves observations with the same optimistic revision check. Retries reread both the source and the retained owner/session authority.

An imported `PAID`/`FULFILLED` order creates a specific evidence-check action. It cannot add a verified sale, establish non-test status, supply attribution, mark a carrier handover, or execute anything. Recorded refund/cancellation states request the appropriate receipts. Missing records remain open for checking; absence is not cancellation, refund or completion. Neither imported `test: false` nor a caller's `verified` field grants authority.

Each observation retains a workspace-bound hashed source identity, normalized status, a customer-free content reference, local observation/receipt timestamps, and the source read timestamp when its descriptor is retained and valid. Read descriptors are mutable retained metadata, not independent provider authentication, account attestation, payment proof or period completeness. No cross-account payment join is attempted. Customer names, emails, raw payloads, credentials and order text are not copied to memory. Money fields affect change detection through a digest; this adapter does not publish or aggregate money.

Changed source observations append history and supersede the earlier snapshot observation. This does not infer an owner-rule correction. Repeated captures and duplicate source rows are quiet; changed evidence prompts once again. A descriptor becoming older than 24 hours changes the review version once; rereading does not refresh the source's observation time. Acknowledgement still does not close work or approve an action.

The complete input collection is limited to 100 retained rows, including other providers, before scanning. Only Shopify observations are selected in this first adapter. Conflicts, foreign tenant markers, malformed scoped lines, future/out-of-range order dates or an incomplete scan prevent accepting a partial snapshot. Existing per-order checks remain unresolved when the collection becomes unavailable. Journal limits remain 2,000 entries and 1 MiB; history is never pruned to fit a new capture. There is no automatic ingestion, provider request, HTTP writer, reminder, scheduler or deployment change.

## Verification

Runtime: Node 22.23.5. Final focused run: **98 passed, zero failed, zero skipped**, including existing dispatch, stock, marketing, learning, scope and imported-order regressions, ten retained-source tests and three storage-compatibility simulations. See `business-memory-evidence/retained-source-tests.txt`.

The existing signed-in Command Centre browser harness passed with both synthetic workspaces, the same source order ID in each tenant, different refund states, forged workspace header, revoked owner and anonymous denial. It checked duplicate capture, a changed refund observation, one new review prompt, acknowledgement surviving an actual server restart, unchanged verified-paid counts, source privacy, existing corrected/stale/conflicting rules and closure only on the matching current carrier scan. **Zero provider calls, external browser requests, browser mutations or page errors.** See `business-memory-evidence/retained-source-browser.txt`.

The first focused run found one failing nested-scope assertion. The shared imported-order report can exclude an invalid line while its retained-cohort completeness flag still describes the remaining cohort. This adapter now also checks the explicit invalid-line/scope/unscanned counters and blocks the snapshot. A separate missing-collection fixture was moved to the raw reader boundary because the existing store normalizes null orders to an empty array. Both cases are explicitly covered; the final 98-check run passes.

The prior **7,158-test full-suite result belongs to `bc519f7`**. It was preserved, not rerun or represented as an exact-head result for this follow-on. Remote CI and hosted PostgreSQL/Supabase acceptance were not run.

The existing `npm --prefix saas/server run check`, explicit syntax checks of both changed memory modules, 15-product SaaS guards and Git whitespace validation also passed. Static command output is in `business-memory-evidence/retained-source-static.txt`.

## Existing storage review

No storage implementation or schema changed. Local tests using the project's `fakeSupabase` verify that the existing primary-state serializer preserves the exact journal across a new store instance and two workspaces; stale revision writes cannot overwrite a later owner correction; and an oversized whole workspace is rejected without replacing the earlier journal. The memory writer still rejects a Supabase store before making any request.

This establishes only mocked storage-contract compatibility. The production store has a 2 MiB whole-state hard limit and a 1.5 MiB warning. Its existing history compaction handles other histories, not `businessMemory`. A 1 MiB memory limit therefore does not by itself prove enough production headroom. Hosted concurrency, actual available capacity, retention/archive policy, rollback artifact compatibility, successful backup timestamp and restore-point coverage remain unverified. Preserve the owner's recoverability gate.

## Resume and rollback

Continue on `codex/business-memory-release-candidate`; do not reapply the earlier saved patches or merge unrelated drafts. Source-code scope: `business-memory-order-source.mjs`, the shared memory service, synthetic fixtures and acceptance tests. The server's local-only composition and production startup guards are unchanged.

Next safe implementation: a bounded owner correction/acknowledgement interaction in the signed-in local Command Centre, with actor audit, fresh authority checks, concurrency and exact evidence-version binding. Preserve the existing app approvals; a memory acknowledgement must not authorize external work. Then qualify additional retained source types only where their actual provenance supports them. Payment capture/test flags, booking-to-carrier-scan joins and live account binding need stronger source contracts before promotion into verified business facts.

Reproduce focused tests from `saas/server` under Node 22:

```sh
node --test --test-reporter=spec tests/business-memory*.test.mjs tests/marketing-order-evidence.test.mjs tests/imported-order-evidence.test.mjs tests/imported-order-source-semantics.test.mjs tests/business-evidence-scope.test.mjs tests/dispatch-memory-rehearsal.test.mjs tests/learning-engine.test.mjs tests/impact-engine.test.mjs
```

Run `node saas/server/tests/business-memory-browser-check.mjs` from the repository root using an installed Chromium via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if required. It creates and removes its own synthetic local state. Node/Chromium installations used for this session are outside the repository; no application dependency or lockfile changed.

Rollback the isolated follow-on commit to return code to `bc519f7`. Keep a pre-test synthetic FileStore snapshot: the older memory reader does not understand `order_observation` and will fail closed on the newer journal. Do not delete history to hide that incompatibility; preserve the newer snapshot separately and restore the pre-test snapshot when exercising the older code. No production changes, SQL or live data need reversing. Production release, database activation, provider calls, spending and customer contact still require separate approval.
