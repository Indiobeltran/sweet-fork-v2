import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI, type GenerateContentParameters } from "@google/genai";

import {
  buildGeminiGenerateParams,
  DEFAULT_MAX_OUTPUT_TOKENS,
  geminiModelChain,
  parseGeminiResponse,
  pickAiProvider,
  runWithModelFallback,
  type AiJsonRequest,
  type AiJsonResult,
} from "@/lib/ai/core";

// Netlify functions stop at ~26s, so one fast attempt beats SDK retries. The
// Gemini fallback shares this deadline: Hydrogen only gets what Helium left.
// A caller may ask for a shorter deadline, never a longer one.
const REQUEST_TIMEOUT_MS = 22_000;

const callTimeout = (input: AiJsonRequest) => Math.min(input.timeoutMs ?? REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS);

let gemini: { apiKey: string; client: GoogleGenAI } | null = null;
let anthropic: { apiKey: string; client: Anthropic } | null = null;

function getGemini(apiKey: string) {
  if (gemini?.apiKey !== apiKey) {
    gemini = {
      apiKey,
      client: new GoogleGenAI({ apiKey, httpOptions: { retryOptions: { attempts: 1 }, timeout: REQUEST_TIMEOUT_MS } }),
    };
  }
  return gemini.client;
}

function getAnthropic(apiKey: string) {
  if (anthropic?.apiKey !== apiKey) {
    anthropic = { apiKey, client: new Anthropic({ apiKey, maxRetries: 0, timeout: REQUEST_TIMEOUT_MS }) };
  }
  return anthropic.client;
}

async function askGemini(apiKey: string, models: string[], input: AiJsonRequest): Promise<AiJsonResult> {
  const client = getGemini(apiKey);
  const abortSignal = AbortSignal.timeout(callTimeout(input));

  try {
    const { model, result } = await runWithModelFallback(models, (candidate) =>
      // The cast only bridges the SDK's ThinkingLevel enum and core's plain string union.
      client.models.generateContent(buildGeminiGenerateParams(candidate, input, abortSignal) as GenerateContentParameters),
    );

    return parseGeminiResponse(result, model);
  } catch (error) {
    if (error instanceof ApiError) {
      console.error("[assistant] Gemini API error", error.status);
    } else {
      console.error("[assistant] Gemini call failed", error instanceof Error ? error.name : "unknown");
    }

    return { ok: false, reason: "failed", inputTokens: 0, outputTokens: 0 };
  }
}

async function askClaude(apiKey: string, model: string, input: AiJsonRequest): Promise<AiJsonResult> {
  try {
    // No refusal fallback model: model choice and cost stay predictable.
    const response = await getAnthropic(apiKey).messages.create({
      max_tokens: input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      messages: [
        {
          content: [
            ...(input.images ?? []).map((image) => ({
              source: { data: image.data, media_type: image.mediaType, type: "base64" as const },
              type: "image" as const,
            })),
            { text: input.user, type: "text" as const },
          ],
          role: "user",
        },
      ],
      model,
      output_config: {
        effort: "low",
        format: { schema: input.schema, type: "json_schema" },
      },
      system: input.system,
    }, { timeout: callTimeout(input) });
    const inputTokens = response.usage.input_tokens;
    const outputTokens = response.usage.output_tokens;

    if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
      return { ok: false, reason: response.stop_reason === "refusal" ? "refused" : "failed", inputTokens, outputTokens };
    }

    const text = response.content.find((block) => block.type === "text");

    if (!text || text.type !== "text") {
      return { ok: false, reason: "failed", inputTokens, outputTokens };
    }

    return { ok: true, data: JSON.parse(text.text), inputTokens, model: response.model, outputTokens };
  } catch (error) {
    if (error instanceof Anthropic.APIError) {
      console.error("[assistant] Claude API error", error.status, error.name);
    } else {
      console.error("[assistant] Claude call failed", error instanceof Error ? error.name : "unknown");
    }

    return { ok: false, reason: "failed", inputTokens: 0, outputTokens: 0 };
  }
}

/**
 * One structured-output call: Gemini (GEMINI_API_KEY) first, Claude
 * (ANTHROPIC_API_KEY) only when no Gemini key is set. `input.gemini.apiKey`
 * pins the call to that Gemini key instead. The caller must still validate
 * `data`: the schema shapes the reply, the caller's allowlist decides what is
 * allowed.
 */
export async function askAiForJson(input: AiJsonRequest): Promise<AiJsonResult> {
  const models = input.gemini?.models?.filter((model) => /^gemini-[a-z0-9.-]+$/.test(model));
  if (input.gemini && "apiKey" in input.gemini) {
    // A pinned key never falls back to the shared key or to Claude: a blank one means "not configured".
    const pinnedKey = input.gemini.apiKey?.trim();
    if (!pinnedKey) return { ok: false, reason: "not_configured", inputTokens: 0, outputTokens: 0 };
    return askGemini(pinnedKey, models?.length ? models : geminiModelChain(process.env.GEMINI_MODEL), input);
  }

  const choice = pickAiProvider({
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
  });

  if (!choice) {
    return { ok: false, reason: "not_configured", inputTokens: 0, outputTokens: 0 };
  }

  return choice.provider === "gemini"
    ? askGemini(choice.apiKey, models?.length ? models : choice.models, input)
    : askClaude(choice.apiKey, choice.model, input);
}
