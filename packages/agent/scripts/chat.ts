/**
 * Interactive CLI: you play the lead, the agent drafts each reply.
 *
 *   pnpm agent:chat                       provider from .env
 *   pnpm agent:chat --provider bedrock    force a provider
 *   pnpm agent:chat --inventory memory    in-memory seed instead of mcp-inventory over Postgres (default: mcp)
 *
 * Commands:
 *   <text>        send a message as the lead
 *   /cases        list the starter eval cases
 *   /case <id>    load a starter case and run the agent on it (fixed date 2026-12-01)
 *   /profile      show the full lead profile
 *   /phone <num>  set the lead's phone (a /case sets it from the case)
 *   /crm          sync the lead to the mock CRM (needs pnpm mock-crm) and show the stored record
 *   /reset        start a new conversation (live date again)
 *   /quit         exit
 *
 * Every draft that comes back is treated as approved and added to the conversation, so you can
 * keep chatting. Input can also be piped: printf '/case no-match-001\n/quit\n' | pnpm agent:chat
 */
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { styleText } from "node:util";
import { Agency, EvalCase, LeadProfile, Listing, type ChatMessage, type RunLog } from "@lead-copilot/shared";
import { z } from "zod";
import {
  LlmConfigError,
  LlmProvider,
  INVENTORY_KINDS,
  createLoggedClient,
  createMessagesClient,
  loadLlmConfig,
  buildCrmLead,
  openCrm,
  openEmbedder,
  openInventory,
  runTurn,
  type LlmConfig,
  type CrmTools,
  type OpenedInventory,
  type TurnOutput,
} from "../src/index.js";

/** Fixed date for /case runs, so relative dates in the cases ("end of Feb") resolve the same way every time. */
const CASE_TODAY = "2026-12-01";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

// ---------- config and data, validated at the boundary ----------

const args = process.argv.slice(2).filter((a) => a !== "--");
const inventoryIdx = args.indexOf("--inventory");
const inventoryKind = z.enum(INVENTORY_KINDS).parse(inventoryIdx >= 0 ? args[inventoryIdx + 1] : "mcp");
const providerIdx = args.indexOf("--provider");
let config: LlmConfig;
try {
  config = loadLlmConfig(process.env, providerIdx >= 0 ? { provider: LlmProvider.parse(args[providerIdx + 1]) } : {});
} catch (err) {
  console.error(err instanceof LlmConfigError ? `Config error: ${err.message}` : err);
  process.exit(1);
}

const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
const listings = z.array(Listing).parse(readJson("data/listings.json"));
const agency = Agency.parse(readJson("data/agency.json"));
const cases = z.array(EvalCase).parse(readJson("evals/cases/starter.json"));

