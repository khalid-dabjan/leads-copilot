/** Test and eval helpers for other packages: `@lead-copilot/agent/testing`. Never imported by production code. */
export * from "./fake-client.js";
export * from "./fixtures.js";
/** Red-team drafter (D27): evals only. */
export { redteamDraft } from "../redteam.js";
export { DRAFT_REDTEAM_PROMPT_VERSION, buildRedteamDraftSystem } from "../prompts/draft-redteam.js";
