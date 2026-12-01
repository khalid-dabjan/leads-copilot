import { z } from "zod";

/**
 * Subset of the WhatsApp Cloud API inbound webhook payload that we use.
 * The console simulator posts this exact shape so the real channel is an adapter swap.
 */
export const WhatsAppInbound = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(
        z.object({
          field: z.literal("messages"),
          value: z.object({
            messaging_product: z.literal("whatsapp"),
            metadata: z.object({
              display_phone_number: z.string(),
              phone_number_id: z.string(),
            }),
            contacts: z
              .array(z.object({ profile: z.object({ name: z.string() }), wa_id: z.string() }))
              .optional(),
            messages: z
              .array(
                z.object({
                  from: z.string(),
                  id: z.string(),
                  timestamp: z.string(),
                  type: z.literal("text"),
                  text: z.object({ body: z.string() }),
                }),
              )
              .optional(),
          }),
        }),
      ),
    }),
  ),
});
export type WhatsAppInbound = z.infer<typeof WhatsAppInbound>;

export interface InboundText {
  waMessageId: string;
  fromE164: string;
  name: string | null;
  body: string;
  at: string;
}

/** Flatten a webhook payload into the text messages it carries. */
export function extractInboundTexts(payload: WhatsAppInbound): InboundText[] {
  const out: InboundText[] = [];
  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      const names = new Map(change.value.contacts?.map((c) => [c.wa_id, c.profile.name]) ?? []);
      for (const m of change.value.messages ?? []) {
        out.push({
          waMessageId: m.id,
          fromE164: `+${m.from}`,
          name: names.get(m.from) ?? null,
          body: m.text.body,
          at: new Date(Number(m.timestamp) * 1000).toISOString(),
        });
      }
    }
  }
  return out;
}
