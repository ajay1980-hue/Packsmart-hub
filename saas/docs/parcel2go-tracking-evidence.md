# Parcel2Go tracking evidence: bounded owner pilot

Implementation of the approved 16 December 2026 carrier-evidence specification, based on reviewed main commit `a03e814b85fa9b4cd32d0ffc1a5555fc68e4a2a2` and PR #133. This release is Packsmart-only and disabled by default. Publishing code, deployment and activating a provider read are separate owner decisions.

## Behavior

One authenticated owner may review the link between one existing Runvara order and one single-parcel Parcel2Go booking. Preparation saves the declaration and a tracking-specific approval. Approval records the exact decision. A separate **Read tracking once** action reserves the attempt in the primary workspace state before making at most one OAuth token POST and one tracking GET.

The saved result informs the existing Business review through deterministic checks. Loading the dashboard, reloading saved status, interpreting a receipt and reconciling an uncertain attempt do not call Parcel2Go or an AI service. This integration has no LLM, embedding, paid-question, worker, queue, message, booking, label, claim, financial or dispatch-completion action.

The shipment link remains `owner_reviewed`. A successful tracking response is authenticated carrier evidence, but is not independent proof that the parcel belongs to the order or account. A Shopify label must not be assumed to have a Parcel2Go order line.

## Default settings and protected routes

Keep the following setting disabled when reviewing or deploying this code:

```text
RUNVARA_QUIET_PARCEL2GO_TRACKING=disabled/v1
```

Leave `RUNVARA_PARCEL2GO_TRACKING_CONFIG` absent. Do not copy example activation values into production. A disabled mount returns before reading its private configuration, key or store. Later changes to the environment object cannot activate an already constructed disabled mount.

Only these exact paths belong to the exception. Query strings and alternate methods are refused by the protected handler:

| Path | Purpose |
| --- | --- |
| `/parcel2go-owner-tracking.html` | Authenticated owner review page |
| `/parcel2go-tracking-ui.js` | Authenticated page script |
| `/api/owner/parcel2go-tracking-review` | Saved status GET; explicit prepare, approve, execute or revoke POST |

The page and API use `no-store`, no-referrer and restrictive content-security headers. The browser obtains CSRF from the existing session endpoint. It keeps no provider credential or raw parcel number and submits no tenant or arbitrary provider URL. An owner/session change, expiry or page closure clears the view. Stop remains available during execution.

## Requirements for a separately approved activation

All of the following must hold before a host may set the flag to `enabled/v1`:

- Quiet startup and the existing protected owner workspace are enabled; automatic work and automatic AI spending remain off.
- The existing Supabase primary store is available. The selected signed session belongs to the active Packsmart owner, with a current session version and completed password setup.
- The existing live credential admission is completed and its receipt, connection metadata, encrypted-envelope generation, account, expected client ID and terms reference match exactly.
- The owner has an actual single-parcel booking confirmation for the selected P2G account and has reviewed its numeric order-line ID and expected courier parcel number against one saved Runvara order.
- A new host-pinned UUID and an absolute UTC expiry no more than five minutes away have been chosen. The request UUID cannot reuse an admission or another operation.
- No unresolved reservation or applicable provider cooldown blocks admission, and the bounded evidence/state capacities have room.

Activation configuration is an exact JSON object of at most 8 KiB. It contains references, not credentials:

```json
{
  "schema": "runvara-parcel2go-tracking-activation/v1",
  "requestId": "<new UUID>",
  "trustedBinding": {
    "workspaceId": "packsmart-solutions",
    "connectionId": "<existing live connection ID>",
    "accountId": "<exact admitted account ID>",
    "environment": "live"
  },
  "expectedClientId": "<existing expected client ID>",
  "credentialAdmissionRequestId": "<completed admission UUID>",
  "expectedCredentialReceiptHash": "<canonical admission receipt SHA-256>",
  "termsReference": "<existing reviewed terms reference>",
  "target": {
    "internalOrderId": "<saved Runvara order ID>",
    "orderLineId": "<1 to 18 decimal digits, no leading zero>",
    "expectedParcelNumber": "<exact courier parcel number>",
    "parcelCount": 1
  },
  "expiresAt": "<canonical UTC timestamp with milliseconds>",
  "scope": "one_tracking_read_only"
}
```

