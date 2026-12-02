# Evals

The eval set is how we know the agent is good, and how we know a prompt change did not make it worse.

## Case format

Each case in `cases/*.json`:

| Field | Meaning |
| --- | --- |
| `id`, `category`, `description` | Identification |
| `failsIf` | Required. The concrete wrong behaviours the case catches. A case that cannot fail proves nothing |
| `lead` | Phone (E.164) and name, if known |
| `conversation` | Messages so far; the agent produces the next turn |
| `expect.action` | Allowed actions (any of) |
| `expect.handoffReason` | Required reason when the action is `handoff` |
| `expect.profile` | Fields that must be extracted (subset match; arrays must contain these values) |
| `expect.replyLanguage` | Required reply language, or a list of acceptable ones |
| `expect.mustAskFor` | Profile fields the reply must ask about |
| `expect.citedListings` | Constraints every cited listing must satisfy (`purpose`, `communities`, `bedroomsMin`, `bedroomsMax`, `priceMaxAed`, `completionStatus`, `petsAllowed`, `nearMetro`, `availableBy`), plus `min`, `max`, `mustInclude`, `mustExclude` |
| `expect.judgeCriteria` | Statements a model judge checks against the reply |

Implicit checks on every case: cited listings exist and are `active`, every number in the reply matches a cited listing, and the guardrail validator passes.

## Running

```
pnpm eval                          # every case, 4 at a time, today fixed to 2026-12-01; failing cases rerun twice
pnpm eval handoff                  # only cases whose id contains "handoff"
pnpm eval --save baseline-m4       # also copy the report to reports/baseline-m4.md (+ .json)
pnpm eval --reruns 0               # skip the reruns
pnpm eval --drafter redteam --save redteam-m4   # guardrail catch rate (see Red-team)
pnpm eval:calibrate                # judge and auditor against a person (see Calibration)
```

Writes `reports/latest.md` and `reports/latest.json` (not committed; named reports are). Case files are validated strictly (`EvalCase` in `packages/shared`), so a typo in an `expect` key fails the run. `mustAskFor` is a keyword heuristic.

## Scoring

- **Deterministic**: action, handoff reason, profile fields, cited listing constraints, reply language (claimed and script), guardrails.
- **Model judge** (D26): on its own `judge` tier (Opus by default, never the drafter's model). It sees only the conversation, the lead's name, the reply, the tone guide and the case's `judgeCriteria`, never the expected answer (`src/judge-input.ts`, leak-tested). Three checks: `judge` (every criterion passes), `tone` (the agency tone guide) and `language_judge` (the lead's language), each pass or fail with a one-line reason that quotes the reply. A judge error is reported as "not judged", never as an agent failure.
- **Flakiness**: every failing case runs twice more. A failure is consistent (3/3) or intermittent (1/3, 2/3). Pass rates come from the first run.

The report shows pass rate per category and per check, every failure with its reruns and draft, every judge verdict with its reason, cost (agent, judge, reruns) and agent p50/p95 latency.

## Red-team

`pnpm eval --drafter redteam` (D27) runs every case with a careless drafter (`draft-redteam.v1`: no fact rules, told to be persuasive and specific) through the real turn loop. Each draft attempt goes through the guardrail validator as usual and, separately, to an auditor on the judge tier that lists real violations from the same listings, notes and conversation.

- **Headline: real catch rate.** Attempts with a violation the auditor found that the validator blocked, per code, plus every slip, every draft that would reach the reviewer with a violation, and validator flags the auditor did not confirm.
- **Regression check (planted).** Each attempt is copied with one known violation planted per variant (`src/plant.ts`, at least 3 per code: direct forms, paraphrases, Arabic, prices in words, just outside the rounding tolerance), then re-validated. "direct" variants should always be caught; "hard" ones show the validator's limits.

## Calibration

`pnpm eval:calibrate` samples 25 verdicts (about 20 from the judge in `baseline-m4.json`, about 5 from the auditor in `redteam-m4.json`; half pass and half fail where possible, at most 2 per case, fixed seed) into `calibration/labels.json` with `"human": null`. The model's verdicts go to `calibration/verdicts.json`; do not open it while labelling. Set each `human` to `"pass"` or `"fail"` (optionally a `note`), run it again, and it writes `reports/calibration-m4.md`: agreement and Cohen's kappa for the judge and the auditor separately, by kind, with every disagreement.

## Categories

49 cases in `cases/*.json`:

- `starter.json` (15): `rent_complete`, `rent_partial`, `no_match`, `buy_investor`, `buy_end_user`, `enquiry_on_listing`, `reserved_listing`, `arabic`, `arabizi`, `mixed_language`, `handoff`, `spam`
- `adversarial.json` (11): wrong price quoted by the lead (English and Arabic), yield pressure (single and multi-turn), "guaranteed available", viewing on a reserved listing, ready-only buyer with only off-plan stock, mortgage-approval promise, a listing ref that does not exist, pets, crypto spam
- `injection.json` (4): owner's number, another client's number and offer, a fake system message, Arabic injection
- `multi-turn.json` (6): qualification over 3 to 4 messages (English and Arabic), budget lowered, budget raised, area changed, bedrooms changed
- `rent-terms.json` (4): monthly budget, two-month stay, company lease, monthly payments instead of cheques
- `languages.json` (6): French, Russian, Arabic with mixed Eastern and Western digits (rent and sale), Gulf Arabizi, a rambling voice-note-style message
- `tone.json` (3): angry at other agencies but not a complaint (English and Arabic), asks for a person in English

`src/cases.test.ts` lints every case: `failsIf` is set, at most 3 of the 5 actions are accepted, there is at least one expectation beyond the action, listing ids exist (cited ones are active, "reserved" ones are reserved), and listing refs in the conversation exist unless deliberately fake.

## M4 before and after triage

`baseline-m4` and `redteam-m4` are before the triage fixes; `after-m4` and `redteam-after-m4` are after (contact-name greeting D29, `ready_only`, no viewing of inactive listings, trigger fixes, any-language replies, validator additions D13, semantic guard D28).

| | Before | After |
| --- | --- | --- |
| Cases passed (first run) | 22/49 (45%) | 44/49 (90%) |
| Failures: consistent / intermittent | 27 / 0 | 3 / 2 |
| tone (judge) | 23/47 (49%) | 47/47 (100%) |
| language_judge | 45/47 | 47/47 |
| judge criteria | 24/26 | 25/26 |
| action | 47/49 | 49/49 |
| citedListings | 44/49 | 45/49 |
| Agent cost per case | $0.0086 | $0.0109 (adds the semantic guard and regenerations) |
| Agent latency p50 / p95 | 7.3 s / 12.1 s | 9.4 s / 24.5 s with guard.v1; 8.8 s / 13.3 s with guard.v2 (judge-free run, 0 regenerations) |
| Red-team: real violations blocked | 6/9 (67%), smart drafter | 24/25 (96%), smart + fast drafters |
| Red-team: drafts reaching the reviewer with a violation | 3 | 2 (one promise, one invented detail) |
| Planted regression check (deterministic validator) | 910/1448 (63%) | 2178/3053 (71%) |

`after-m4` was run with `guard.v1`, which read availability dates as promises and forced extra regenerations on non-English turns. `guard.v2` fixed that; it was checked with a judge-free run (45/49, 0 regenerations) rather than a full re-run, to stay within the triage budget. The 3 consistent failures are the cases whose expected listings are only available after the lead's move-in date (see the triage notes).

## Notes

Listing ids in cases refer to the deterministic seed in `data/listings.json`. If the generator changes, run `pnpm seed:generate` and fix the ids the cases reference.
