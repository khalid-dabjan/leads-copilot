import { isHttps } from "./proxy.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

/**
 * Demo access (D23): one passcode opens a session cookie, signed with HMAC (SESSION_SECRET), httpOnly,
 * SameSite=Lax, valid 12 hours. No user accounts: this is a demo behind one shared passcode.
 */
export const SESSION_COOKIE = "lc_session";
export const SESSION_HOURS = 12;

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function createSessionToken(secret: string, now = Date.now()): string {
  const payload = b64(JSON.stringify({ exp: now + SESSION_HOURS * 3600_000 }));
  return `${payload}.${sign(secret, payload)}`;
}

export function verifySessionToken(secret: string, token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const expected = Buffer.from(sign(secret, payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { exp?: unknown };
    return typeof exp === "number" && exp > now;
  } catch {
    return false;
  }
}

export function passcodeMatches(expected: string, given: unknown): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(createHmac("sha256", "cmp").update(expected).digest());
  const b = Buffer.from(createHmac("sha256", "cmp").update(given).digest());
  return timingSafeEqual(a, b);
}

/** True when `given` matches any configured passcode. Checks every candidate so timing does not reveal which one matched. */
export function anyPasscodeMatches(expected: (string | undefined)[], given: unknown): boolean {
  let ok = false;
  for (const e of expected) if (e !== undefined && passcodeMatches(e, given)) ok = true;
  return ok;
}

/** Secure always in production (D30); otherwise only when the request came over HTTPS. */
export function startSession(c: Context, secret: string, production = false): void {
  setCookie(c, SESSION_COOKIE, createSessionToken(secret), {
    httpOnly: true,
    sameSite: "Lax",
    secure: production || isHttps(c),
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

export function endSession(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export const hasSession = (c: Context, secret: string) => verifySessionToken(secret, getCookie(c, SESSION_COOKIE));

export function requireSession(secret: string): MiddlewareHandler {
  return async (c, next) => {
    if (!hasSession(c, secret)) return c.json({ error: "sign in first" }, 401);
    await next();
  };
}
