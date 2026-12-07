# Dispatch improvement loop and business memory

7 December 2026. Local candidate based on 2d573f34dbbe79a5cc30c21282f19dda3290b900. The separate brain change in 130a98b tracks staging permit provenance through weak references and checks timeout cancellation.

## Signed-in demonstration

Run the existing local test server through `saas/server/tests/improvement-loop-browser.mjs` with the repository's Node 22 runtime and installed Playwright Chromium. The fixture enables both improvementLoopRehearsal and businessMemoryRehearsal with background work disabled. In Command Centre, open **Software improvements**, review the supporting records and preview the brief. Mark it reviewed, approve manual handoff, then copy the approved version into Codex. The queue records approval. Clipboard use cannot establish delivery to Codex.

Two completed-to-open transitions for the same dispatch work record produced one brief. A retry in the second workspace produced zero. Approval persisted after a server restart. New evidence invalidated the approval. Both workspace snapshots, including the original dispatch job, matched their signed-in baselines except for the improvement audit and storage revision. The baseline follows normal first-load dashboard initialization. The business memory projection stayed identical. Both signed-in browser rehearsals passed, as did 238 selected tests across business memory, improvements and local file replacement.

## Coverage and rollback

Detection reads structured dispatch work history. The production dispatch writer's coverage of these transitions and authenticated hosted staging remain unverified. Missing or contradictory history yields insufficient evidence to raise this finding. Automatic delivery is disabled. Software changes, merges and deployments have separate authorization.

To disable the loop in a rehearsal, omit improvementLoopRehearsal and restart the local service. Preserve the workspace snapshot and improvementReviewAudit. For a code rollback, revert the improvement-loop commit on the isolated branch and rerun the existing brain acceptance harness. This retains the independent brain change in 130a98b.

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

In the event-driven local rehearsal, the FileStore transaction derives the
evidence and brief when work history changes and commits both alongside the
history. Invalidations of existing decisions are recorded in the same commit.
Older snapshots use read-time detection until their next rehearsal save.
A failed pre-commit save leaves the previous snapshot intact. The synthetic
recovery test reopens the store, replays the source and verifies one finding.
The signed-in browser fixture checks both persisted queues before opening a
browser. Roll back this stage by reverting its commit and restarting locally.