The placeholders are intentionally invalid. Do not generate a usable activation as a side effect of deployment. The owner must still prepare the link, approve the exact immutable operation and confirm execution in the same signed session.

The source reference entered during preparation is a 1–120 character identifier using letters, numbers, `_`, `.`, `:`, or `-`, beginning with a letter or number. It identifies the booking evidence the owner reviewed; Runvara does not fetch it. Unknown booking or generation-start times remain null. Known times require an explicit timezone and cannot be future dates. Initial link-review time is not substituted for booking time.

## Approval, persistence and cancellation

The approval type is `protected_parcel2go_tracking`. The generic approval decision route refuses it. Its operation pins the owner, signed-session fingerprint/version, workspace, binding version, credential admission/generation, request UUID, expiry and zero-spend budgets. A quote approval, copied JSON or a test completion cannot issue the tracking persistence capability.

`channelData.parcel2go.tracking` is additive, versioned state with a workspace ID, at most 20 binding versions and at most 20 read attempts. Every read is bounded to 100 events and 32 KiB; the collection is bounded to 512 KiB in addition to existing workspace limits. Conflicts, consumed reservations and historical evidence are not silently pruned.

The workflow uses the existing primary revision CAS. A private, one-use persistence permit authorizes only the exact validated tracking change, associated approval and audit record. It cannot be combined with another persistence capability. Normalized reporting mirrors and general state upgrades are not performed as a side effect of this narrow save. Existing mandatory archive/capacity protections still apply.

The reservation must receive the exact primary PATCH acknowledgment before the first provider request. Unlike ordinary workspace recovery, tracking does not turn a lost acknowledgment into execution authority by rereading the revision. The request remains consumed or unconfirmed. A restart cannot retry it. A terminal receipt and its audit record are committed together under a fresh primary revision fence.

Owner, session, credential, binding, revocation and deadline checks surround asynchronous work. Abort signals reach the provider sockets, primary PATCH and required archive IO; tracking archive writes do not retry. The Stop action closes local transport before waiting for a workspace lock. Server drain closes the surface and any active execution.

**Cancellation boundary:** bytes already sent to a provider or database cannot be recalled reliably. A database write dispatched before cancellation may already have committed even if the reply is lost. Such an outcome is reported as unconfirmed, is reconciled using saved state, and never authorizes replay. A durable revocation advances the primary revision so a later stale finalization loses its CAS. This implementation does not claim that aborting HTTP rolls back an already committed database transaction.

## Transport restrictions

The production constructor has no injected URL, request implementation, redirect handler or shared token cache. Its two destinations are fixed:

```text
POST https://www.parcel2go.com/auth/connect/token
GET  https://www.parcel2go.com/api/tracking/<pinned numeric order-line ID>
```

The token uses client credentials with only `public-api` scope. It lives in memory for this operation. HTTPS certificate validation is required; the request asks for identity encoding. There is no redirect, refresh, 401 retry, postcode query, batch read, polling or webhook.

Each HTTP request has a five-second maximum and the execution has a fifteen-second deadline inside the finite activation window. Token form, response and header limits are 32 KiB, 16 KiB and 8 KiB respectively; tracking bodies are limited to 256 KiB. Parsing rejects duplicate keys, invalid UTF-8, unsafe structures, unsupported response formats and oversized/ambiguous responses. A documented Retry-After is retained conservatively; an uninterpretable cooldown blocks another attempt pending review. Provider bodies and credentials are not logged.

## What the evidence can say

The normalizer uses documented stage values, parcel identity, milestone times and matching event times. It never infers a handover from provider free text or a shipping-label purchase.

