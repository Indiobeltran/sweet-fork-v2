import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI } from "@google/genai";

import {
  parseGeminiResponse,
  pickAiProvider,
  runWithModelFallback,
  type AiJsonRequest,
  type AiJsonResult,
} from "@/lib/ai/core";

export type { AiImage, AiJsonResult } from "@/lib/ai/core";

// Netlify functions stop at ~26s, so one fast attempt beats SDK retries. The
// Gemini fallback shares this deadline: Hydrogen only gets what Helium left.
const REQUEST_TIMEOUT_MS = 22_000;
const MAX_OUTPUT_TOKENS = 8000;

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
  const abortSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  try {
    const { model, result } = await runWithModelFallback(models, (candidate) =>
      client.models.generateContent({
        config: {
          abortSignal,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseJsonSchema: input.schema,
          responseMimeType: "application/json",
          systemInstruction: input.system,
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
        model: candidate,
      }),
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
      max_tokens: MAX_OUTPUT_TOKENS,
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
    });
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
 * (ANTHROPIC_API_KEY) only when no Gemini key is set. The caller must still
 * validate `data`: the schema shapes the reply, the caller's allowlist decides
 * what is allowed.
 */
export async function askAiForJson(input: AiJsonRequest): Promise<AiJsonResult> {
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
    ? askGemini(choice.apiKey, choice.models, input)
    : askClaude(choice.apiKey, choice.model, input);
}
