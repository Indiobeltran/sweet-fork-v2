"use server";

import { aiUnavailableMessage } from "@/lib/admin/board-ai";
import {
  buildOrderFromMessagePrompt,
  ORDER_FROM_MESSAGE_SCHEMA,
  ORDER_FROM_MESSAGE_SYSTEM_PROMPT,
  orderFromMessageRequestSchema,
  parseOrderFromMessage,
  type OrderPrefill,
} from "@/lib/admin/order-from-message";
import { askAiForJson } from "@/lib/ai/provider";
import { checkAssistantLimits } from "@/lib/assistant/limits";
import { requireAdmin } from "@/lib/auth";
import { getBusinessDateKey } from "@/lib/business-time";

// Runs only when Melissa taps "Fill the form". Returns suggested values; nothing is saved here.
export async function fillOrderFromMessageAction(
  input: unknown,
): Promise<{ ok: true; prefill: OrderPrefill } | { ok: false; message: string }> {
  const admin = await requireAdmin();
  const parsed = orderFromMessageRequestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: "Paste a bit more of the message first." };
  }

  const limits = await checkAssistantLimits(admin.id);
  if (!limits.ok) return { ok: false, message: limits.message };

  const today = getBusinessDateKey();
  const ai = await askAiForJson({
    schema: ORDER_FROM_MESSAGE_SCHEMA,
    system: ORDER_FROM_MESSAGE_SYSTEM_PROMPT,
    user: buildOrderFromMessagePrompt(parsed.data.message, today),
  });
  if (!ai.ok) return { ok: false, message: aiUnavailableMessage(ai.reason) };

  const prefill = parseOrderFromMessage(ai.data, parsed.data.message, today);
  return prefill
    ? { ok: true, prefill }
    : { ok: false, message: "I couldn't find order details in that message. You can still fill the form by hand." };
}