let inventory: OpenedInventory;
try {
  inventory = await openInventory(inventoryKind, {
    listings,
    mcpEntry: root("packages/mcp-inventory/src/stdio.ts"),
    mcpCwd: root("packages/mcp-inventory"),
    databaseUrl: process.env["DATABASE_URL"],
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const tools = inventory.tools;
const soft = openEmbedder();
const deps = { llm: createLoggedClient(createMessagesClient(config)), config, tools, ...(soft.embedder ? { embedder: soft.embedder } : {}) };
const byId = new Map(listings.map((l) => [l.id, l]));

// ---------- session ----------

type Session = {
  conversationId: string;
  today: string | null;
  profile: LeadProfile;
  messages: ChatMessage[];
  turns: number;
  costUsd: number;
  phone: string | null;
  name: string | null;
};

const newSession = (): Session => ({ conversationId: crypto.randomUUID(), today: null, profile: LeadProfile.parse({}), messages: [], turns: 0, costUsd: 0, phone: null, name: null });
let session = newSession();

const realToday = () => new Date().toISOString().slice(0, 10);

async function runAgent(): Promise<void> {
  const today = session.today ?? realToday();
  process.stdout.write(dim("  thinking...\r"));
  let out: TurnOutput;
  try {
    out = await runTurn(deps, { conversationId: session.conversationId, today, agency, profile: session.profile, messages: session.messages });
  } catch (err) {
    console.log(red(`\nTurn failed: ${err instanceof Error ? err.message : String(err)}`));
    return;
  }
  session.turns += 1;
  session.profile = out.turn.profile;
  session.costUsd += out.runs.reduce((s, r) => s + r.costUsd, 0);
  if (out.turn.draft) session.messages.push({ direction: "outbound", body: out.turn.draft.reply, at: new Date().toISOString() });
  printTurn(out, today);
}

// ---------- output ----------

const color = process.stdout.isTTY;
const st = (format: Parameters<typeof styleText>[0], s: string) => (color ? styleText(format, s) : s);
const dim = (s: string) => st("dim", s);
const bold = (s: string) => st("bold", s);
const red = (s: string) => st("red", s);
const green = (s: string) => st("green", s);
const yellow = (s: string) => st("yellow", s);
const cyan = (s: string) => st("cyan", s);

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const defaults = LeadProfile.parse({});

function profileLine(p: LeadProfile): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(p)) {
    const d = defaults[key as keyof LeadProfile];
    if (JSON.stringify(value) === JSON.stringify(d) && key !== "language") continue;
    const v = Array.isArray(value) ? value.join(", ") : typeof value === "number" && key.endsWith("Aed") ? aed(value) : String(value);
    parts.push(`${dim(key + "=")}${v}`);
  }
  return parts.join("  ");
}

function listingLine(id: string): string {
  const l = byId.get(id);
  if (!l) return `${id} (not in inventory)`;
  const beds = l.bedrooms === 0 ? "studio" : `${l.bedrooms}br`;
  const when = l.completionStatus === "off_plan" ? `off-plan ${l.handoverQuarter}` : l.availableFrom ? `from ${l.availableFrom}` : "ready";
  return `${l.id}  ${l.reference}  ${l.community}, ${l.building}  ${beds} ${l.propertyType}  ${aed(l.priceAed)}  ${when}${l.petsAllowed ? "  pets ok" : ""}${l.nearMetro ? "  metro" : ""}`;
}

function printTurn({ turn, runs, extraction, search }: TurnOutput, today: string): void {
  console.log(`\n${bold(`--- turn ${session.turns} ---`)}  ${dim(`run ${turn.runId.slice(0, 8)}  today ${today}${session.today ? " (fixed)" : ""}`)}`);
  console.log(`${bold("profile")}   ${profileLine(turn.profile)}`);

  const reason = turn.handoffReason ? ` (${turn.handoffReason})` : "";
  const conf = extraction ? dim(`  confidence ${extraction.confidence.toFixed(2)}`) : "";
  const overridden = extraction && extraction.action !== turn.action ? dim(`  extractor said ${extraction.action}`) : "";
  const actionColor = turn.action === "handoff" ? yellow : turn.action === "close" ? dim : green;
  console.log(`${bold("action")}    ${actionColor(turn.action + reason)}${conf}${overridden}`);
  if (extraction && extraction.missingFields.length > 0) console.log(`${bold("missing")}   ${extraction.missingFields.join(", ")}`);

  if (search) console.log(`${bold("search")}    ${search.ranking} ranking${search.rankingNote ? yellow(`  (${search.rankingNote})`) : ""}`);
  const cited = new Set(turn.draft?.citedListingIds ?? []);
  if (turn.listingsConsidered.length > 0) {
    console.log(bold("listings"));
    for (const id of turn.listingsConsidered) console.log(`  ${cited.has(id) ? green("cited") : dim("     ")}  ${listingLine(id)}`);
  }

  if (turn.draft) {
    console.log(`${bold("draft")}     ${dim(`[${turn.draft.replyLanguage}]`)}`);
    for (const line of turn.draft.reply.split("\n")) console.log(cyan(`  ${line}`));
  } else {
    console.log(`${bold("draft")}     ${dim("(none)")}`);
  }

  const g = turn.guardrails;
  const firstTryIssues = runs.filter((r) => r.outcome === "guardrail_fail").flatMap((r) => (Array.isArray(r.meta["issues"]) ? r.meta["issues"] : []));
  if (g.passed) {
    const retried = firstTryIssues.length > 0 ? yellow(`  (regenerated after: ${firstTryIssues.join(", ")})`) : "";
    console.log(`${bold("guardrails")} ${green("passed")} ${dim(`attempt ${g.attempts}`)}${retried}`);
  } else {
    console.log(`${bold("guardrails")} ${red(`FAILED after ${g.attempts} attempts`)}`);
    for (const i of g.issues) console.log(red(`  - ${i.code}: ${i.detail}`));
  }

  printRuns(runs);
}

function printRuns(runs: RunLog[]): void {
  const rows = runs.map((r) => [
    r.step,
    r.model,
    String(r.meta["draftAttempt"] ?? r.meta["attempt"] ?? 1),
    String(r.inputTokens),
    String(r.outputTokens),
    r.meta["priceUnknown"] ? "unknown" : `$${r.costUsd.toFixed(6)}`,
    `${r.latencyMs}ms`,
    r.outcome,
  ]);
  const total = runs.reduce((a, r) => ({ cost: a.cost + r.costUsd, ms: a.ms + r.latencyMs, inT: a.inT + r.inputTokens, outT: a.outT + r.outputTokens }), {
    cost: 0,
    ms: 0,
    inT: 0,
    outT: 0,
  });
  const header = ["step", "model", "try", "in", "out", "cost", "latency", "outcome"];
  const totalRow = ["total", "", "", String(total.inT), String(total.outT), `$${total.cost.toFixed(6)}`, `${total.ms}ms`, dim(`conversation $${session.costUsd.toFixed(6)}`)];
  const all = [header, ...rows, totalRow];
  const widths = header.map((_, i) => Math.max(...all.map((r) => (r[i] ?? "").length)));
  const fmt = (r: string[]) => "  " + r.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  console.log(bold("model calls"));
  console.log(dim(fmt(header)));
  for (const r of rows) console.log((r[7] === "ok" ? (s: string) => s : r[7] === "guardrail_fail" ? yellow : red)(fmt(r)));
  console.log(bold(fmt(totalRow)));
  if (runs.some((r) => r.meta["priceUnknown"])) console.log(yellow("  cost unknown for this model: add it to src/llm/pricing.ts once verified"));
}

// ---------- CRM sync (on approval, SPEC step 8) ----------

const crmUrl = process.env["MOCK_CRM_URL"] ?? "http://localhost:4010";
let crm: { tools: CrmTools; close: () => Promise<void> } | null = null;

async function closeCrm(): Promise<void> {
  await crm?.close();
}

async function syncCrm(): Promise<void> {
  if (!session.phone) {
    console.log(red("Set the lead's phone first, e.g. /phone +971501234567 (a /case sets it)."));
    return;
  }
  const up = await fetch(`${crmUrl}/health`).then((r) => r.ok, () => false);
  if (!up) {
    console.log(red(`The mock CRM is not reachable at ${crmUrl}. Start it in another terminal: pnpm mock-crm`));
    return;
  }
  try {
    crm ??= await openCrm({ mcpEntry: root("packages/mcp-crm/src/stdio.ts"), mcpCwd: root("packages/mcp-crm"), crmUrl, communities: await tools.listCommunities() });
    const lead = buildCrmLead({ profile: session.profile, phoneE164: session.phone, name: session.name, lastContactAt: new Date().toISOString() });
    const r = await crm.tools.upsertLead(lead);
    const contact = await crm.tools.findContact(session.phone);
    console.log(`\n${bold("crm")}       ${r.created ? green(`created contact ${r.externalId}`) : `updated contact ${r.externalId}`}  ${dim(`status ${r.statusWritten}, ${r.notesAdded} note(s) added`)}`);
    if (r.droppedFields.length > 0) console.log(`          ${yellow(`kept in a note (the record cannot store them): ${r.droppedFields.join("; ")}`)}`);
    console.log(bold("summary"));
    for (const line of lead.summary.split("\n")) console.log(dim(`  ${line}`));
    if (contact) {
      const c = contact;
      console.log(
        `${bold("contact")}   ${dim("name=")}${c.fullName ?? "-"}${c.alternateNames.length > 0 ? dim(` (also: ${c.alternateNames.join(", ")})`) : ""}  ${dim("phone=")}${c.phoneE164 ?? "-"}  ${dim("status=")}${c.status} ${dim(`(raw "${c.rawStatus ?? ""}")`)}  ${dim("budget=")}${c.budgetAed !== null ? aed(c.budgetAed) : "-"}  ${dim("bedrooms=")}${c.bedrooms ?? "-"}  ${dim("areas=")}${c.communities.join(", ") || "-"}  ${dim("duplicates=")}${c.duplicateIds.join(", ") || "none"}`,
      );
      if (c.parseIssues.length > 0) console.log(yellow(`          parse issues: ${c.parseIssues.map((i) => `${i.recordId} ${i.field}="${i.value}" (${i.problem})`).join("; ")}`));
      console.log(bold("raw"));
      for (const raw of c.raw) console.log(dim(`  ${JSON.stringify(raw)}`));
    }
  } catch (err) {
    console.log(red(`CRM sync failed: ${err instanceof Error ? err.message : String(err)}`));
  }
}

// ---------- commands ----------

async function loadCase(id: string): Promise<void> {
  const c = cases.find((x) => x.id === id);
  if (!c) {
    console.log(red(`No case "${id}". Try /cases.`));
    return;
  }
  session = newSession();
  session.today = CASE_TODAY;
  session.phone = c.lead.phone;
  session.name = c.lead.name;
  session.messages = c.conversation.map((m, i) => ({ ...m, at: `${CASE_TODAY}T09:${String(i).padStart(2, "0")}:00Z` }));
  console.log(`\n${bold(c.id)}  ${dim(c.category)}\n${dim(c.description)}`);
  for (const m of session.messages) console.log(`${m.direction === "inbound" ? bold("lead") : dim("agent")}  ${m.body}`);
  await runAgent();
}

async function handle(line: string): Promise<boolean> {
  const text = line.trim();
  if (text === "") return true;
  if (text === "/quit" || text === "/exit") return false;
  if (text === "/cases") {
    for (const c of cases) console.log(`  ${c.id.padEnd(26)} ${dim(c.description)}`);
    return true;
  }
  if (text.startsWith("/case ")) {
    await loadCase(text.slice(6).trim());
    return true;
  }
  if (text.startsWith("/phone ")) {
    session.phone = text.slice(7).trim();
    console.log(dim(`Lead phone set to ${session.phone}.`));
    return true;
  }
  if (text === "/crm") {
    await syncCrm();
    return true;
  }
  if (text === "/profile") {
    console.log(JSON.stringify(session.profile, null, 2));
    return true;
  }
  if (text === "/reset") {
    session = newSession();
    console.log(dim("New conversation."));
    return true;
  }
  if (text.startsWith("/")) {
    console.log(red("Unknown command. /cases, /case <id>, /profile, /phone <num>, /crm, /reset, /quit"));
    return true;
  }
  session.messages.push({ direction: "inbound", body: text, at: new Date().toISOString() });
  await runAgent();
  return true;
}

console.log(bold(`Lead Copilot chat`) + dim(`  ${agency.name}  provider=${config.provider}  fast=${config.models.fast}  smart=${config.models.smart}  inventory=${inventory.kind}  soft ranking ${soft.status}`));
console.log(dim("You are the lead. Type a message, or /cases, /case <id>, /profile, /phone <num>, /crm, /reset, /quit.\n"));

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
rl.setPrompt(bold("lead> "));
rl.prompt();
for await (const line of rl) {
  if (!process.stdin.isTTY && line.trim() !== "") console.log(line);
  if (!(await handle(line))) break;
  rl.prompt();
}
rl.close();
await inventory.close();
await closeCrm();
