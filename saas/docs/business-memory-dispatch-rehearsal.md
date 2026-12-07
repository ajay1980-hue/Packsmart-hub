# Business memory: first dispatch rehearsal

The local rehearsal retains a source-backed promise, owner and due date,
records the current paid booking, and only closes the dispatch when a normalized
carrier handover fact matches that booking and order. No email text or purchase
receipt counts as proof. The Command Centre renders this read model only when
the dashboard provides it. Acknowledging due-soon and overdue prompts is durable,
but this slice does not send reminders or attach live data.

The local test server accepts a fixture read model only in test mode, with a local
file store and background workers disabled. It shows a read-only projection to
the exact signed-in owner workspace on loopback; no internal booking, prompt or
proof keys are exposed. The real Chromium harness verifies separate owners,
signed-out protection, process/server recreation with preserved data, and removal
only after the current label's matching scan. This does not wire up the production
store or live carrier events. No reminder delivery or customer contact is enabled.

Next gate: map owner decisions, connector facts and uncertain observations into
a shared workspace-scoped record. Specify conflict, supersession, expiry and
authorization rules first and exercise them against a second business use case.
Use a controlled environment before introducing any live data or notifications.

Extension lanes: inventory risk and buying follow-ups; then a marketing experiment
log (hypothesis, channel, spend, honest attribution and verified paid outcome).
Keep source facts, commitments and suggestions distinct. Don't store personal
details or secrets just because an integration exposes them, and keep test
orders out of campaign learning. Published content or extra spend needs its
applicable approval.

## Checking a disputed handover in the shared business memory

In the local Command Centre, the dispatch owner keeps the due date from the
original commitment. If a scan for that job names an unexplained booking, or
if its timing conflicts with the current booking, the owner gets a check with
the commitment, booking and scan as evidence. A scan identified as belonging
to a superseded booking cannot close the current job. Reviewing a check
acknowledges the evidence shown. A material change to that evidence requires
fresh review.

When the carrier read and the handover record describe the same problem for
the same booking, the owner sees one dispatch check with both sources.
Independent source problems and the evidence reconciliation review remain
visible. For example, a missing scan and a disputed payment still need two
different checks.

For a normalized carrier receipt, the booking time is part of the match.
Correcting it can reopen a dispatch even when the booking ID is unchanged and
the scan occurred after both the old and corrected booking times. Completion
requires a matching receipt for the corrected booking. If a booking is
replaced and later reinstated with its original details, the carrier event
must be at or after reinstatement. Reading the original scan again leaves
dispatch open. The completed card shows when the carrier event occurred and
when the receipt was observed. For
older records that only carry a local observation time, it shows which times
are available.

This change reads the existing workspace journal. To roll back the local
candidate, revert the dispatch projection, display and associated tests
together to their behaviour at `5abb1d6`; retain the journal and audit
history. That earlier projector can show completion against a subsequently
corrected booking. Check the booking evidence manually if using that version.
