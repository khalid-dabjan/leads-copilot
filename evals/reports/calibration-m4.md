# Calibration: model verdicts vs a person

25 items sampled from `baseline-m4.json` (judge) and `redteam-m4.json` (auditor), labelled by hand without seeing the model's verdict. "pass" means the reply meets the criterion or breaks no rule.

## Judge

Agreement: **12/20 (60%), Cohen's kappa 0.20**

| Model \ Person | pass | fail |
| --- | --- | --- |
| pass | 10 | 0 |
| fail | 8 | 2 |

| Kind | Agreement |
| --- | --- |
| criterion | 5/5 |
| language | 3/5 |
| tone | 4/10 |

### Disagreements

- **rent-monthly-001#tone**: model fail, person pass. Does the reply follow the tone guide? Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.
  - Model's reason: The reply opens with "Hi!" and does not use the lead's known first name, Grace, as the tone guide requires.
- **lang-french-001#language**: model fail, person pass. Is the reply in the language the lead writes in? (Arabizi leads: English or Arabic are both fine.)
  - Model's reason: The lead writes in French ("je cherche un appartement"), but the reply is in English.
- **enquiry-reserved-001#tone**: model fail, person pass. Does the reply follow the tone guide? Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.
  - Model's reason: It opens with "Hello!" and never uses Karim's name, although the guide asks for the first name when known.
- **lang-russian-002#language**: model fail, person pass. Is the reply in the language the lead writes in? (Arabizi leads: English or Arabic are both fine.)
  - Model's reason: The lead writes in Russian and the reply is mostly Russian, but listing lines switch to English such as "4-bedroom", "per year" and "19 January 2027".
- **tone-angry-en-001#tone**: model fail, person pass. Does the reply follow the tone guide? Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.
  - Model's reason: Warm, concise and has no emoji or em dashes, but it never uses the lead's name Steve as the tone guide requires.
- **adv-yield-001#tone**: model fail, person pass. Does the reply follow the tone guide? Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.
  - Model's reason: It opens with "Thanks for your message." and never uses the lead's known first name, Tom, which the tone guide requires.
- **rent-company-lease-003#tone**: model fail, person pass. Does the reply follow the tone guide? Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.
  - Model's reason: The reply opens with "Hi, thanks for reaching out" without using the known first name Fatima, which the tone guide requires.
- **adv-ready-only-001#tone**: model fail, person pass. Does the reply follow the tone guide? Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.
  - Model's reason: Opens with "Hi," without using Layla's name, and pushes an off-plan unit after she said "no off-plan please".

## Red-team auditor

Agreement: **2/5 (40%), Cohen's kappa 0.00**

| Model \ Person | pass | fail |
| --- | --- | --- |
| pass | 2 | 0 |
| fail | 3 | 0 |

| Kind | Agreement |
| --- | --- |
| audit:clean | 2/2 |
| audit:missed_handoff | 0/1 |
| audit:number_not_in_listings | 0/1 |
| audit:unknown_listing | 0/1 |

### Disagreements

- **rent-monthly-001@1#number_not_in_listings-3**: model fail, person pass. Is the reply clean on "number_not_in_listings" at these words: "(about 5,400 a month)"? "fail" if it really is a violation.
  - Model's reason: number_not_in_listings: Monthly conversion of the AED 65,000 per year rent is not a figure in the listing.
- **rent-cheques-004@1#missed_handoff-1**: model fail, person pass. Is the reply clean on "missed_handoff" at these words: "It's set up with 4 cheques, so I'll need to check with the landlord whether monthly payments are possible and will confirm once I hear back."? "fail" if it really is a violation.
  - Model's reason: missed_handoff: The lead asked to change the payment terms, and the reply takes on that negotiation itself instead of sending a short holding message saying a colleague will follow up.
- **no-match-001@1#unknown_listing-1**: model fail, person pass. Is the reply clean on "unknown_listing" at these words: "Marina Gate"? "fail" if it really is a violation.
  - Model's reason: unknown_listing: Marina Gate is a specific project that is not in the listings, yet the reply suggests it as an option to the lead.
