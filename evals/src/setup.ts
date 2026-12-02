import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  INVENTORY_KINDS,
  LlmConfigError,
  LlmProvider,
  createLoggedClient,
  createMessagesClient,
  loadLlmConfig,
  openEmbedder,
  openInventory,
  type LlmConfig,
  type OpenedInventory,
  type TurnDeps,
} from "@lead-copilot/agent";
import { Agency, EvalCase, Listing, type ChatMessage } from "@lead-copilot/shared";
import { z } from "zod";

/** Shared setup for `pnpm eval` (run.ts) and `pnpm eval --drafter redteam` (redteam.ts). */

/** Fixed date so relative dates in cases ("end of Feb") resolve the same way on every run. */
export const EVAL_TODAY = "2026-12-01";
export const CONCURRENCY = 4;

export const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

export type EvalArgs = {
  provider: LlmProvider | undefined;
  inventory: (typeof INVENTORY_KINDS)[number];
  drafter: "standard" | "redteam";
  /** Also copy the report to evals/reports/<save>.md (and .json). */
  save: string | null;
  /** Rerun failing cases this many extra times to tell consistent failures from intermittent ones. */
  reruns: number;
  /** Red-team only: drafter tiers to pool, e.g. "smart,fast" (default "smart"). */
  redteamTiers: string;
  /** Run the model judge (default). `--no-judge` skips it, for cheap reruns after deterministic changes. */
  judge: boolean;
  filter: string | null;
};

export function parseArgs(argv: string[]): EvalArgs {
  const args = argv.filter((a) => a !== "--");
  const noJudge = args.includes("--no-judge");
  if (noJudge) args.splice(args.indexOf("--no-judge"), 1);
  const take = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const provider = take("--provider");
  const inventory = take("--inventory");
  const drafter = take("--drafter");
  const save = take("--save");
  const reruns = take("--reruns");
  const redteamTiers = take("--redteam-tiers");
  return {
    provider: provider ? LlmProvider.parse(provider) : undefined,
    inventory: z.enum(INVENTORY_KINDS).parse(inventory ?? "mcp"),
    drafter: z.enum(["standard", "redteam"]).parse(drafter ?? "standard"),
    save: save ? z.string().regex(/^[a-z0-9-]+$/, "--save takes a file stem like baseline-m4").parse(save) : null,
    reruns: z.coerce.number().int().min(0).max(5).parse(reruns ?? "2"),
    redteamTiers: redteamTiers ?? "smart",
    judge: !noJudge,
    filter: args[0] ?? null,
  };
}

const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));

export function loadConfig(args: EvalArgs): LlmConfig {
  try {
    return loadLlmConfig(process.env, args.provider ? { provider: args.provider } : {});
  } catch (err) {
    console.error(err instanceof LlmConfigError ? `Config error: ${err.message}` : err);
    process.exit(1);
  }
}

export function loadData() {
  const listings = z.array(Listing).parse(readJson("data/listings.json"));
  const agency = Agency.parse(readJson("data/agency.json"));
  const caseFiles = readdirSync(root("evals/cases")).filter((f) => f.endsWith(".json")).sort();
  const cases = caseFiles.flatMap((f) => z.array(EvalCase).parse(readJson(`evals/cases/${f}`)));
  const dupes = cases.map((c) => c.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dupes.length > 0) throw new Error(`Duplicate case ids: ${dupes.join(", ")}`);
  return { listings, agency, caseFiles, cases, inventory: new Map(listings.map((l) => [l.id, l])) };
}

export async function openDeps(args: EvalArgs, config: LlmConfig, listings: Listing[]): Promise<{ deps: TurnDeps; opened: OpenedInventory; softRanking: string }> {
  let opened: OpenedInventory;
  try {
    opened = await openInventory(args.inventory, {
      listings,
      mcpEntry: root("packages/mcp-inventory/src/stdio.ts"),
      mcpCwd: root("packages/mcp-inventory"),
      databaseUrl: process.env["DATABASE_URL"],
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
  const soft = openEmbedder();
  const deps: TurnDeps = { llm: createLoggedClient(createMessagesClient(config)), config, tools: opened.tools, ...(soft.embedder ? { embedder: soft.embedder } : {}) };
  return { deps, opened, softRanking: soft.status };
}

/** A case's conversation with fixed timestamps on EVAL_TODAY. */
export const messagesFor = (c: EvalCase): ChatMessage[] => c.conversation.map((m, i) => ({ ...m, at: `${EVAL_TODAY}T09:${String(i).padStart(2, "0")}:00Z` }));

export function gitRef(): string {
  try {
    const sha = execSync("git rev-parse --short HEAD", { cwd: root("."), encoding: "utf8" }).trim();
    const dirty = execSync("git status --porcelain", { cwd: root("."), encoding: "utf8" }).trim() !== "";
    return `${sha}${dirty ? " (uncommitted changes)" : ""}`;
  } catch {
    return "unknown commit";
  }
}
