import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const num = (min: number) =>
  optional.transform((v, ctx) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) {
      ctx.addIssue({ code: "custom", message: `expected a number >= ${min}, got "${v}"` });
      return z.NEVER;
    }
    return n;
  });

const Env = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  PORT: num(1),
  AGENCY_ID: optional,
  WHATSAPP_APP_SECRET: optional,
  WHATSAPP_VERIFY_TOKEN: optional,
  DEMO_PASSCODE: optional,
  SESSION_SECRET: optional,
  MOCK_CRM_URL: optional,
  DEMO_DAILY_BUDGET_USD: num(0),
  DEMO_MODE: optional,
});

export type ApiConfig = {
  databaseUrl: string;
  port: number;
  agencyId: string;
  /** HMAC key for X-Hub-Signature-256 on the WhatsApp webhook. */
  whatsappAppSecret: string;
  whatsappVerifyToken: string;
  demoPasscode: string;
  sessionSecret: string;
  mockCrmUrl: string;
  dailyBudgetUsd: number;
  /** DEMO_MODE=1: the seeded demo can be (re)loaded, wiping the agency's conversations (D25). */
  demoMode: boolean;
};

export function loadApiConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const e = Env.parse(env);
  return {
    databaseUrl: e.DATABASE_URL,
    port: e.PORT ?? 4000,
    agencyId: e.AGENCY_ID ?? "agency_dune",
    whatsappAppSecret: e.WHATSAPP_APP_SECRET ?? "dev-whatsapp-secret",
    whatsappVerifyToken: e.WHATSAPP_VERIFY_TOKEN ?? "dev-verify-token",
    demoPasscode: e.DEMO_PASSCODE ?? "change-me",
    sessionSecret: e.SESSION_SECRET ?? "dev-session-secret-change-me",
    mockCrmUrl: e.MOCK_CRM_URL ?? "http://localhost:4010",
    dailyBudgetUsd: e.DEMO_DAILY_BUDGET_USD ?? 2,
    demoMode: e.DEMO_MODE === "1" || e.DEMO_MODE === "true",
  };
}
