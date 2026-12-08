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

## 8 December candidate handoff

Commit `130a98b` replaced strong registry references with weak references and covered cancellation on reader timeout. The next candidate builds on the dispatch booking fix in `00279df` and changes local verification only.

From the clean candidate checkout, use Node 22 to run `node saas/server/scripts/verify-business-memory-candidate.mjs` with the installed Playwright Chromium. If needed, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to the existing local Chromium binary. The runner pins the full Git commit. The two signed-in synthetic workspaces use separate service-binding and source-readback files during the payment rehearsal. Changing the release on the readback must leave both journals byte-identical. Matching evidence must show the candidate commit in the Command Centre, including after restart.

The carrier acceptance case uses the same two-reader interface. Reconciliation of a disputed Parcel2Go booking can be recorded without completing dispatch. Only capturing the matching handover evidence can complete it. Run `node --test saas/server/tests/business-memory-staging-{file-readers,carrier-acceptance}.test.mjs` in Bash to check the file readers and carrier flow.

The hosted gate still needs an identified, access-controlled staging service on this candidate commit, plus two independently authenticated, read-only observations for its synthetic workspace and source account. A service name alone cannot establish those facts.

To undo this verification increment, return to `00279df` on the isolated branch. It uses the same application and journal formats. If also reverting the earlier dispatch fix, close the improvement queue first, retain the full workspace snapshot including its audit, and run `node saas/server/tests/business-memory-dispatch-rollback.mjs` from this candidate on synthetic state before proceeding. At `5abb1d6`, a booking-time correction can incorrectly appear complete. Keep the queue closed and verify the current handover independently before relying on that older view.

## 8 December private staging entry

An operator-controlled process can import `startAuthenticatedPrivateMemoryStaging` from `saas/server/lib/business-memory-private-staging-entry.mjs`. This entry starts no listener or workers. The normal web service starts independently. Supply the exact release SHA from the trusted launcher and the reviewed reader identities from operator configuration. Pass the two read-only capabilities separately. Each must match its approved authority ID, source identity and verifier reference.

```js
const staging = await startAuthenticatedPrivateMemoryStaging({
  directory, workspaceId, serviceId, releaseCommit, stagingSessionSecret,
  approvedSources: {binding: approvedBinding, readback: approvedReadback},
  bindingReader, readbackReader
});
const result = await staging.read(signedStagingSessionToken, reviewedProposalSelection);
```

If each enrolled source supplies signed records, pass `signedSources` in place of the two reader callbacks. Its `binding` and `readback` entries each have a pinned Ed25519 public `KeyObject` and a `load({signal})` function. Obtain the public keys through trusted operator configuration independently of the records. Each loader reads only its assigned source and returns the UTF-8 JSON payload bytes (up to 16 KiB) and detached 64-byte signature as `{payload, signature}`.

Each source signs the exact bytes of an object with `schema: 'business-memory-staging-attestation/v1'`, its `role` (`binding` or `readback`), its enrolled `authorityId`, `sourceIdentity`, `verifierRef`, and its existing `metadata` record. Startup verifies both signatures, workspace, release and freshness. Each inspection loads and verifies the records again and matches their contents to the reviewed proposal. These checks establish which enrolled keys signed the records. The operator still needs to establish who controls each key and how each source obtained its observation.

Use a dedicated staging signing key shared with the trusted staging session issuer. The entry verifies the existing Runvara signed-session format and passes only the enrolled workspace ID, user ID and session version to the read service. The token must belong to the owner and remain valid until the inspection finishes. A caller can pass `{signal}` as the third argument to suppress the result on cancellation. The lower-level `startPrivateMemoryStaging` remains available to callers that already authenticate their owners.

The entry checks the retained owner, session version and proposal against a separately provisioned **synthetic** snapshot. On Linux with `/proc/self/fd`, supply an absolute, canonical directory owned by the service account with mode `0700`. Its only entry must be `snapshot.json`, a regular file owned by the same account, with one link, mode `0400` or `0600`, and at most 8 MiB. The snapshot has the following envelope. Its `state` contains the enrolled workspace, retained users and synthetic business-memory evidence. Keep both observation sources outside this directory.

```js
{schema: 'business-memory-private-staging-snapshot/v1', environment: 'protected_staging',
 workspaceId, serviceId, releaseCommit, state}
```

Each enrolled reader implements `checkAvailable({signal})` and `read(request, {signal})`. Its availability check verifies access to its own source without a proposal or tenant selector. The entry withholds the read handle until both checks return `true` within ten seconds each. The local file fixtures check the readability and role of each private evidence file. An inspection then reads the snapshot again before and after collecting evidence. The result contains the qualification status and release identity. Commit permits and underlying observations stay private. The operator responsible for the synthetic snapshot must propagate changes to owner authority and reviewed proposals there.

### One-shot operator command

An authorised operator on a private Linux host can use Node 22 and Git to inspect a single reviewed payment or carrier proposal. From the candidate checkout, the launcher can invoke:

```sh
node saas/server/scripts/inspect-private-memory-staging.mjs \
  3<"$manifest" 4<"$staging_key_file" 5<"$binding_packet" 6<"$readback_packet" <"$private_request"
```

The variables in this example are paths provided by the trusted launcher. Supply the four inherited inputs as distinct, single-link regular files, owned by the service user or root, mode `0400` or `0600`. Store them outside the dedicated snapshot directory. Pipe the private request directly when it is already available in memory.

| Input | Required content |
| --- | --- |
| FD 3, operator manifest | UTF-8 JSON with `schema` equal to `business-memory-staging-operator/v1`, the snapshot `directory`, `workspaceId`, `serviceId`, the full `releaseCommit` and `approvedSources`. Its `binding` and `readback` entries each contain `authorityId`, `sourceIdentity`, `verifierRef` and `publicKey`. Encode each Ed25519 public key as base64 DER SubjectPublicKeyInfo. Limit 16 KiB. |
| FD 4, staging session key | Exact UTF-8 key used by the staging session issuer, at least 32 characters and at most 4 KiB. A trailing newline is part of the key. |
| FDs 5 and 6, signed packets | For each record, concatenate its raw 64-byte signature and the exact UTF-8 payload bytes described above. The command rereads the files when inspecting and refuses a changed packet. |
| Standard input | One JSON object containing `token` and `selection`. The selection contains `proposalId`, `version`, `sourceObservedAt` and `snapshotDigest`. Limit 16 KiB. |

The command checks the manifest against the clean Git checkout before inspection and again before printing a result. Success prints one sanitised, read-only inspection as JSON. Failure exits nonzero and prints a short error code. `--help` works without any operator inputs.

The result identifies the reviewed proposal in `inspection.domain` as `payment` or `carrier`. Runvara takes this field from the verified workspace proposal. A carrier inspection leaves dispatch pending until a matching handover is recorded through the existing dispatch workflow.

The local verifier exercises both reviewed payment and carrier proposals. Run `node saas/server/scripts/verify-business-memory-candidate.mjs` from a clean candidate checkout with Node 22 and local Chromium to check admission and the signed-in two-workspace rehearsal.

A hosted trial still needs a protected runtime pinned to this release, isolated staging storage, an authenticated caller and two independently authorized read-only metadata capabilities. Reader identities and synthetic fixture results alone do not establish hosted access. To remove this private entry, return to `37e4357` on the candidate branch. This increment only reads the supplied snapshot and requires no audit or journal conversion.
