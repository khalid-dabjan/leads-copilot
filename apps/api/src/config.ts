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
  NODE_ENV: optional,
  HOST: optional,
  PORT: num(1),
  AGENCY_ID: optional,
  WHATSAPP_APP_SECRET: optional,
  WHATSAPP_VERIFY_TOKEN: optional,
  DEMO_PASSCODE: optional,
  DEMO_PASSCODE_2: optional,
  SESSION_SECRET: optional,
  MOCK_CRM_URL: optional,
  DEMO_DAILY_BUDGET_USD: num(0),
  DEMO_MODE: optional,
});

export type ApiConfig = {
  databaseUrl: string;
  /** NODE_ENV=production: secure cookies always, and real secrets are required (D30). */
  production: boolean;
  /** Listen address. 127.0.0.1 by default: in production only Nginx on the same host reaches the API. */
  host: string;
  port: number;
  agencyId: string;
  /** HMAC key for X-Hub-Signature-256 on the WhatsApp webhook. */
  whatsappAppSecret: string;
  whatsappVerifyToken: string;
  demoPasscode: string;
  /** Optional second passcode that also opens the login page. */
  demoPasscode2?: string;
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
    production: e.NODE_ENV === "production",
    host: e.HOST ?? "127.0.0.1",
    port: e.PORT ?? 4000,
    agencyId: e.AGENCY_ID ?? "agency_dune",
    whatsappAppSecret: e.WHATSAPP_APP_SECRET ?? "dev-whatsapp-secret",
    whatsappVerifyToken: e.WHATSAPP_VERIFY_TOKEN ?? "dev-verify-token",
    demoPasscode: e.DEMO_PASSCODE ?? "change-me",
    demoPasscode2: e.DEMO_PASSCODE_2,
    sessionSecret: e.SESSION_SECRET ?? "dev-session-secret-change-me",
    mockCrmUrl: e.MOCK_CRM_URL ?? "http://localhost:4010",
    dailyBudgetUsd: e.DEMO_DAILY_BUDGET_USD ?? 2,
    demoMode: e.DEMO_MODE === "1" || e.DEMO_MODE === "true",
  };
}

const DEV_DEFAULTS = new Set(["change-me", "change-me-to-a-long-random-string", "dev-session-secret-change-me", "dev-whatsapp-secret"]);

/** In production, refuse to start with a development default or a short value for any secret. Empty list: fine. */
export function productionProblems(c: ApiConfig): string[] {
  if (!c.production) return [];
  const problems: string[] = [];
  const check = (name: string, value: string, minLength: number) => {
    if (DEV_DEFAULTS.has(value)) problems.push(`${name} is a development default; set a real value in the site's .env`);
    else if (value.length < minLength) problems.push(`${name} is too short (at least ${minLength} characters)`);
  };
  check("SESSION_SECRET", c.sessionSecret, 32);
  check("DEMO_PASSCODE", c.demoPasscode, 8);
  if (c.demoPasscode2 !== undefined) check("DEMO_PASSCODE_2", c.demoPasscode2, 8);
  check("WHATSAPP_APP_SECRET", c.whatsappAppSecret, 16);
  return problems;
}