| Observation | Deterministic interpretation |
| --- | --- |
| Expected sole parcel, known booking generation, explicit-offset milestone and matching dated event | Qualified carrier report for that stage |
| Delivered with the matching final delivery leg | Carrier reports delivery of the owner-linked parcel |
| DeliveryScheduled | Scheduling only; no physical handover inference |
| Missing timezone, booking chronology or matching milestone | Report retained with explicit uncertainty |
| Error flag, MajorError, parcel mismatch or contradictory event content | Issue/conflict that blocks positive current inference |
| Empty response, 404, provider failure or unresolved reservation | Current evidence unavailable; any older observation is historical only |
| Receipt at least 24 hours old | Stale; rereading the stored receipt cannot refresh it |
| Current order, account, credentials or binding no longer match | Link review required; preserve history |

An order-line placeholder is excluded from the physical parcel count and cannot establish positive evidence. Unknown timestamps retain their uncertainty; the normalizer never appends `Z` to a timezone-less value. Event identity and event content are hashed separately, so conflicting structured status-code content for one event can be detected. Binding generations prevent a previous/replacement label from silently satisfying the current shipment.

Business review calls the saved-evidence projector once and adds fixed carrier checks. Checks include saved and native order references, provider, read ID, event time or uncertainty, and checked time. Existing synthetic journals and their local/test-only writer are unchanged. Completion counts, dispatch work, stock decisions, supplier approvals and improvement execution retain their existing semantics. A new login can review historical evidence without inheriting execution authority from the old session.

## Offline validation and review artifacts

Use Node 22 and the existing locked dependencies. No command below authorizes a live or sandbox token exchange. The provider fixtures intercept native transport and forbid unexpected sockets.

```sh
cd saas/server
npm ci --ignore-scripts --no-audit --no-fund
node --test tests/parcel2go-tracking-*.test.mjs
npm run check
npm test
node tests/parcel2go-tracking-browser-check.mjs
node tests/parcel2go-tracking-rollback-check.mjs
```

The browser gate uses `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when supplied and writes evidence to `RUNVARA_TRACKING_BROWSER_EVIDENCE`. It exercises desktop and mobile controls with fully intercepted synthetic HTTPS responses. Run the existing quiet owner workspace browser gate as a regression as well.

The rollback gate requires baseline commit `a03e814b85fa9b4cd32d0ffc1a5555fc68e4a2a2` to exist in the local Git object database. It extracts that exact older library into a temporary directory and proves its ordinary save preserves the tracking subtree and its reasoning does not reinterpret the subtree as synthetic memory. It performs no Git fetch itself.

The isolated PostgreSQL/PostgREST gate uses a fresh loopback-only PostgreSQL 17.6 cluster, verified PostgREST 14.5 and the locked `tests/atomic-usage` pg dependency. Its runner documents the required executable/evidence environment variables, starts no production connection and verifies shutdown/removal. It checks a real two-process reservation race, lost acknowledgment, restart, stale finalization and saved-only reads. Record actual counts, failures/skips and the tested commit/diff digest in the implementation report; prior PR checks are not evidence for this change.

## Release and rollback sequence

1. Review the local diff and offline evidence. Obtain approval before publishing a branch or PR.
2. Obtain separate merge/deployment approval. Deploy with tracking disabled and its private activation configuration absent. Preserve quiet mode, existing credentials and all AI spending controls.
3. Verify saved-only dashboard behavior and paused workers. Do not infer that deployment approval authorizes a provider request.
4. Present one exact suitable shipment, account/admission references, finite expiry and request budget for a separate owner-approved pilot. Complete the protected page workflow only within that authorization.
5. Stop the permission or let it expire. Disable the mount after the bounded pilot. Review retained evidence before proposing any later read.

Rollback closes the local surface, disables tracking, and may restore the previously approved code if deployment rollback is authorized. Preserve tracking reservations, approvals and audit/evidence history. Never delete or reset an attempt to make it executable again. An unresolved reservation needs explicit reconciliation; it is not a reason to bypass the guard or automatically create another request.
