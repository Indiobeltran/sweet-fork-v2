// Pure helpers for the shared AI provider. No SDK, Supabase or Next imports, so
// the node test runner can load this file directly.

export const DEFAULT_GEMINI_MODEL = "gemini-helium";
export const FALLBACK_GEMINI_MODEL = "gemini-4-hydrogen";
export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5";

export type AiImage = { data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" };

/** Gemini thinking: a token budget (0 turns it off where the model allows) or a named level. */
export type GeminiThinking = { budget: number } | { level: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" };

export type AiJsonRequest = {
  images?: AiImage[];
  schema: Record<string, unknown>;
  system: string;
  user: string;
  /** Optional per-call limits. Leaving them out keeps the shared defaults. */
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** Gemini only: a separate key, a model chain, or a thinking setting for this call. */
  gemini?: { apiKey?: string; models?: string[]; thinking?: GeminiThinking; thinkingByModel?: Record<string, GeminiThinking> };
};

export const DEFAULT_MAX_OUTPUT_TOKENS = 8000;

export type AiJsonResult =
  | { ok: true; data: unknown; inputTokens: number; model: string; outputTokens: number }
  | { ok: false; reason: "not_configured" | "refused" | "failed"; inputTokens: number; outputTokens: number };

export type AiEnv = {
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_MODEL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
};

export type AiProviderChoice =
  | { apiKey: string; models: string[]; provider: "gemini" }
  | { apiKey: string; model: string; provider: "anthropic" };

/** GEMINI_MODEL replaces the default first choice; Hydrogen always stays as the fallback. */
export function geminiModelChain(configured?: string) {
  const override = configured?.trim();
  const first = override && /^gemini-[a-z0-9.-]+$/.test(override) ? override : DEFAULT_GEMINI_MODEL;
  return first === FALLBACK_GEMINI_MODEL ? [first] : [first, FALLBACK_GEMINI_MODEL];
}

/** ANTHROPIC_MODEL overrides the default; anything that is not a Claude model id is ignored. */
export function claudeModel(configured?: string) {
  const value = configured?.trim();
  return value && /^claude-[a-z0-9.-]+$/.test(value) ? value : DEFAULT_CLAUDE_MODEL;
}

/** Gemini first, Claude only when GEMINI_API_KEY is unset, null when neither key is set. */
export function pickAiProvider(env: AiEnv): AiProviderChoice | null {
  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (geminiKey) return { apiKey: geminiKey, models: geminiModelChain(env.GEMINI_MODEL), provider: "gemini" };

  const claudeKey = env.ANTHROPIC_API_KEY?.trim();
  if (claudeKey) return { apiKey: claudeKey, model: claudeModel(env.ANTHROPIC_MODEL), provider: "anthropic" };

  return null;
}

/** A model that does not exist, is not offered to this key, or is down right now. */
export function isModelUnavailableError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const status = (error as { status?: unknown }).status;
  const message = String((error as { message?: unknown }).message ?? "");

  if (status === 404 || status === 503) return true;
  return status === 400 && /model/i.test(message) && /not found|not supported|unavailable|does not exist/i.test(message);
}

/** Tries each model in order, moving on only when the model itself is unavailable. */
export async function runWithModelFallback<T>(models: string[], call: (model: string) => Promise<T>) {
  let lastError: unknown = new Error("no models");

  for (const model of models) {
    try {
      return { model, result: await call(model) };
    } catch (error) {
      if (!isModelUnavailableError(error)) throw error;
      lastError = error;
    }
  }

  throw lastError;
}

/**
 * The generateContent parameters for one structured-output call. Shared by the
 * provider and the offline eval script, so a benchmark runs the exact request
 * production sends.
 */
export function buildGeminiGenerateParams(model: string, input: AiJsonRequest, abortSignal?: AbortSignal) {
  // Models differ in which levels they accept (Hydrogen rejects MINIMAL), so a per-model setting wins.
  const thinking = input.gemini?.thinkingByModel?.[model] ?? input.gemini?.thinking;

  return {
    config: {
      abortSignal,
      maxOutputTokens: input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      responseJsonSchema: input.schema,
      responseMimeType: "application/json",
      systemInstruction: input.system,
      ...(thinking
        ? { thinkingConfig: "budget" in thinking ? { thinkingBudget: thinking.budget } : { thinkingLevel: thinking.level } }
        : {}),
    },
    contents: [
      {
        parts: [
          ...(input.images ?? []).map((image) => ({ inlineData: { data: image.data, mimeType: image.mediaType } })),
          { text: input.user },
        ],
        role: "user",
      },
    ],
    model,
  };
}

/** The parts of a Gemini generateContent response this app reads. */
export type GeminiResponseLike = {
  candidates?: Array<{ finishReason?: string }>;
  modelVersion?: string;
  promptFeedback?: { blockReason?: string };
  text?: string;
  usageMetadata?: { candidatesTokenCount?: number; promptTokenCount?: number; thoughtsTokenCount?: number };
};

const GEMINI_REFUSALS = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"]);

export function parseGeminiResponse(response: GeminiResponseLike, requestedModel: string): AiJsonResult {
  const usage = response.usageMetadata ?? {};
  const inputTokens = usage.promptTokenCount ?? 0;
  // Thinking tokens are billed as output, so they count toward the monthly budget.
  const outputTokens = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  const finish = response.candidates?.[0]?.finishReason;

  if (response.promptFeedback?.blockReason || (finish && GEMINI_REFUSALS.has(finish))) {
    return { ok: false, reason: "refused", inputTokens, outputTokens };
  }

  if (finish === "MAX_TOKENS" || !response.text) {
    return { ok: false, reason: "failed", inputTokens, outputTokens };
  }

  try {
    return { ok: true, data: JSON.parse(response.text), inputTokens, model: response.modelVersion || requestedModel, outputTokens };
  } catch {
    return { ok: false, reason: "failed", inputTokens, outputTokens };
  }
}
