/**
 * Agent loop. Pure: conversation in, AgentTurn + RunLog[] out. Side effects go through the
 * injected InventoryTools and LoggedClient; the caller persists RunLogs.
 */
export { runTurn, decideAction, LOW_CONFIDENCE, MAX_DRAFT_ATTEMPTS, type DraftAttemptEvent, type SearchInfo, type TurnDeps, type TurnInput, type TurnOutput } from "./turn.js";
export { extract, type Extraction, type ExtractInput } from "./extract.js";
export { draft, type DraftInput } from "./draft.js";
export { buildSearch, toProfilePatch, type SearchHints } from "./extractor-output.js";
export { mergeProfile, missingFields } from "./profile.js";
export { validateDraft, detectHandoffTrigger, detectScript, type ValidateInput } from "./guardrails/index.js";
export { createInMemoryInventory, passesHardFilters, similarityFor, type ListingEmbedding } from "./tools/in-memory-inventory.js";
export type { InventoryTools } from "./tools/tools.js";
export { createMcpInventory } from "./tools/mcp-inventory.js";
export { callTool, McpToolError, type McpToolCaller } from "./tools/mcp-client.js";
export { connectInMemoryServer, connectStdioServer, type ConnectableServer, type McpConnection } from "./tools/connect.js";
export { openInventory, INVENTORY_KINDS, type InventoryKind, type OpenedInventory } from "./tools/open-inventory.js";
export { createMcpCrm, openCrm, type CrmTools } from "./tools/crm.js";
export { buildCrmLead, summarizeProfile } from "./crm-lead.js";
export { firstNameFromContact, greetingName } from "./contact-name.js";
export { EXTRACT_PROMPT_VERSION } from "./prompts/extract.js";
export { DRAFT_PROMPT_VERSION } from "./prompts/draft.js";
export { judge, type JudgeInput } from "./judge.js";
export { JUDGE_PROMPT_VERSION, buildJudgeUser, type JudgePromptInput } from "./prompts/judge.js";
export { audit, type AuditInput } from "./audit.js";
export { semanticGuard, guardIssues, GUARD_DETAIL_PREFIX, type GuardInput } from "./guard.js";
export { GUARD_PROMPT_VERSION } from "./prompts/guard.js";
export { AUDIT_PROMPT_VERSION } from "./prompts/audit.js";
export * from "./llm/index.js";
export * from "./embeddings/index.js";
