import type { WhatsAppInbound } from "@lead-copilot/shared";
import type { z } from "zod";

/** The session is gone or never existed: the app sends the user to /login. */
export class AuthError extends Error {
  override name = "AuthError";
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Same-origin fetch (D24): the session cookie goes along, responses are validated with the shared schemas. */
export async function api<T extends z.ZodType>(path: string, schema: T, init: { method?: string; body?: unknown } = {}): Promise<z.infer<T>> {
  const res = await fetch(path, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    ...(init.body !== undefined ? { body: JSON.stringify(init.body), headers: { "content-type": "application/json" } } : {}),
  });
  if (res.status === 401) throw new AuthError("sign in first");
  const json = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) throw new ApiError((json as { error?: string }).error ?? `request failed (${res.status})`, res.status);
  return schema.parse(json);
}

/** A WhatsApp Cloud API webhook payload, exactly as WhatsApp would send it (D7). */
export function whatsappPayload(phone: string, name: string | null, body: string): WhatsAppInbound {
  const from = phone.replace(/^\+/, "");
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "console-simulator",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "97140000000", phone_number_id: "console-simulator" },
              // No profile name known: no contacts block, so the lead stays unnamed (shown by number).
              ...(name ? { contacts: [{ profile: { name }, wa_id: from }] } : {}),
              messages: [{ from, id: `wamid.console.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }],
            },
          },
        ],
      },
    ],
  };
}
