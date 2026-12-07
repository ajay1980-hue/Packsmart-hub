# Dispatch improvement loop and business memory

7 December 2026. Local candidate based on 2d573f34dbbe79a5cc30c21282f19dda3290b900. The separate brain change in 130a98b tracks staging permit provenance through weak references and checks timeout cancellation.

## Signed-in demonstration

Run the existing local test server through `saas/server/tests/improvement-loop-browser.mjs` with the repository's Node 22 runtime and installed Playwright Chromium. The fixture enables both improvementLoopRehearsal and businessMemoryRehearsal with background work disabled. In Command Centre, open **Software improvements**, review the supporting records and preview the brief. Mark it reviewed, approve manual handoff, then copy the approved version into Codex. The queue records approval. Clipboard use cannot establish delivery to Codex.

Two completed-to-open transitions for the same dispatch work record produced one brief. A retry in the second workspace produced zero. Approval persisted after a server restart. New evidence invalidated the approval. Both workspace snapshots, including the original dispatch job, matched their signed-in baselines except for the improvement audit and storage revision. The baseline follows normal first-load dashboard initialization. The business memory projection stayed identical. Both signed-in browser rehearsals passed, as did 238 selected tests across business memory, improvements and local file replacement.

## Coverage and rollback

Detection reads structured dispatch work history. The production dispatch writer's coverage of these transitions and authenticated hosted staging remain unverified. Missing or contradictory history yields insufficient evidence to raise this finding. Automatic delivery is disabled. Software changes, merges and deployments have separate authorization.

To close the owner queue in a rehearsal, omit improvementLoopRehearsal and restart the local service. Preserve the workspace snapshot and improvementReviewAudit. For a code rollback, revert the improvement-loop commit on the isolated branch and rerun the existing brain acceptance harness. This retains the independent brain change in 130a98b.

7 December follow-up: each new history entry records its source when known.
Updates inherit the previous source when omitted. Only a transition between two
known, different sources starts a new counting window. The detector validates
workspace membership, status and canonical timestamps throughout retained
history before counting cycles from the latest source change. Legacy unmarked
records use their full history. Unrecorded historical reassignments and
production dispatch history coverage remain unverified.
Updates match prior rows within the workspace. Conflicting duplicate timestamps,
out-of-order observations and explicit non-dispatch sources in the active window
suppress the finding. Exact duplicate deliveries do not add cycles.

Every local FileStore save maintains the dispatch finding snapshot within the
same revision check and file replacement as the work history. The owner queue
can be enabled independently. Ordinary writers can update source records;
the store owns derived briefs and the approval journal.

The snapshot records the workspace, generator version and finding rows. Only
rows regenerated from the same workspace history and generator can be reused.
After a process restart, the first lookup regenerates the rows. Malformed,
legacy or foreign cache entries are rebuilt from retained work records.

For a local rollback, close the improvement queue before reverting the code.
Retain the journal and work history. Keep the older queue closed on these
files: the preceding build expects an unversioned array and can revive a stale
approval after a bare writer restores earlier work history. Resume owner
review with a compatible build. Hosted staging and production dispatch writes
are outside this rehearsal.

Opening or saving a legacy snapshot with an active decision requires fresh
review. Earlier writers could have removed and restored matching evidence
without recording the intervening change. The previous decision stays in the
journal, followed by a system invalidation. Invalidation is bound to the
finding, version and brief digest and uses one timestamp per transaction.

Owner decisions retain the 2,000-event and 2 MiB admission limits. A full
journal can still accept a mandatory invalidation for each active decision.
The reader permits at most 4,000 events and 4 MiB including that reserve.
Subsequent owner decisions return IMPROVEMENT_AUDIT_FULL. There is no automatic
rotation. A corrupt journal is preserved for investigation; it closes review
for that workspace while ordinary dispatch history can still be saved.

The two-workspace Chromium rehearsal drives the actual feedback queue over
HTTP. The test injects synthetic dispatch updates through test-only IPC into
the running server, using its ordinary recordWork and FileStore.save path. It
checks the committed snapshot before opening the browser and the committed
invalidation before refreshing the queue after a restart.

## Inspecting the retained audit during rollback

An operator with access to a local FileStore snapshot can inspect one workspace
with the candidate tools while the older service's improvement queue stays
closed. From the candidate checkout, using Node 22:

```sh
node saas/server/scripts/inspect-improvement-audit.mjs /path/to/state.json WORKSPACE_ID
```

The report gives the total and counts of reviews, approvals, dismissals and
invalidations. These are historical events. A past approval can appear in the
count even after an invalidation. A valid journal has a SHA-256 digest over
its canonical JSON, including event order. Comparing two digests checks
whether journal content changed; it cannot establish who originally wrote
the file. An absent journal has a null digest. A malformed journal or a
workspace mismatch makes the command exit with an error.

The command reads an explicitly named regular file up to 64 MiB and writes
only its report to the terminal. It does not start the service or reconcile
approvals. Keep the authoritative snapshot in place through rollback. To
remove the inspection tool and its additional validation, revert this
increment on the local candidate branch; the preceding lifecycle fix is
`b5fceb2` and uses the same journal format.

On 7 December, the local recovery rehearsal started with one approved brief
in each of two synthetic workspaces. The actual `1517e7f` writer removed
and restored dispatch history in one workspace while its queue was closed.
Both journals retained their original digests during those writes. The first
queue read after recovery appended one invalidation. A fresh process refused
the old approval and required a new review before accepting a new approval.
The untouched workspace kept its original approval and its entire snapshot.

To repeat the rehearsal, run
`node saas/server/tests/improvement-rollback-recovery.mjs` from the candidate
checkout with Git, tar and the predecessor commit available locally. It creates
its own temporary data and verifies the historical Git tree before using it.
