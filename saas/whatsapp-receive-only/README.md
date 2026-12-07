# Isolated WhatsApp receive-only candidate

This directory retains the existing 7 December 2026 candidate and fixes receipt
reconciliation. It is not attached to Runvara's server, has no sending transport,
and has not been deployed. It does not establish that Meta currently routes any
messages to Runvara. No production database, customer message, app subscription,
credential or Cloudflare configuration was changed.

## Recovery provenance

Recovered selected files from `Runvara-WhatsApp-isolated-worker-2026-12-07.zip`,
Library ID `libfile_051080eacd9c81919f4dc5636d0a6b15`.

| Original input | SHA-256 before changes |
| --- | --- |
| ZIP | `14d82683c004da65a5172901f9c270cc293ec9f6e1ec0a0855a7fceb86273057` |
| worker.mjs | `2e7dd625b018dee5a03e35dc7063b648bd26ccb67a3dcfec5ad239bc6a3d547a` |
| worker.test.mjs | `87dca93de1de1fad20f01618f08e346ca91a4d77742345db0ac1bff03631e3bd` |
| schema.sql | `c1b9e9bfb012df72319aefc29d697e1bced96456497be62914675d2560865739` |

The schema is unchanged. The original sending-capable historical bundle and
deployment template were deliberately not imported into this candidate.

## Behavior

Existing host, callback path, test WABA and test phone allowlists are preserved.
GET supports the existing challenge with an exact verification token. POST stays
closed unless an exact test recipient, app secret, unique trial, database binding
and at-most-five-minute armed window are supplied. An authenticated, bounded,
strictly parsed event must contain the single exact test text. These are local
configuration checks, not evidence that live sandbox/account prerequisites pass.

The atomic insert retains only trial ID, hashed event ID and receipt timestamp.
It stores neither message text nor recipient. A trial permits one receipt.

Previously any insert conflict was called `ALREADY_RECORDED_NO_REPLY`, even if
another event had occupied the trial. The worker now reads the retained row back
and checks its exact trial, digest and bounded timestamp. A missing, malformed,
stale or failed readback returns `503 RECEIPT_UNCONFIRMED`. A fresh insertion
must also match its exact receipt timestamp.

- Exact recorded event: `200 RECORDED_NO_REPLY`.
- Matching retry: `200 ALREADY_RECORDED_NO_REPLY`.
- Different event after the trial is consumed: `200 IGNORED_TRIAL_ALREADY_USED_NO_REPLY`.

The ignored response stops needless retrying without asserting that this second
event was recorded. No response implies a reply was sent. Repeated delivery after
an unconfirmed write can reconcile an existing matching receipt while the same
trial remains armed. There is no automatic rearming, fallback send or new trial.
Outside the configured window POST remains closed, including retries.

## Verification

Use Node 22 from the repository root:

```sh
node --test saas/server/tests/whatsapp-receive-only.test.mjs
```

The normal server test glob imports this same suite. All 17 offline tests passed
on 7 December 2026 under Node 22.23.5. Tests use synthetic signatures and a local
SQLite-backed D1-shaped adapter, with fetch prohibited. They cover bad tokens,
signatures, hosts, oversized/duplicate-key payloads, exact account/tester gates,
three competing identical events, competing different events, failed/missing
readback, uncertain writes, persisted replay after database close/reopen, and
independent trial identities. They do not prove Cloudflare D1 consistency,
actual Worker runtime compatibility, or real Meta delivery.

## Remaining live gates and rollback

Retain the saved package's release boundaries: confirm the existing service and
version, free usage limits, exact test WABA/phone callback and subscription,
consented tester and dedicated existing test D1 before considering activation.
The known service is `runvara-whatsapp-test.ajay1980.workers.dev`, callback path
`/whatsapp-test-webhook`; preserve the encrypted `WEBHOOK_VERIFY_TOKEN` binding
without reading or replacing it. No sending token is required or allowed here.
Do not change a working verify-only deployment simply to install this candidate.
Deployment and arming require separately reviewed exact configuration and approval.

The local change can be reverted without touching live systems. If ever deployed,
record the previous Worker version first; code rollback does not roll back D1 or
Meta state. Preserve any recorded receipt rather than deleting it to enable a
second test. No multi-tenant production ingestion or support reply workflow is
introduced by this isolated test candidate.
