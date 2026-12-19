"use server";

import type { z } from "zod";

import {
  aiUnavailableMessage,
  allowedReplyAmounts,
  buildMatchSuggestionMessage,
  buildMissingDetailsMessage,
  buildReplyDraftMessage,
  MATCH_SUGGESTION_SCHEMA,
  MATCH_SUGGESTION_SYSTEM_PROMPT,
  matchSuggestionRequestSchema,
  MISSING_DETAILS_SCHEMA,
  MISSING_DETAILS_SYSTEM_PROMPT,
  missingDetailsRequestSchema,
  parseMatchSuggestions,
  parseMissingDetails,
  parseReplyDraft,
  REPLY_DRAFT_SCHEMA,
  REPLY_DRAFT_SYSTEM_PROMPT,
  replyChannelFor,
  replyDraftRequestSchema,
  type MatchSuggestion,
  type ReplyChannel,
} from "@/lib/admin/board-ai";
import { askAiForJson } from "@/lib/ai/provider";
import { checkAssistantLimits } from "@/lib/assistant/limits";
import { requireAdmin } from "@/lib/auth";
import { getBusinessDateKey } from "@/lib/business-time";

// These three run only when Melissa taps their button. They read what the Board
// already shows her and return words: nothing is saved, sent or linked here.
// shortcut: calls are not logged, so they count toward the other assistants'
// hourly cap and monthly budget but add no usage of their own (same as feedback
// shaping). Log them if Board helper use grows past a handful a day.

const BAD_INPUT = "I couldn't read that ticket. Close it and open it again.";
const NO_ANSWER = "The helper couldn't answer just now. Try again in a minute.";

type Failure = { ok: false; message: string };

/** requireAdmin + input validation + rate limit + the AI call, shared by all three. */
async function askBoardHelper<Schema extends z.ZodTypeAny>(
  schema: Schema,
  input: unknown,
  build: (data: z.output<Schema>) => { schema: Record<string, unknown>; system: string; user: string },
): Promise<{ ok: true; data: z.output<Schema>; reply: unknown } | Failure> {
  const admin = await requireAdmin();
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, message: BAD_INPUT };
  }

  const limits = await checkAssistantLimits(admin.id);
  if (!limits.ok) {
    return { ok: false, message: limits.message };
  }

  const ai = await askAiForJson(build(parsed.data));
  if (!ai.ok) {
    return { ok: false, message: aiUnavailableMessage(ai.reason) };
  }

  return { ok: true, data: parsed.data, reply: ai.data };
}

export async function checkMissingDetailsAction(input: unknown): Promise<{ ok: true; gaps: string[] } | Failure> {
  const result = await askBoardHelper(missingDetailsRequestSchema, input, (data) => ({
    schema: MISSING_DETAILS_SCHEMA,
    system: MISSING_DETAILS_SYSTEM_PROMPT,
    user: buildMissingDetailsMessage(data, getBusinessDateKey()),
  }));
  if (!result.ok) return result;

  const gaps = parseMissingDetails(result.reply);
  return gaps ? { ok: true, gaps } : { ok: false, message: NO_ANSWER };
}

/** Returns a draft for Melissa to edit. It is never sent from here. */
export async function draftReplyAction(
  input: unknown,
): Promise<{ ok: true; channel: ReplyChannel; message: string } | Failure> {
  const result = await askBoardHelper(replyDraftRequestSchema, input, (data) => ({
    schema: REPLY_DRAFT_SCHEMA,
    system: REPLY_DRAFT_SYSTEM_PROMPT,
    user: buildReplyDraftMessage(data),
  }));
  if (!result.ok) return result;

  const channel = replyChannelFor(result.data.ticket.preferredContact);
  const message = parseReplyDraft(result.reply, channel, allowedReplyAmounts(result.data.ticket));
  return message
    ? { ok: true, channel, message }
    : { ok: false, message: "I couldn't write a safe draft for this one. Your current message is unchanged." };
}

/** Returns up to two likely tickets. Linking stays a separate tap on the existing link action. */
export async function suggestSquareInvoiceMatchAction(
  input: unknown,
): Promise<{ ok: true; matches: MatchSuggestion[] } | Failure> {
  const result = await askBoardHelper(matchSuggestionRequestSchema, input, (data) => ({
    schema: MATCH_SUGGESTION_SCHEMA,
    system: MATCH_SUGGESTION_SYSTEM_PROMPT,
    user: buildMatchSuggestionMessage(data),
  }));
  if (!result.ok) return result;

  const matches = parseMatchSuggestions(
    result.reply,
    result.data.candidates.map((candidate) => candidate.id),
  );
  return matches ? { ok: true, matches } : { ok: false, message: NO_ANSWER };
}
