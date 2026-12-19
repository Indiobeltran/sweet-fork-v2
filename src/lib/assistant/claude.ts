import "server-only";

import Anthropic from "@anthropic-ai/sdk";

const DEFAULT_MODEL = "claude-sonnet-5-5";

/** ANTHROPIC_MODEL overrides the default; anything that is not a Claude model id is ignored. */
export function getAssistantModel() {
  const configured = process.env.ANTHROPIC_MODEL?.trim();
  return configured && /^claude-[a-z0-9.-]+$/.test(configured) ? configured : DEFAULT_MODEL;
}

// Netlify functions stop at ~26s, so one fast attempt beats SDK retries.
const REQUEST_TIMEOUT_MS = 22_000;

export type ClaudeJsonResult =
  | { ok: true; data: unknown; inputTokens: number; model: string; outputTokens: number }
  | { ok: false; reason: "not_configured" | "refused" | "failed"; inputTokens: number; outputTokens: number };

let client: Anthropic | null = null;

function getClient() {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();

  if (!apiKey) {
    return null;
  }

  client ??= new Anthropic({ apiKey, maxRetries: 0, timeout: REQUEST_TIMEOUT_MS });
  return client;
}

/**
 * One structured-output call. The caller must still validate `data`: the schema
 * shapes the reply, the caller's allowlist decides what is allowed.
 */
export type ClaudeImage = { data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" };

export async function askClaudeForJson(input: {
  images?: ClaudeImage[];
  schema: Record<string, unknown>;
  system: string;
  user: string;
}): Promise<ClaudeJsonResult> {
  const anthropic = getClient();

  if (!anthropic) {
    return { ok: false, reason: "not_configured", inputTokens: 0, outputTokens: 0 };
  }

  try {
    // No refusal fallback model: model choice and cost stay predictable.
    const response = await anthropic.messages.create({
      max_tokens: 8000,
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
      model: getAssistantModel(),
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
