# Marketing memory: paid orders, test orders, and unknown attribution

The local evidence classifier accepts only normalized, already-authenticated
payment and action receipts. A paid order must be an explicit live capture
with a positive amount and exact payment identity. Test orders, conflicting
identities, and unverified observations never count as paid. Repeated identical
observations are deduplicated; an exact committed evidence receipt suppresses
a repeat candidate. A later change in evidence does not invent a second paid
order. The reported counts describe retained evidence, not total sales.

Only an exact workspace, seller, order and transaction match to a verified
action receipt establishes a link. Even then, a link is not causality and cannot
justify increasing a campaign's budget, publishing, or qualifying an experiment
for a learning prior. The existing learning view optionally exposes aggregate
counts, never private payment references. No feed is mounted or authorised for
live use by this local patch. The shared-memory qualification now exercises this
classifier through the signed-in Command Centre in two synthetic workspaces,
including an actual server-process restart. See business-memory-release-candidate.md.
