import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildGeminiGenerateParams,
  claudeModel,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_CLAUDE_MODEL,
  geminiModelChain,
  isModelUnavailableError,
  parseGeminiResponse,
  pickAiProvider,
  runWithModelFallback,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} from "./core.ts";

const apiError = (status: number, message = "error") => Object.assign(new Error(message), { status });

describe("provider choice", () => {
  it("uses Gemini first, defaulting to Helium with Hydrogen as the fallback", () => {
    assert.deepEqual(pickAiProvider({ ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: " g " }), {
      apiKey: "g",
      models: ["gemini-helium", "gemini-4-hydrogen"],
      provider: "gemini",
    });
  });

  it("falls back to Claude only when GEMINI_API_KEY is unset or blank", () => {
    assert.deepEqual(pickAiProvider({ ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "  " }), {
      apiKey: "a",
      model: DEFAULT_CLAUDE_MODEL,
      provider: "anthropic",
    });
  });

  it("returns null when neither key is set (not_configured)", () => {
    assert.equal(pickAiProvider({}), null);
  });

  it("lets GEMINI_MODEL replace the first choice and ignores junk", () => {
    assert.deepEqual(geminiModelChain("gemini-custom-1.5"), ["gemini-custom-1.5", "gemini-4-hydrogen"]);
    assert.deepEqual(geminiModelChain("gemini-4-hydrogen"), ["gemini-4-hydrogen"]);
    assert.deepEqual(geminiModelChain("gpt-5; drop table"), ["gemini-helium", "gemini-4-hydrogen"]);
    assert.equal(claudeModel("not-claude"), DEFAULT_CLAUDE_MODEL);
  });
});

describe("Helium -> Hydrogen fallback", () => {
  it("retries on Hydrogen when Helium is not found", async () => {
    const tried: string[] = [];
    const { model, result } = await runWithModelFallback(geminiModelChain(), async (candidate: string) => {
      tried.push(candidate);
      if (candidate === "gemini-helium") throw apiError(404, "models/gemini-helium is not found");
      return "ok";
    });
    assert.deepEqual(tried, ["gemini-helium", "gemini-4-hydrogen"]);
    assert.equal(model, "gemini-4-hydrogen");
    assert.equal(result, "ok");
  });

  it("retries when Helium is unavailable or unsupported", () => {
    assert.equal(isModelUnavailableError(apiError(503)), true);
    assert.equal(isModelUnavailableError(apiError(400, "Model gemini-helium is not supported for generateContent")), true);
  });

  it("does not retry other errors (bad key, bad request, rate limit, timeout)", async () => {
    for (const error of [apiError(401), apiError(400, "Invalid JSON schema"), apiError(429), new Error("AbortError")]) {
      assert.equal(isModelUnavailableError(error), false);
    }

    const tried: string[] = [];
    await assert.rejects(
      runWithModelFallback(geminiModelChain(), async (candidate: string) => {
        tried.push(candidate);
        throw apiError(401);
      }),
    );
    assert.deepEqual(tried, ["gemini-helium"]);
  });

  it("throws the last error when every model is unavailable", async () => {
    await assert.rejects(
      runWithModelFallback(geminiModelChain(), async () => {
        throw apiError(404);
      }),
      { status: 404 },
    );
  });
});

describe("Gemini response parsing", () => {
  const usage = { candidatesTokenCount: 20, promptTokenCount: 100, thoughtsTokenCount: 5 };

  it("returns parsed JSON with tokens and the served model", () => {
    assert.deepEqual(
      parseGeminiResponse(
        { candidates: [{ finishReason: "STOP" }], modelVersion: "gemini-helium-001", text: '{"a":1}', usageMetadata: usage },
        "gemini-helium",
      ),
      { ok: true, data: { a: 1 }, inputTokens: 100, model: "gemini-helium-001", outputTokens: 25 },
    );
  });

  it("maps safety blocks to refused and truncation or bad JSON to failed", () => {
    assert.equal(parseGeminiResponse({ candidates: [{ finishReason: "SAFETY" }] }, "m").ok, false);
    assert.deepEqual(parseGeminiResponse({ promptFeedback: { blockReason: "OTHER" } }, "m"), {
      ok: false,
      reason: "refused",
      inputTokens: 0,
      outputTokens: 0,
    });
    assert.equal(
      (parseGeminiResponse({ candidates: [{ finishReason: "MAX_TOKENS" }], text: '{"a"', usageMetadata: usage }, "m") as { reason: string })
        .reason,
      "failed",
    );
    assert.equal((parseGeminiResponse({ text: "not json" }, "m") as { reason: string }).reason, "failed");
  });
});

describe("gemini request", () => {
  const input = { schema: { type: "object" }, system: "sys", user: "hello" };

  it("keeps today's defaults when no options are passed", () => {
    const params = buildGeminiGenerateParams("gemini-x", input);
    assert.equal(params.model, "gemini-x");
    assert.equal(params.config.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS);
    assert.equal(params.config.responseMimeType, "application/json");
    assert.equal(params.config.systemInstruction, "sys");
    assert.equal("thinkingConfig" in params.config, false);
    assert.deepEqual(params.contents, [{ parts: [{ text: "hello" }], role: "user" }]);
  });

  it("applies a per-call output cap and thinking setting", () => {
    const budget = buildGeminiGenerateParams("gemini-x", { ...input, gemini: { thinking: { budget: 0 } }, maxOutputTokens: 900 });
    assert.equal(budget.config.maxOutputTokens, 900);
    assert.deepEqual(budget.config.thinkingConfig, { thinkingBudget: 0 });

    const level = buildGeminiGenerateParams("gemini-x", { ...input, gemini: { thinking: { level: "LOW" } } });
    assert.deepEqual(level.config.thinkingConfig, { thinkingLevel: "LOW" });
  });

  it("uses a per-model thinking setting before the shared one", () => {
    const gemini = { thinking: { level: "LOW" as const }, thinkingByModel: { "gemini-a": { level: "MINIMAL" as const } } };
    assert.deepEqual(buildGeminiGenerateParams("gemini-a", { ...input, gemini }).config.thinkingConfig, { thinkingLevel: "MINIMAL" });
    assert.deepEqual(buildGeminiGenerateParams("gemini-b", { ...input, gemini }).config.thinkingConfig, { thinkingLevel: "LOW" });
  });
});
