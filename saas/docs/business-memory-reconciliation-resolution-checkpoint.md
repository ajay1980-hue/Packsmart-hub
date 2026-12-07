# Business memory — evidence-backed reconciliation resolution

7 December 2026, Europe/London (GMT). Follow-on to audited proposal/review candidate `88ba82d547d25a6b24ac22c5ea55ca6eb4e64407`. This is a local synthetic release candidate. It does not activate a provider, change a production database or deploy Runvara.

## Delivered contract

Runvara can now record why a reviewed payment or carrier conflict may be superseded without treating the owner review as proof. The resolution receipt is opaque, workspace-scoped and bound to the exact proposal version, provider, account, collection, fresh source observation, snapshot digest and every disputed journal record known when the proposal was prepared.

The receipt alone changes no payment, handover or completion. The exact named payment or carrier snapshot must be captured separately through the existing source contract. Until that second record exists, the proposal is `resolving` and the blocked outcome remains blocked. Once it exists, the proposal is `resolved`; the original evidence and correction history remain in the journal.

A later refund, cancellation, conflict or source rebind blocks the source again. Journal order, not timestamp alone, decides what is later, so contradictory evidence appended in the same millisecond cannot be hidden. A missing review, changed proposal, incomplete coverage, copied token, foreign workspace, reordered history or edited resolution fails closed.

## Boundaries

- The resolution service has no HTTP route or Command Centre action button. The existing signed-in interface only displays the audited `resolving` or `resolved` state and the explicit warning that production binding remains unverified.
- Existing owner/session authority, optimistic FileStore compare-and-swap, tenant isolation, 2,000-record/1 MiB journal bounds and append-only audit history remain in force.
- `resolutionEligible` is false when complete disputed-record coverage cannot fit the 100-row resolution bound. There is no partial-coverage override.
- The source remains `synthetic_only`, `productionReady: false` and `liveBinding: unverified`. No customer data, provider secret, API key or raw inbox is stored in the receipt.
- No live provider call, label purchase, message, advert, publishing action, spend, production migration, deployment or reminder change was made.

## Verification

Node 22.23.5 focused regression: **266 tests passed, zero failed, zero skipped**. This includes the existing business-memory, evidence, dispatch, learning, tenancy and startup checks plus the new opaque receipt, resolution, adversarial history and display cases. See `business-memory-evidence/reconciliation-resolution-tests.txt`.

The complete `saas/server/tests/*.test.mjs` suite also exited successfully after the focused run. The signed-in Command Centre browser harness passed twice on the final code in two synthetic workspaces with actual child-process restarts. Packsmart moved from reviewed conflict to `resolving`, stayed at zero paid orders until the exact source snapshot was captured, then became `resolved` with one genuine paid order and one test order excluded. The second workspace stayed reviewed, unpaid and isolated. Four local owner-memory endpoints were the only permitted browser writes; the harness recorded zero provider calls, zero external requests and zero non-memory mutations. See `business-memory-evidence/reconciliation-resolution-browser.txt`.

Changed-module syntax checks and whitespace validation passed. No resolution route exists. See `business-memory-evidence/reconciliation-resolution-static.txt`.

## Release and rollback

Proposed release change: add the opaque synthetic reconciliation receipt contract, the journal `reconciliation_resolution` record, exact-source activation rules and read-only Command Centre status. There is no schema migration and no configuration or dependency change.

Rollback requires both the prior code and a pre-interaction synthetic FileStore snapshot. Preserve the newer journal separately: older code does not understand `reconciliation_resolution`, so do not delete records or rewrite history to force compatibility. Reverting this candidate before any resolution record is created is code-only.

## Resume point

Continue from this candidate on `codex/business-memory-release-candidate`; do not rebuild the receipt or proposal layers. The next safe stage is a protected-staging composition that can issue the same bounded receipt from independently verified non-secret source metadata, followed by the existing two-workspace acceptance pack. Live Shopify, carrier, WhatsApp and AI activation remain separately gated, and production recoverability must be verified before any deployment approval is requested.
