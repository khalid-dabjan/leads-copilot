import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createInMemoryInventory, createLoggedClient, type MessagesClient, type runTurn } from "@lead-copilot/agent";
import { TEST_TODAY, extractorOutput, fakeMessage, testConfig } from "@lead-copilot/agent/testing";
import { Listing, type DraftResult, type ExtractorOutput, type WhatsAppInbound } from "@lead-copilot/shared";
import { z } from "zod";
import { createApp, type AppDeps } from "../src/app.js";
import { loadApiConfig } from "../src/config.js";
import { connectDb, type Db } from "../src/db.js";
import { createEventBus, type ApiEvent } from "../src/events.js";
import { signWebhook } from "../src/routes/webhook.js";
import { createTurnRunner, type RunnerDeps } from "../src/turns/runner.js";

export const listings = z.array(Listing).parse(JSON.parse(readFileSync(fileURLToPath(new URL("../../../data/listings.json", import.meta.url)), "utf8")));
export const AGENCY = { name: "Dune & Co. Properties", toneGuide: "Warm, concise and professional." };

type Params = { system?: unknown; messages: unknown[] };
export type Llm = { handler: (p: Params) => string | Promise<string>; calls: { kind: "extract" | "draft"; params: Params }[] };

/** A scripted model: extract calls get `extract`, draft calls get `draft`; both can be async (gates). */
export function scriptedLlm(opts: { extract?: (p: Params, n: number) => Partial<ExtractorOutput> | Promise<Partial<ExtractorOutput>> | string; draft?: (p: Params, n: number) => DraftResult | string | Promise<DraftResult | string> } = {}) {
  const calls: Llm["calls"] = [];
  let e = 0;
  let d = 0;
  const client = {
    messages: {
      create: async (params: Params & { model: string }) => {
        const isExtract = String(params.system).startsWith("You read WhatsApp conversations");
        calls.push({ kind: isExtract ? "extract" : "draft", params });
        if (isExtract) {
          const out = await (opts.extract ?? (() => ({ action: "ask", intent: "rent" })))(params, ++e);
          return fakeMessage(params.model, typeof out === "string" ? out : JSON.stringify(extractorOutput(out)));
        }
        const out = await (opts.draft ?? (() => ({ reply: "Hi! How many bedrooms do you need, and what is your budget?", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] })))(params, ++d);
        return fakeMessage(params.model, typeof out === "string" ? out : JSON.stringify(out));
      },
    },
  } as unknown as MessagesClient;
  return { client, calls };
}

export type Harness = {
  sql: Db;
  deps: AppDeps;
  app: ReturnType<typeof createApp>;
  events: ApiEvent[];
  close: () => Promise<void>;
};

export function harness(url: string, client: MessagesClient, extra: Partial<RunnerDeps> = {}, sql = connectDb(url, { max: 5 })): Harness {
  const config = loadApiConfig({ DATABASE_URL: url, WHATSAPP_APP_SECRET: "test-secret" });
  const bus = createEventBus();
  const events: ApiEvent[] = [];
  bus.subscribe((e) => events.push(e));
  const runner = createTurnRunner({
    sql,
    bus,
    agencyId: config.agencyId,
    agency: AGENCY,
    turn: { llm: createLoggedClient(client), config: testConfig, tools: createInMemoryInventory(listings) },
    today: () => TEST_TODAY,
    ...extra,
  });
  const deps: AppDeps = { config, sql, bus, runner };
  return { sql, deps, app: createApp(deps), events, close: async () => (await runner.idle(), await sql.end({ timeout: 2 })) };
}

let seq = 0;
/** A WhatsApp Cloud API payload with one text message. */
export function waPayload(phone: string, body: string, opts: { name?: string; id?: string; at?: Date } = {}): WhatsAppInbound {
  const from = phone.replace(/^\+/, "");
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-test",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "97140000000", phone_number_id: "pnid-test" },
              contacts: [{ profile: { name: opts.name ?? "Test Lead" }, wa_id: from }],
              messages: [{ from, id: opts.id ?? `wamid.test.${Date.now()}.${++seq}`, timestamp: String(Math.floor((opts.at ?? new Date()).getTime() / 1000)), type: "text", text: { body } }],
            },
          },
        ],
      },
    ],
  };
}

export async function postWebhook(app: Harness["app"], payload: unknown, opts: { secret?: string | null } = {}) {
  const raw = JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.secret !== null) headers["x-hub-signature-256"] = signWebhook(opts.secret ?? "test-secret", raw);
  const res = await app.request("/webhooks/whatsapp", { method: "POST", body: raw, headers });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

export async function resetDb(sql: Db) {
  await sql`TRUNCATE conversations CASCADE`;
  await sql`DELETE FROM agent_runs`;
}

/** A promise you resolve from outside: holds a scripted model call until the test says go. */
export function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { open, opened };
}

export type { runTurn };
