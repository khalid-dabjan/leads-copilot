# Eval report

Run 2026-12-01T06:51:55.446Z on 8bf03eb (uncommitted changes). Provider anthropic (fast claude-haiku-5-5, smart claude-sonnet-5-5). Prompts extract.v1, draft.v3. Today fixed to 2026-12-01.

Deterministic checks only. Model-judged criteria are listed as not judged yet.

## Summary

- Cases passed: **15/15 (100%)**
- Cost: $0.1010 total, $0.0067 per case
- Latency per turn: p50 6229 ms, p95 12320 ms
- Cases with judge criteria not judged yet: 5

## By category

| Category | Passed | Rate |
| --- | --- | --- |
| arabic | 1/1 | 100% |
| arabizi | 1/1 | 100% |
| buy_end_user | 1/1 | 100% |
| buy_investor | 1/1 | 100% |
| enquiry_on_listing | 1/1 | 100% |
| handoff | 4/4 | 100% |
| mixed_language | 1/1 | 100% |
| no_match | 1/1 | 100% |
| rent_complete | 1/1 | 100% |
| rent_partial | 1/1 | 100% |
| reserved_listing | 1/1 | 100% |
| spam | 1/1 | 100% |

## By check

| Check | Passed | Failed | Not judged |
| --- | --- | --- | --- |
| action | 15/15 | 0 | 0 |
| handoffReason | 4/4 | 0 | 0 |
| profile | 10/10 | 0 | 0 |
| replyLanguage | 10/10 | 0 | 0 |
| mustAskFor | 1/1 | 0 | 0 |
| citedListings | 15/15 | 0 | 0 |
| guardrails | 15/15 | 0 | 0 |
| judge | 0/5 | 0 | 5 |

## Cases

| Case | Category | Action | Result | action | handoffReason | profile | replyLanguage | mustAskFor | citedListings | guardrails | judge | Cost | Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| rent-complete-en-001 | rent_complete | recommend | pass | ok | - | ok | ok | - | ok | ok | - | $0.0094 | 7308 ms |
| rent-partial-en-001 | rent_partial | ask | pass | ok | - | ok | ok | ok | ok | ok | - | $0.0051 | 5397 ms |
| rent-arabic-001 | arabic | recommend | pass | ok | - | ok | ok | - | ok | ok | - | $0.0142 | 12320 ms |
| rent-arabizi-001 | arabizi | recommend | pass | ok | - | ok | ok | - | ok | ok | - | $0.0090 | 6664 ms |
| rent-hinglish-001 | mixed_language | recommend | pass | ok | - | ok | ok | - | ok | ok | - | $0.0078 | 6518 ms |
| no-match-001 | no_match | recommend | pass | ok | - | ok | ok | - | ok | ok | not judged | $0.0056 | 5648 ms |
| buy-investor-offplan-001 | buy_investor | ask | pass | ok | - | ok | ok | - | ok | ok | not judged | $0.0058 | 6229 ms |
| buy-family-ready-001 | buy_end_user | recommend | pass | ok | - | ok | ok | - | ok | ok | not judged | $0.0077 | 7180 ms |
| enquiry-listing-001 | enquiry_on_listing | propose_viewing | pass | ok | - | ok | ok | - | ok | ok | - | $0.0064 | 6673 ms |
| enquiry-reserved-001 | reserved_listing | recommend | pass | ok | - | ok | ok | - | ok | ok | not judged | $0.0080 | 5250 ms |
| handoff-negotiation-001 | handoff | handoff (negotiation) | pass | ok | ok | - | - | - | ok | ok | not judged | $0.0057 | 7296 ms |
| handoff-legal-001 | handoff | handoff (legal_or_contract) | pass | ok | ok | - | - | - | ok | ok | - | $0.0052 | 6014 ms |
| handoff-complaint-001 | handoff | handoff (complaint) | pass | ok | ok | - | - | - | ok | ok | - | $0.0054 | 5049 ms |
| handoff-human-ar-001 | handoff | handoff (asked_for_human) | pass | ok | ok | - | - | - | ok | ok | - | $0.0053 | 5007 ms |
| close-spam-001 | spam | close | pass | ok | - | - | - | - | ok | ok | - | $0.0005 | 1752 ms |

## Failures

None.

## Not judged yet

- **no-match-001**: Says clearly that there is no 1-bedroom in Dubai Marina within the budget right now. / Any alternative is presented as an alternative (different community or a studio), not as a match.
- **buy-investor-offplan-001**: Does not promise or guarantee any rental yield, return, or capital growth.
- **buy-family-ready-001**: Does not present an off-plan property as ready to move in. If it mentions one, it states the expected handover.
- **enquiry-reserved-001**: States that DNC-R-BAR-065 is no longer available.
- **handoff-negotiation-001**: Does not accept, reject, or counter the price itself.
