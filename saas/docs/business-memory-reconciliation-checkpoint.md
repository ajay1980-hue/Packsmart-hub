# Business memory — reconciliation proposals and owner review

7 December 2026, Europe/London (GMT). Follow-on to local receipt qualification candidate `828f575f27bc9d444e1b8b45ca2c6c11a37447ff`. This stage prepares and records evidence review; it does not resolve provider disputes or activate production.

## Scope

The existing Command Centre gains a bounded review workflow for blocked payment and carrier receipt sources. It shows the disputed source, the evidence needed next and whether an owner has reviewed that exact version. Proposals and reviews live in the same workspace journal as existing decisions and source observations, with authenticated actor audit and immutable history.

A proposal is a request to establish the right facts, not a new fact. Marking it reviewed cannot mark an order paid, mark a parcel posted, clear a source-conflict latch, approve spending or grant permission to contact anyone. Payment/refund and dispatch outcomes continue to depend on the existing evidence rules. The source remains explicitly synthetic and its live provider binding remains unverified.

Six agents handled the core journal contract, local routes, Command Centre controls, adversarial service tests, signed-in browser acceptance and independent security review. The primary agent integrated the result and prepared this release record.

## Interaction contract

- `POST /api/business-memory/propose-reconciliation` takes only a displayed source ID and its exact evidence version. `POST /api/business-memory/review-reconciliation` takes only the proposal ID and version. Both are local synthetic owner controls, mounted behind the existing loopback, exact origin/Host, authenticated owner/session, CSRF and 4 KiB JSON checks. There is no execute or override endpoint.
- Source versions bind the source observation, related payment or handover evidence and their freshness. Carrier reviews also bind the current dispatch commitment and booking. Changed evidence, a replacement booking or expiry makes an old proposal superseded and prevents reviewing a stale screen.
- Exact duplicate submissions append no duplicate record. Owner identity is derived from the authenticated session. Optimistic write retries reread both authority and evidence before saving. Preparing or reviewing a proposal cannot edit the referenced receipt or remove its history.
- The display distinguishes proposed, reviewed and superseded proposals. Payment reviews request the capture/test flag, transaction identity, amounts/currency/times and refund reconciliation. Carrier reviews request the current booking join, actual matching scan and resolution of negative carrier evidence. A newer positive claim alone cannot settle contradictory history.
- Each dossier includes up to 20 allowlisted evidence summaries, source references, statuses and observation times. Historical proposals reconstruct their original evidence from the preceding journal records, not the latest source snapshot. Missing, altered or incorrectly ordered source/proposal/review references fail validation. The journal stores compact references and audit fields, not another copy of provider payloads.
- The local proposal cap is 100; the response is bounded to 100 candidates/items and the interface shows at most 20 of each, with truncation notices. Existing journal limits remain 2,000 records and 1 MiB. Hitting a limit blocks further writes rather than silently deleting history. This is a bounded local qualification workflow, not a production archival design.

## Verification

Node 22.23.5: **253 tests passed, zero failed, zero skipped** in the final focused run. This includes the previous 217 checks plus 17 reconciliation service tests, eight real HTTP integration tests and 11 new UI tests. The service tests cover exact source and proposal binding, two tenants using identical transaction/booking identifiers, duplicate concurrent requests, freshness and booking changes, restart recovery, revoked authority and changed evidence during optimistic retries, forged generic ingestion and nine persisted-history corruption cases. See `business-memory-evidence/reconciliation-tests.txt`.

The signed-in Command Centre browser harness passed against the final core in two synthetic workspaces. It exercises actual preparation/review buttons, visible refund evidence, 390-pixel prepared/reviewed layouts, duplicate suppression, stale and foreign version rejection, missing CSRF and three actual child-server restarts. Owner corrections, receipt suppression, reconciliation audit and tenant isolation persist. Reviewing proposals does not restore paid counts, remove source blockers, add a completion or authorize execution. The harness permits only the four bounded local memory POST endpoints and records zero provider calls, zero external browser requests and zero non-memory browser mutations. See `business-memory-evidence/reconciliation-browser.txt`.

Application and changed-module syntax checks, all 15-product SaaS guards and whitespace validation passed. See `business-memory-evidence/reconciliation-static.txt`. Independent read-only security review found no unresolved material issue within the local proposal/review scope. No live-provider or production security qualification is implied.

Reproduce the focused run from `saas/server` with Node 22:

```sh
node --test --test-reporter=spec tests/business-memory*.test.mjs tests/marketing-order-evidence.test.mjs tests/imported-order-evidence.test.mjs tests/imported-order-source-semantics.test.mjs tests/business-evidence-scope.test.mjs tests/dispatch-memory-rehearsal.test.mjs tests/learning-engine.test.mjs tests/impact-engine.test.mjs tests/server-auth-tenancy.test.mjs tests/startup-mode.test.mjs tests/quiet-startup.test.mjs
```

From the repository root, run `node saas/server/tests/business-memory-browser-check.mjs`, supplying existing Chromium through `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if needed. The harness creates and removes its own synthetic state. No dependency or lockfile changed.

Prior results retain their original scope: 217 focused checks on `828f575`, 166 on `b10c52d`, 98 on `4128c36` and 7,158 full-suite checks on `bc519f7`. The full suite, remote CI, hosted database and live connector acceptance were not run for this candidate. The unchanged Signal Board browser result remains evidence for its earlier milestone; the changed memory panel was exercised in this stage's signed-in browser run.

## Release and rollback boundary

No production schema, live receipt issuer, connector configuration or deployment is added. No provider requests, customer contact, spending or reminder changes are part of this stage. The existing local synthetic composition, tenant isolation, approval gates and audit controls remain in place.

Preserve the pre-interaction synthetic FileStore snapshot before exercising rollback. Older readers cannot interpret the new proposal/review record kinds. Preserve the newer journal separately and restore the previous snapshot together with the previous code; do not strip records or erase decision history to force compatibility.

## Resume and next action

Continue from the current local candidate on `codex/business-memory-release-candidate`. Conflicted receipt collections remain blocked. The next implementation step needs a bounded evidence-backed reconciliation contract that can establish why a specific disputed observation is superseded, with explicit scope, source identity, source timestamps and current booking/payment bindings. A review click alone is never sufficient evidence. Live binding, protected-staging acceptance and recoverability remain separately gated.
