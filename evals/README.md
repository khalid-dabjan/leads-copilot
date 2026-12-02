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
pnpm eval              # every case, 4 at a time, today fixed to 2026-12-01
pnpm eval handoff      # only cases whose id contains "handoff"
```

Writes `reports/latest.md` and `reports/latest.json`. Case files are validated strictly (`EvalCase` in `packages/shared`), so a typo in an `expect` key fails the run. `mustAskFor` is a keyword heuristic until the model judge exists.

## Scoring

- **Deterministic**: action, handoff reason, profile fields, cited listing constraints, language detection, guardrails.
- **Model-judged**: `judgeCriteria`, plus a general tone check against the agency tone guide. The judge returns pass or fail with a one-line reason, so failures are readable.

The report (`reports/latest.md`) shows pass rate per category, per check, cost per case, and p95 latency, and lists every failure with the reason.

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

## Notes

Listing ids in cases refer to the deterministic seed in `data/listings.json`. If the generator changes, run `pnpm seed:generate` and fix the ids the cases reference.
