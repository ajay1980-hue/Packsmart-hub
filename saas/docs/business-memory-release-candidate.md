# Business memory and decision engine — local release candidate

Evidence date: 7 December 2026 (Europe/London, GMT).

Follow-on checkpoint: [retained Shopify evidence and storage-contract qualification](business-memory-retained-source-checkpoint.md). The full-suite counts below describe the original `bc519f7` candidate; the follow-on has its own exact-scope verification record.

Latest local interaction checkpoint: [audited owner correction and acknowledgement controls](business-memory-owner-controls-checkpoint.md).

## Release boundary

This candidate proves the core against synthetic Packsmart-shaped data in the existing signed-in Command Centre. It is a **local qualification candidate**, not evidence of live connector acceptance or production readiness. The runtime is Node 22.23.5.

The unified journal lives inside each existing FileStore workspace as `state.businessMemory`. No new application, database, scheduler, provider request, production migration or live ingestion route was introduced. The earlier SQLite dispatch fixture remains solely to preserve its existing regression checks; the unified engine does not use it.

Base: `a6ca46c75537d57f8dfffc72ee161d21730a2b02`, Packsmart-hub main (PR #129). Branch: `codex/business-memory-release-candidate`. No branch publication, merge or deployment is included in this local delivery.

## Work preserved

The earlier checkout was not present in this execution environment. The existing repository was restored at the verified main head and these saved patches applied cleanly, without rebuilding their implementations:

| Saved milestone | Library source ID | SHA-256 |
| --- | --- | --- |
| Signed-in dispatch and stock | `libfile_3c103d8b609c8191a75cd755ab9e95ad` | `a3e8e5a8748b17a5b1227866bec82bad3e7422e52fce6604b44e92a466bc438d` |
| Marketing evidence | `libfile_958fba60b4e48191a21b2a8565e582f3` | `41ea5ef4a5a078be374c9f94d615402011ae8bfdd30f9a3be2ac40a952949c22` |

Both source hashes were verified before packaging. Existing open PRs #126–#128 were not merged or changed.

## What changes

- `lib/business-memory.mjs`: one append-only, workspace-scoped structured journal and deterministic next-action projection. It reuses the restored stock and marketing classifiers, plus the existing workspace identity and optimistic-concurrency controls.
- `server.mjs`: a test-composition-only bootstrap projection. It requires an actual local FileStore, `NODE_ENV=test`, both workers disabled, no Supabase URL/service-role key, loopback IPv4, and a freshly authenticated owner. The default production path remains closed. Invalid retained evidence produces an explicit unavailable state.
- `app.js`, `index.html`, `dispatch-memory-ui.js`: the existing Command Centre displays marketing counts, prioritised checks/proposals, owners, due dates, reasons and provenance; completed dispatches are separate. Expandable history shows the original and corrected threshold values. There are no approval, send, purchase or execution controls in this card.
- Restored dispatch, stock, marketing and learning changes preserve previous behaviour. Marketing associations remain descriptive, never causal uplift or spending authority.
- The existing SaaS CI workflow gains one browser-test step. No workflow schedule or reminder is created or changed.

## Memory and decision rules

Records carry workspace, stable event ID, typed subject/kind, source reference/kind, observed and received timestamps, expiry, certainty, and an explicit superseded-record link. Corrections append history; they never overwrite earlier evidence. A correction must name a known earlier record for the same topic and stable business identity.

Retained kinds cover stock/rules/supplier decisions, normalized payments, order/action associations, dispatch commitments, paid bookings, carrier scans and local prompt acknowledgements. Owner review rules currently cover shipping, pricing and operating-process review. These are intentionally bounded typed records, not unrestricted conversational memory.

The record allowlist excludes customer contact fields, passwords, arbitrary inbox bodies and freeform payloads. Identifiers are bounded. Limits are 4 KiB per record, 2,000 journal entries and 1 MiB per workspace journal; exceeding limits refuses new writes without pruning history. Stock and payment classifiers have separate bounded review limits. Invalid or over-limit projections fail closed. Source references in this rehearsal are synthetic IDs, not live source attestations or navigable provider links.

Actions are ordered by missing/conflicting evidence first, then overdue, due soon and other reviews, with deterministic tie-breaking. Unknown assignees and dates are shown as needing assignment, not invented. Each action has stable workspace/topic identity, an evidence version and urgency stage. Prompt acknowledgement persists once per combination and never grants approval or marks the work complete. A new evidence version or transition to overdue can legitimately prompt once again. No reminder or external prompt delivery was added.

- A paid label does not prove posting. Only a current order/booking-matched carrier scan after the relevant booking closes dispatch.
- Old-label scans cannot clear the current job. Ambiguous bookings require checking before replacement postage is proposed.
- Storefront allocation is not physical stock. Stale or conflicting counts require verification. Supplier holds remain quiet.
- A captured non-test order is counted once across duplicate observations. Test orders are excluded. Uncertain corrections cannot be bypassed through another observation of the same order.
- Campaign clicks do not establish attribution. An exact verified order/action receipt is displayed as associated, not causal. An uncertain association keeps attribution unknown.
- No suggestion or acknowledgement can authorize an external action; existing approval and audit systems remain authoritative.

## Verification record

**Final result: all 7,158 unit/integration tests passed under Node 22, with zero failures or skips. The 52 focused memory/evidence checks are included in that total. Both signed-in browser qualifications and static/safety checks passed.** See `business-memory-evidence/verification.txt` for commands, counts and outcomes. The signed-in browser fixture uses valid synthetic sessions issued through the app's existing signing code and retained synthetic users; it does not authenticate to a live customer account.

The browser demonstration covers two independently populated synthetic workspaces, a forged workspace header, a revoked owner role, signed-out denial, mobile/desktop layout, correction history, stale/conflicting rules, duplicate observations, prompt acknowledgement, an actual child-server process stop/restart, and closure only on the matching current carrier scan. It asserts zero provider calls, zero external browser requests, zero browser mutations and zero page errors.

Screenshots `business-memory-evidence/business-memory-390.png` and `business-memory-1440.png` show the synthetic local mobile viewport and desktop card. They are examples, not current business or production evidence.

Failures encountered and handled:

1. The preinstalled Chromium launcher had no executable; the Playwright browser CDN returned HTTP 403. An isolated npm-distributed Chromium binary was used for local tests. No project dependency or lockfile was changed for this environment workaround.
2. A stale browser assertion expected replacement-label preparation for an unrelated booking. The implementation now requires checking that booking first, and the assertion was corrected.
3. Review found duplicate payment observations could bypass an uncertain correction under another subject. Payment and association identities now block that bypass, with regressions for each case.
4. The first broad run used host Node 24 and lacked the pinned pre-annotation reader. Its 7,155 tests had 7,150 passes and five failures: one missing Git fixture, three deliberate Node-22 acceptance guards, and one Shopify hold assertion. This is not recorded as a passing suite. The pinned source was fetched and its tree verified; the final Node 22 full run passed all 7,158 tests, including the later memory regressions. All five initial failures were superseded; none remains unresolved in that suite.

## Remaining qualification and next safe work

No owner decision is needed to reproduce or extend the isolated synthetic checks. Production activation remains a separate decision.

1. Bind bounded, authenticated read-only adapters to the existing retained source records, with exact workspace/source identity. The local source-kind strings in fixtures are not sufficient authority for live evidence. Verify paid capture, refunds/corrections, carrier booking/scan identity and owner-rule provenance without fresh provider calls.
2. Review the production Supabase persistence path, capacity, concurrency, retention and recoverability before proposing any schema or storage change. This candidate only qualifies the existing local FileStore; it does not establish production backup or rollback coverage.
3. Define the bounded owner correction/acknowledgement interaction and its audited authorization using the existing controls. This candidate exposes a read-only dashboard; its writer is available only to trusted local test composition, not an owner-facing HTTP endpoint.
4. Repeat exact-commit acceptance in an approved protected staging environment before requesting a production rollout. Real integrations, real business outcomes and end-to-end live readiness remain unverified.

Keep the 7 January core-engine target as a planning goal, not a reason to bypass these gates. Existing update schedules remain unchanged.

## Reproduce locally

Use Node 22 and a synthetic FileStore only. From the repository root:

```sh
npm --prefix saas/server ci --ignore-scripts
git fetch --no-tags --depth=1 origin 601deebcc5c3fb86cd81bee85121368ff2643f05
git rev-parse '601deebcc5c3fb86cd81bee85121368ff2643f05^{tree}'
# Expected: 846d356fe85f1689b8361fbb46ddf09f997dbc33
npm --prefix saas/server run check
node saas/tests/saas-guard.test.cjs
npm --prefix saas/server test
# Supply an installed Chromium via PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH if needed.
node saas/server/tests/command-pulse-browser-check.mjs
node saas/server/tests/business-memory-browser-check.mjs
```

The browser harness creates synthetic temporary state, serves only loopback, rejects provider traffic and removes its test state after completion. It never connects to production. The existing workflow also includes its separate pinned predecessor and other browser qualifications; local checks here must not be described as a complete remote CI run.

## Rollback

There are no production changes to undo and no SQL rollback in this candidate. Before any future rollout, agree on the exact release SHA and obtain separate approval.

For local code, retain the RC commit/patch, then switch the dedicated checkout back to baseline `a6ca46c75537d57f8dfffc72ee161d21730a2b02`, or revert the isolated candidate commit. Do not reset another person's checkout or discard unrelated work. Synthetic fixture state is temporary; a retained local rehearsal can be restored from its own pre-test snapshot. Preserve decision history rather than deleting records to make checks pass.

If this candidate is later deployed under separate approval, first disable its test-only composition and restore the approved previous application artifact. Production has no activation switch added here. Any future live memory persistence requires its own backup/compatibility/rollback plan; do not infer recoverability from this local FileStore result.
