# Business memory — payment and carrier receipt qualification

7 December 2026, Europe/London (GMT). Follow-on to local owner-controls candidate `b10c52d94615452f6f26017d8a3021a96c859b1d`. This is local synthetic qualification, not production activation or authenticated live-provider acceptance.

## Scope and evidence boundary

The existing shared, workspace-scoped memory gains bounded payment and carrier receipt contracts. Six agents handled payment normalization, carrier normalization, journal integration, adversarial integration tests, signed-in browser acceptance and independent security review. The primary agent integrated the result and prepared the release record.

The existing retained Shopify records do not establish payment capture or the test-order flag, and main does not contain an authoritative retained carrier-scan issuer for this integration. `PAID`, `FULFILLED`, a purchased label and a campaign link therefore remain insufficient evidence. This change does not manufacture provider authority from those fields.

New receipt issuers are explicitly synthetic test fixtures, represented by opaque process-local tokens. Copied JSON and caller-supplied source labels cannot masquerade as an issued token. These tokens are a local composition safeguard, not a security credential or proof of an authenticated provider account. Projection metadata says `qualification: synthetic_only`, `productionReady: false` and `liveBinding: unverified`; the Command Centre retains its visible synthetic-rehearsal label.

## Local contracts

- Payment batches require exact workspace, Shopify account, order and transaction binding, an explicit test flag, capture/refund status, integer amount, currency and observation timestamps. Collections are capped at 100 input receipts. Duplicate events do not add sales. Pending, failed, zero-value, refunded, conflicting or incomplete evidence cannot qualify a genuine paid order. Split captures require a stronger reconciliation contract and remain unverified. No net-revenue calculation or campaign causation is claimed.
- Carrier receipts require exact workspace, provider, account, order, current booking, booked-at and tracking identity. A genuine matching synthetic scan must occur after the current booking. Pre-advice, a paid label, an old booking, cancellation, unsupported stages, conflicting IDs/proofs and invalid times cannot establish handover. Parcel2Go and Veeqo names identify synthetic contracts only.
- The existing local journal stores sanitized observations and superseding records. It preserves history, source observation time and source digest. Receipt ingestion has no HTTP endpoint and no network/provider calls. It uses the existing local FileStore composition, disabled workers, owner/session checks and optimistic concurrency retries.
- Receipt freshness is a conservative 24-hour local policy measured from the source observation, not from a reread. Expired evidence loses qualification during projection even without another capture. This policy is not proof that a live provider feed is current.
- Missing or contradictory evidence becomes a check needing attention. Review acknowledgement remains separate from completion and approval. Existing owner rule corrections, immutable history, workspace isolation, action deduplication and separate external-action approval remain in place.
- Older source snapshots cannot overwrite newer evidence. Same-time contradictory snapshots withdraw qualification, and a source collection with recorded conflict stays blocked even after a newer positive snapshot. Refund history, cancelled bookings and immutable transaction bindings cannot be erased by omission. This is deliberately conservative: an explicit receipt-reconciliation contract is not implemented, so an unresolved conflict cannot yet be cleared through owner controls or ordinary recapture.
- Actual carrier event time is retained separately from the source read time and local journal observation time. Dispatch closure compares the scan time to the current booking, including a corrected booking timestamp. History displays the scan timestamp rather than treating the time of local ingestion as the time the parcel was scanned.

## Verification

Node 22.23.5: **217 tests passed, zero failed, zero skipped** in the final integrated focused run. This includes the prior 166 checks, 14 new payment-source checks, 16 carrier-source checks and 21 receipt integration checks. The integration checks cover two workspaces using identical source IDs, stale evidence without recapture, refunds, missing/contradictory snapshots, cross-snapshot transaction rebinding, unresolved-conflict persistence, correct booking-time joins, restart recovery and owner-authority changes during optimistic retries. See `business-memory-evidence/receipt-source-tests.txt`.

The signed-in Command Centre browser harness passed on the final code in two synthetic workspaces. It ingests the new normalized synthetic receipts, counts one genuine fixture order once, excludes a test order, leaves attribution unknown until matching evidence exists and never claims causation. Refunds and conflicts withdraw the paid count; old-booking scans leave the job open and the matching current-booking scan closes it. Actual child-server restarts preserve source qualification, refund/conflict suppression, owner corrections, acknowledgement history and workspace isolation. It asserts the synthetic banner and qualification metadata, permits only the two existing local memory POST endpoints and records zero provider calls, zero external browser requests and zero non-memory browser mutations. See `business-memory-evidence/receipt-source-browser.txt`.

The existing application syntax check, explicit receipt/core/browser syntax checks, all 15-product SaaS guards and whitespace checks passed. See `business-memory-evidence/receipt-source-static.txt`. The unchanged Signal Board responsive browser suite was not rerun for this server/source-only change; its prior owner-controls result remains associated with that milestone.

Independent read-only security review identified and resolved three material temporal gaps before final acceptance: rejecting a same-time contradiction originally left earlier verification visible; a later incomplete positive snapshot could omit known negative evidence; and dispatch originally compared local receipt-ingestion time with the booking time. The final code withdraws conflicting qualification, preserves negative/immutable binding history, latches unresolved source conflicts and compares actual scan time with the current booking. Dedicated regression tests pass. No material issue remains open for this local synthetic scope; this is not a production security assessment.

Reproduce the focused run from `saas/server` with Node 22:

```sh
node --test --test-reporter=spec tests/business-memory*.test.mjs tests/marketing-order-evidence.test.mjs tests/imported-order-evidence.test.mjs tests/imported-order-source-semantics.test.mjs tests/business-evidence-scope.test.mjs tests/dispatch-memory-rehearsal.test.mjs tests/learning-engine.test.mjs tests/impact-engine.test.mjs tests/server-auth-tenancy.test.mjs tests/startup-mode.test.mjs tests/quiet-startup.test.mjs
```

From the repository root, run `node saas/server/tests/business-memory-browser-check.mjs` with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` pointing to an existing Chromium if required. The harness creates and removes its own synthetic local state. No application dependency or lockfile changed.

Older milestone counts belong to their own commits: 166 focused checks on `b10c52d`, 98 on `4128c36` and 7,158 full-suite checks on `bc519f7`. The full suite, remote CI, hosted database and live connector acceptance were not run or claimed for this candidate.

## Release and rollback boundary

This candidate changes local application code, test fixtures and verification documents. It adds no production schema, live connector configuration, deployment, spending or external action. No customer data is imported.

Keep the pre-test synthetic FileStore snapshot before exercising rollback. Earlier readers reject the new receipt metadata and observation kind. Preserve the newer journal separately, then restore the earlier synthetic snapshot with the earlier code; do not delete history or strip metadata to make an older reader accept it.

The live follow-on requires an authoritative retained receipt issuer, verified non-secret account/project binding and an explicit protected-staging plan. Hosted database concurrency/capacity, actual backup/restore-point evidence and retained deployment rollback coverage remain separate release prerequisites. No new permission or owner decision is required for this local qualification.

## Resume and next action

The following proposal/review stage is recorded in [business-memory-reconciliation-checkpoint.md](business-memory-reconciliation-checkpoint.md). The receipt qualification results above remain evidence for this earlier milestone.

Continue from this candidate on `codex/business-memory-release-candidate`; do not reapply earlier patches. The next safe local task is an explicit, bounded reconciliation proposal for conflicted receipts, preserving the disputed records and requiring the right fresh evidence rather than allowing an owner to mark a sale paid or a parcel posted. Until that contract is tested, conflicted collections stay blocked. The existing update schedule and external-action approval controls remain unchanged.
