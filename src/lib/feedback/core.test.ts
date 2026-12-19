import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildFeedbackShapeMessage,
  deriveTitle,
  guessCategory,
  normalizeSourcePath,
  resolvedAtFor,
  shapeFeedbackRequestSchema,
  submitFeedbackRequestSchema,
  toFeedbackInsert,
  updateFeedbackRequestSchema,
  validateShapedFeedback,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} from "./core.ts";

describe("source path", () => {
  it("keeps same-app admin paths and drops query, hash and trailing slash", () => {
    assert.equal(normalizeSourcePath("/admin/orders/123?tab=notes#x"), "/admin/orders/123");
    assert.equal(normalizeSourcePath("/admin/"), "/admin");
  });

  it("rejects anything outside /admin", () => {
    for (const value of ["https://evil.test/admin", "//evil.test", "/", "/start-order", "/administrator", "/admin/../x", "/admin/<b>", 42, null]) {
      assert.equal(normalizeSourcePath(value), null, String(value));
    }
  });
});

describe("shaped draft validation", () => {
  const reply = {
    category: "bug",
    followups: ["Which order was it?", "  ", "Did it happen on your phone?", "A third one"],
    shaped_summary: " When I tap Save on an order, nothing happens. I want it to save. ",
    source_path: "/admin/orders",
    title: "Save button on orders does nothing",
  };

  it("keeps a good reply, trimmed, with at most two followups", () => {
    assert.deepEqual(validateShapedFeedback(reply, null), {
      category: "bug",
      followups: ["Which order was it?", "Did it happen on your phone?"],
      shapedSummary: "When I tap Save on an order, nothing happens. I want it to save.",
      sourcePath: "/admin/orders",
      title: "Save button on orders does nothing",
    });
  });

  it("falls back to the page she came from when the helper's path is unusable", () => {
    assert.equal(validateShapedFeedback({ ...reply, source_path: "" }, "/admin/calendar")?.sourcePath, "/admin/calendar");
    assert.equal(validateShapedFeedback({ ...reply, source_path: "https://x.test" }, null)?.sourcePath, null);
  });

  it("rejects unknown categories, missing fields and empty titles", () => {
    assert.equal(validateShapedFeedback({ ...reply, category: "rant" }, null), null);
    assert.equal(validateShapedFeedback({ ...reply, title: "   " }, null), null);
    assert.equal(validateShapedFeedback({ title: "x" }, null), null);
    assert.equal(validateShapedFeedback("not json", null), null);
  });

  it("wraps her words in tags and includes answers and the earlier draft", () => {
    const message = buildFeedbackShapeMessage({
      answers: "It was the Smith order",
      draft: { shapedSummary: "Save does nothing", title: "Save broken" },
      raw: "save is broken ugh",
      sourcePath: "/admin/orders",
    });
    assert.match(message, /Page she came from: \/admin\/orders/);
    assert.match(message, /<raw>\nsave is broken ugh\n<\/raw>/);
    assert.match(message, /<answers>\nIt was the Smith order\n<\/answers>/);
    assert.match(message, /<draft>\nSave broken\nSave does nothing\n<\/draft>/);
  });
});

describe("server-side request validation", () => {
  it("rejects a too-short brain dump and cleans control characters", () => {
    assert.equal(shapeFeedbackRequestSchema.safeParse({ raw: " a\u0000 ", sourcePath: "/admin" }).success, false);
    const parsed = shapeFeedbackRequestSchema.parse({ raw: "hello\u0007 there", sourcePath: "/nope" });
    assert.equal(parsed.raw, "hello there");
    assert.equal(parsed.sourcePath, null);
  });

  it("send as-is fills in a title and a guessed category", () => {
    const insert = toFeedbackInsert(
      submitFeedbackRequestSchema.parse({ raw: "The calendar won't load on my phone. It just spins.", sourcePath: "/admin/calendar" }),
    );
    assert.deepEqual(insert, {
      ai_followups: [],
      category: "bug",
      raw_input: "The calendar won't load on my phone. It just spins.",
      shaped_summary: null,
      source_path: "/admin/calendar",
      title: "The calendar won't load on my phone.",
    });
  });

  it("keeps the shaped draft she edited", () => {
    const insert = toFeedbackInsert(
      submitFeedbackRequestSchema.parse({
        category: "idea",
        followups: ["Which screen?"],
        raw: "it would be nice to see tips",
        shapedSummary: "I'd like to see tips on the Reports page.",
        sourcePath: "/admin/reports",
        title: "Show tips on Reports",
      }),
    );
    assert.equal(insert.category, "idea");
    assert.equal(insert.title, "Show tips on Reports");
    assert.deepEqual(insert.ai_followups, ["Which screen?"]);
  });

  it("rejects bad categories, too many followups and malformed triage updates", () => {
    assert.equal(submitFeedbackRequestSchema.safeParse({ category: "rant", raw: "hello there" }).success, false);
    assert.equal(submitFeedbackRequestSchema.safeParse({ followups: ["a", "b", "c"], raw: "hello there" }).success, false);
    assert.equal(updateFeedbackRequestSchema.safeParse({ id: "x", status: "fixed" }).success, false);
    assert.equal(
      updateFeedbackRequestSchema.safeParse({ id: "22222222-2222-4222-8222-222222222222", status: "done" }).success,
      false,
    );
  });

  it("sets resolved_at only for fixed and won't fix", () => {
    const now = new Date("2026-12-19T12:00:00.000Z");
    assert.equal(resolvedAtFor("fixed", now), "2026-12-19T12:00:00.000Z");
    assert.equal(resolvedAtFor("wont_fix", now), "2026-12-19T12:00:00.000Z");
    assert.equal(resolvedAtFor("in_progress", now), null);
  });
});

describe("as-is helpers", () => {
  it("derives a short title from the first sentence", () => {
    assert.equal(deriveTitle("Short one"), "Short one");
    assert.equal(deriveTitle("x".repeat(100)).length, 80);
    assert.equal(deriveTitle("   "), "Feedback");
  });

  it("guesses a category from plain words", () => {
    assert.equal(guessCategory("the save button is broken"), "bug");
    assert.equal(guessCategory("it would be nice to have a dark mode"), "idea");
    assert.equal(guessCategory("how do I add a blackout date?"), "question");
    assert.equal(guessCategory("too many taps to open an order"), "annoyance");
  });
});
