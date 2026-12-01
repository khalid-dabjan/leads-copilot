/**
 * Agent loop (M1). Pure: conversation in, AgentTurn + RunLog[] out.
 *
 * Planned modules:
 * - llm/            provider config + client factory (done), logging wrapper + pricing (M1)
 * - extract.ts      fast model: conversation + profile -> ExtractionResult
 * - draft.ts        smart model: profile + action + ListingCard[] -> DraftResult
 * - guardrails.ts   deterministic checks on DraftResult (see docs/SPEC.md)
 * - turn.ts         orchestrates one turn, one regeneration on guardrail failure, then handoff
 * - prompts/        versioned prompt builders
 */
export {};
