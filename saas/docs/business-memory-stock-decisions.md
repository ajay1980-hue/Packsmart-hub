# Stock and supplier decision rehearsal

This pure decision layer extends existing workspace evidence scoping without
adding another database. It reads trusted normalized source records only.
Owner corrections name an exact predecessor; an expired correction does not
revive the older rule. Competing heads, missing history, stale stock or wrong
workspace cannot produce a reorder recommendation. An explicit completed
supplier commitment stops the due follow-up. Every suggestion carries source
references, a deterministic identity and a review-only boundary.

The samples do not represent Packsmart's actual stock or owner policy. None of
these functions is mounted or connected to live sources. Before using them in
the Command Centre, map an exact owner-authenticated rule and retained stock
record through the existing provider boundary. Verify tenant and SKU identity,
which inventory is physically available rather than virtual, and coverage before
surfacing a recommendation. No purchase, messages or marketing actions allowed
by this module.

## Signed-in fixture

The local test-only server normalizes synthetic stock sources and projects
review-only suggestions into the existing Command Centre. Signed-in owner
scope is derived from the session, never from caller-supplied workspace headers.
Virtual pack allocation is not proof of a low physical count. A stale imported
count is still stale, and a supplier hold does not create a follow-up. Physical
stock under the exact same-unit owner threshold yields a review suggestion, not
an order. The UI sends no actions and does not receive private source identifiers.
The production feed remains unwired.
