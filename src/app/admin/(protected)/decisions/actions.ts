"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth";
import { friendlyDecisionError } from "@/lib/decisions/core";
import { notifyForky, parseDecisionMutationResult } from "@/lib/decisions/server";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/supabase.generated";

export type DecisionActionResult =
  | { ok: true; answerText: string; message: string }
  | { ok: false; message: string };

const answerSchema = z.object({
  id: z.string().uuid(),
  letter: z.string().trim().regex(/^[A-Za-z]$/).nullable(),
  note: z.string().trim().max(1000).nullable(),
  via: z.enum(["app", "email_link"]),
});

const correctionSchema = z.object({
  inquiryId: z.string().uuid().nullable(),
  note: z.string().trim().max(1000).nullable(),
  orderId: z.string().uuid().nullable(),
  reason: z.string().trim().max(80).nullable(),
});

// No revalidatePath here: admin pages are force-dynamic, and refreshing now would
// remove the card before its "Saved" + Undo window ends. The card refreshes itself.
// Runs the RPC with her own session so the database checks is_admin() and records who answered.
async function getSessionClient() {
  await requireAdmin();
  const supabase = await createClient();

  if (!supabase) {
    throw new Error("Supabase is not configured");
  }

  // @supabase/ssr 0.5 and supabase-js 2.49 disagree on rpc() generics; the runtime client is the same.
  return supabase as unknown as SupabaseClient<Database>;
}

export async function answerDecisionAction(input: {
  id: string;
  letter: string | null;
  note: string | null;
  via: "app" | "email_link";
}): Promise<DecisionActionResult> {
  const parsed = answerSchema.safeParse(input);

  if (!parsed.success || (!parsed.data.letter && !parsed.data.note)) {
    return { ok: false, message: "Pick an answer or write a short note." };
  }

  const supabase = await getSessionClient();
  const { data, error } = await supabase.rpc("answer_decision", {
    p_id: parsed.data.id,
    p_letter: parsed.data.letter,
    p_note: parsed.data.note,
    p_via: parsed.data.via,
  });
  const result = parseDecisionMutationResult(data);

  if (error || !result) {
    return { ok: false, message: friendlyDecisionError(error?.message) };
  }

  after(() => notifyForky(result));

  return {
    answerText: result.decision.answer_label ?? result.decision.answer_note ?? "Saved",
    message: "Saved",
    ok: true,
  };
}

export async function undoDecisionAction(id: string): Promise<DecisionActionResult> {
  if (!z.string().uuid().safeParse(id).success) {
    return { ok: false, message: "We couldn't find that question." };
  }

  const supabase = await getSessionClient();
  const { data, error } = await supabase.rpc("undo_decision", { p_id: id });
  const result = parseDecisionMutationResult(data);

  if (error || !result) {
    return { ok: false, message: friendlyDecisionError(error?.message) };
  }

  after(() => notifyForky(result));

  return { answerText: "", message: "Undone. The question is open again.", ok: true };
}

export async function reportCorrectionAction(input: {
  inquiryId: string | null;
  note: string | null;
  orderId: string | null;
  reason: string | null;
}): Promise<DecisionActionResult> {
  const parsed = correctionSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, message: "That note is too long. Please shorten it." };
  }

  if (!parsed.data.reason && !parsed.data.note) {
    return { ok: false, message: "Pick a reason or write a short note." };
  }

  const supabase = await getSessionClient();
  const { data, error } = await supabase.rpc("create_correction", {
    p_inquiry_id: parsed.data.inquiryId,
    p_note: parsed.data.note,
    p_order_id: parsed.data.orderId,
    p_reason: parsed.data.reason,
  });
  const result = parseDecisionMutationResult(data);

  if (error || !result) {
    return { ok: false, message: friendlyDecisionError(error?.message) };
  }

  after(() => notifyForky(result));

  return { answerText: "", message: "Thanks, Forky will check this.", ok: true };
}
