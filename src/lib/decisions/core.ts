// Pure helpers for the Decisions tab. No Supabase or Next imports, so the node
// test runner can load this file directly.
import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

// @ts-expect-error Node's strip-types test runner needs the .ts extension for shared pure helpers.
import { getBusinessDayUtcRange } from "../business-time.ts";

export const DECISION_URGENCIES = ["today", "week", "tidy"] as const;
export type DecisionUrgency = (typeof DECISION_URGENCIES)[number];

export const DEFAULT_DECISION_LIFETIME_MS = 5 * 24 * 60 * 60 * 1000;
export const UNDO_WINDOW_MS = 8_000;

export type DecisionOption = { label: string; letter: string };

// Decided rule: earlier of 5 days from now or the end of the event day in
// Mountain Time. No event date, or an event date already over: 5 days.
export function computeDecisionExpiry(now: Date, eventDate: string | null | undefined) {
  const fiveDays = new Date(now.getTime() + DEFAULT_DECISION_LIFETIME_MS);

  if (!eventDate) {
    return fiveDays;
  }

  const endOfEventDay = new Date(getBusinessDayUtcRange(eventDate).endIso);

  if (endOfEventDay.getTime() <= now.getTime()) {
    return fiveDays;
  }

  return endOfEventDay < fiveDays ? endOfEventDay : fiveDays;
}

// ---------------------------------------------------------------------------
// Secrets and signatures
// ---------------------------------------------------------------------------

export function secretsMatch(expected: string | null | undefined, received: string | null | undefined) {
  const expectedValue = expected?.trim();
  const receivedValue = received?.trim();

  if (!expectedValue || !receivedValue) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedValue, "utf8");
  const receivedBuf = Buffer.from(receivedValue, "utf8");

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, receivedBuf);
}

export function readBearerToken(authorizationHeader: string | null) {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    return null;
  }

  return authorizationHeader.slice(7).trim() || null;
}

// X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the exact raw body>
export function signForkyWebhookBody(rawBody: string, secret: string) {
  return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
}

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

const URGENCY_RANK: Record<DecisionUrgency, number> = { today: 0, week: 1, tidy: 2 };

export function sortOpenDecisions<
  T extends { created_at: string; event_date: string | null; urgency: string },
>(rows: T[]) {
  return [...rows].sort((a, b) => {
    const rankDiff =
      (URGENCY_RANK[a.urgency as DecisionUrgency] ?? 9) - (URGENCY_RANK[b.urgency as DecisionUrgency] ?? 9);

    if (rankDiff !== 0) {
      return rankDiff;
    }

    const aDate = a.event_date ?? "9999-12-31";
    const bDate = b.event_date ?? "9999-12-31";

    return aDate === bDate ? a.created_at.localeCompare(b.created_at) : aDate.localeCompare(bDate);
  });
}

