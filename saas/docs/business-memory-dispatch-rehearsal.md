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
