# Business memory — owner controls qualification

7 December 2026, Europe/London (GMT). Follow-on to local retained-source candidate `4128c3622f201584e77faba1767195379a470f69`. Production baseline is unchanged. This checkpoint describes local synthetic qualification, not production activation.

## Scope

The existing Command Centre gains bounded owner review acknowledgement and correction of shipping, pricing and process review rules. Corrections append a superseding record with an authenticated actor audit; the previous decision remains in history. Acknowledgement records review of one exact evidence version and urgency stage. It does not complete the job, approve execution, buy a label, contact anyone or establish a verified business outcome.

The existing local FileStore journal, workspace isolation, session checks and optimistic concurrency remain authoritative. The two new HTTP endpoints are available only through the explicit local test composition with workers disabled and no Supabase connection. No new application, database, reminder or production feature switch is introduced.

Implementation is split into disjoint ownership for core logic, server routes, UI, service regression tests, browser acceptance and independent security review. Integration and the final release record remain with the primary agent.

## Interaction contract

- `POST /api/business-memory/correct-rule` accepts only the displayed rule ID, exact version and typed review code, owner identifier and due timestamp. Only a current, unambiguous, verified owner review rule is editable. Stale, uncertain and conflicting rules remain checks needing stronger evidence. Stock, payment, supplier, label and tracking evidence cannot be edited through this form.
- `POST /api/business-memory/acknowledge` accepts only the displayed action ID, evidence version and urgency. Duplicate submissions append no second review. Changed evidence is not acknowledged by an old screen. The action remains open and execution remains disallowed.
- Both endpoints require the existing signed-in owner, matching current session version, no pending password change, IPv4 loopback and exact socket-derived origin/Host, existing CSRF validation and JSON capped at 4 KiB. Client-supplied tenant, actor, source, approval, query and bearer overrides are rejected. Disabled routes reject before storage access. Ordinary routes retain their original CSRF path.
- Every optimistic write retry rereads retained authority and evidence. Two corrections against one version produce one successor and one conflict. Audit identity comes from the authenticated session. The UI refreshes the authenticated bootstrap after writes, suppresses duplicate pending submissions and retains precise unchanged due timestamps. Form dates explicitly use UTC; existing display dates use Europe/London.

## Verification

Node 22.23.5: **166 tests passed, zero failed, zero skipped** in the integrated focused run. This includes 12 new service checks, seven HTTP integration checks, nine UI checks, existing memory/source/dispatch/stock/marketing checks and 40 authentication/startup checks. The complete command output is `business-memory-evidence/owner-controls-tests.txt`. Earlier standalone authentication output is retained separately; its 40 checks are included in 166, not additional.

The signed-in browser harness exercises actual UI corrections and acknowledgements in two synthetic workspaces, authenticated actor audit, immutable history, stale-tab conflict, foreign-workspace version rejection, missing CSRF, duplicate acknowledgement races, changed evidence and actual child-server restart recovery in both workspaces. Existing dispatch, stock, marketing, source-privacy and current-booking-only completion checks remain. It permits only the two local memory POST paths and asserts zero provider calls, external browser requests and non-memory browser mutations. See `business-memory-evidence/owner-controls-browser.txt`.

The existing Command Centre Signal Board browser checks also passed at 320, 390, 768 and 1440 pixels, including keyboard/navigation, reduced motion, empty/error/signed-out states, stock separation, supplier holds and dispatch recovery. This regression harness performs no writes or provider calls. See `business-memory-evidence/owner-controls-command-pulse-browser.txt`.

Syntax checks, the existing application check command, all 15-product SaaS guards and whitespace validation passed. Independent read-only security review found no unresolved material blocker in this local change. It is not a penetration test or production qualification.

During integration, review found an optional-empty-date mismatch and an actor field-name mismatch; both were fixed before acceptance. The existing textual CSRF guard flagged the new ternary-origin call; the implementation now preserves the original ordinary-route call and uses a separate local-origin branch. The unchanged guard and seven real HTTP tests then passed. Early test-harness assertions also needed correction (Host spoofing through the HTTP client, an undefined default handler, audit error classification and Playwright status access); the final integrated results above supersede those failures.

Prior results remain associated with earlier commits: 98 focused checks on `4128c36`; 7,158 full-suite checks on `bc519f7`. The broad full suite and remote CI were not rerun or claimed for this follow-on. No hosted database or live connector acceptance was performed.

Reproduce from `saas/server` with Node 22:

```sh
node --test --test-reporter=spec tests/business-memory*.test.mjs tests/marketing-order-evidence.test.mjs tests/imported-order-evidence.test.mjs tests/imported-order-source-semantics.test.mjs tests/business-evidence-scope.test.mjs tests/dispatch-memory-rehearsal.test.mjs tests/learning-engine.test.mjs tests/impact-engine.test.mjs tests/server-auth-tenancy.test.mjs tests/startup-mode.test.mjs tests/quiet-startup.test.mjs
```

From the repository root, run `node saas/server/tests/business-memory-browser-check.mjs` and `node saas/server/tests/command-pulse-browser-check.mjs` with an installed Chromium supplied through `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if required. The harnesses create and clean up their own synthetic state. This session reused an already-installed local Chromium package; no app dependency or lockfile changed.

## Release and rollback boundary

This is an unmerged, undeployed local release candidate. It adds no production schema or live provider use. An eventual protected-staging or production rollout needs separately approved access, recoverability evidence and exact-commit acceptance.

Keep a pre-test synthetic FileStore snapshot when exercising rollback. Earlier readers reject the new audit fields; preserve the newer journal separately and restore the earlier synthetic snapshot with the earlier code. Do not remove decision history to make an older reader accept it.

## Next action

The following local receipt qualification stage is now recorded in [business-memory-receipt-source-checkpoint.md](business-memory-receipt-source-checkpoint.md). The owner-controls results above remain evidence for this earlier milestone.

Continue from this candidate on `codex/business-memory-release-candidate`; do not reapply earlier milestone patches. The next useful local task is strengthening retained source contracts for a verified payment/test flag and booking-to-carrier-scan join, using synthetic contracts before any live promotion. Imported `PAID` or `FULFILLED` status remains a check, not proof. Owner correction of other rule types requires an equally bounded, provenance-preserving contract rather than a generic evidence editor.

There is no new owner decision needed for that local work. Actual provider identity, protected-staging access, production Supabase capacity/concurrency and successful backup/rollback coverage remain unverified. Those are release boundaries, not evidence of a newly failed deployment. Keep the existing update schedule and approval controls unchanged.