export function parseDecisionOptions(value: unknown): DecisionOption[] {
  const parsed = decisionOptionsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function findPickedOption(options: DecisionOption[], pick: string | null | undefined) {
  const letter = pick?.trim().toUpperCase();
  return letter ? (options.find((option) => option.letter === letter) ?? null) : null;
}

// ---------------------------------------------------------------------------
// Internal API validation
// ---------------------------------------------------------------------------

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const plainText = (max: number) => z.string().trim().min(1).max(max);

export const decisionOptionsSchema = z
  .array(
    z.object({
      label: plainText(80),
      letter: z
        .string()
        .trim()
        .regex(/^[A-Za-z]$/, "One letter")
        .transform((value) => value.toUpperCase()),
    }),
  )
  .max(6)
  .refine((options) => new Set(options.map((option) => option.letter)).size === options.length, {
    message: "Option letters must be unique",
  });

const decisionContentFields = {
  context: plainText(1000).nullish(),
  event_date: dateKey.nullish(),
  expires_at: z.string().datetime({ offset: true }).nullish(),
  options: decisionOptionsSchema,
  question: plainText(500),
  title: plainText(200),
  urgency: z.enum(DECISION_URGENCIES).default("week"),
};

export const createDecisionSchema = z.object({
  ...decisionContentFields,
  allow_note: z.boolean().default(true),
  dedupe_key: plainText(200).nullish(),
  digest_date: dateKey.nullish(),
  digest_number: z.number().int().min(1).max(99).nullish(),
  inquiry_id: z.string().uuid().nullish(),
  is_test: z.boolean().default(false),
  order_id: z.string().uuid().nullish(),
  source: z.enum(["digest", "forky"]).default("forky"),
});

export const createDecisionsRequestSchema = z.object({
  decisions: z.array(createDecisionSchema).min(1).max(25),
});

export const patchDecisionRequestSchema = z
  .object({
    // Mailto quick reply Melissa sent by email; Forky records it here.
    answer: z
      .object({ letter: z.string().trim().max(1).nullish(), note: z.string().trim().max(1000).nullish() })
      .refine((value) => Boolean(value.letter) || Boolean(value.note), { message: "Letter or note required" })
      .optional(),
    cancel: z.literal(true).optional(),
    processed: z.boolean().optional(),
    update: z
      .object({
        context: decisionContentFields.context,
        event_date: decisionContentFields.event_date,
        expires_at: decisionContentFields.expires_at,
        options: decisionContentFields.options.optional(),
        question: decisionContentFields.question.optional(),
        title: decisionContentFields.title.optional(),
        urgency: z.enum(DECISION_URGENCIES).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((value) => [value.answer, value.cancel, value.processed, value.update].filter((item) => item !== undefined).length === 1, {
    message: "Send exactly one of answer, cancel, processed, update",
  });

const booleanParam = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

export const listDecisionsQuerySchema = z.object({
  is_test: booleanParam.optional(),
  kind: z.enum(["question", "correction"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  since: z.string().datetime({ offset: true }).optional(),
  status: z.enum(["open", "answered", "expired", "canceled"]).optional(),
  unprocessed: booleanParam.optional(),
});

export const listSiteChangesQuerySchema = z.object({
  is_test: booleanParam.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  since: z.string().datetime({ offset: true }).optional(),
});

// ---------------------------------------------------------------------------
// Webhook payload: only decision fields, never customer contact details.
// ---------------------------------------------------------------------------

export type ForkyEventName =
  | "decision.answered"
  | "decision.changed"
  | "decision.undone"
  | "correction.created";

export type DecisionPayloadSource = {
  answer_label: string | null;
  answer_letter: string | null;
  answer_note: string | null;
  answered_at: string | null;
  answered_by: string | null;
  answered_via: string | null;
  digest_date: string | null;
  digest_number: number | null;
  id: string;
  inquiry_id: string | null;
  is_test: boolean;
  kind: string;
  options: unknown;
  order_id: string | null;
  question: string;
  source: string;
  status: string;
  title: string;
};

export function buildForkyWebhookPayload(input: {
  answeredByRole: string | null;
  decision: DecisionPayloadSource;
  event: ForkyEventName;
  eventId: string;
  sentAt: Date;
}) {
  const { decision } = input;

  return {
    event: input.event,
    // Stable per event: Forky should ignore an event_id it has already handled.
    event_id: input.eventId,
    sent_at: input.sentAt.toISOString(),
    decision: {
      answer_label: decision.answer_label,
      answer_letter: decision.answer_letter,
      answer_note: decision.answer_note,
      answered_at: decision.answered_at,
      answered_by: decision.answered_by,
      answered_by_role: input.answeredByRole,
      answered_via: decision.answered_via,
      digest_date: decision.digest_date,
      digest_number: decision.digest_number,
      id: decision.id,
      inquiry_id: decision.inquiry_id,
      is_test: decision.is_test,
      kind: decision.kind,
      options: parseDecisionOptions(decision.options),
      order_id: decision.order_id,
      question: decision.question,
      source: decision.source,
      status: decision.status,
      title: decision.title,
    },
  };
}

export function toForkyEventName(event: string, kind: string): ForkyEventName | null {
  if (kind === "correction") {
    return "correction.created";
  }

  if (event === "answered" || event === "changed" || event === "undone") {
    return `decision.${event}`;
  }

  return null;
}

// Maps database exceptions from answer/undo/correction functions to short, calm text.
export function friendlyDecisionError(message: string | undefined) {
  const text = message ?? "";

  if (text.includes("closed")) return "This question is closed. Nothing to do.";
  if (text.includes("cannot undo")) return "Too late to undo. Pick a new answer instead.";
  if (text.includes("answer required")) return "Pick an answer or write a short note.";
  if (text.includes("unknown option")) return "That answer isn't on this question anymore.";
  if (text.includes("not found")) return "We couldn't find that question.";
  if (text.includes("not allowed")) return "Please sign in again.";
  if (text.includes("too long")) return "That note is too long. Please shorten it.";

  return "That didn't save. Please try again.";
}
