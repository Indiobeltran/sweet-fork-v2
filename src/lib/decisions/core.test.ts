import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildForkyWebhookPayload,
  computeDecisionExpiry,
  createDecisionsRequestSchema,
  findPickedOption,
  listDecisionsQuerySchema,
  patchDecisionRequestSchema,
  readBearerToken,
  secretsMatch,
  signForkyWebhookBody,
  sortOpenDecisions,
  toForkyEventName,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} from "./core.ts";

const DAY = 24 * 60 * 60 * 1000;

describe("decision expiry", () => {
  const now = new Date("2026-12-18T16:00:00.000Z"); // Fri Dec 18, 9 AM MT

  it("uses 5 days when there is no event date", () => {
    assert.equal(computeDecisionExpiry(now, null).toISOString(), new Date(now.getTime() + 5 * DAY).toISOString());
  });

  it("uses the end of the event day in Mountain Time when that comes first", () => {
    // 11:59:59.999 PM MST on Sun Dec 20 is 06:59:59.999Z on Dec 21.
    assert.equal(computeDecisionExpiry(now, "2026-12-20").toISOString(), "2026-12-21T06:59:59.999Z");
  });

  it("keeps a same-day event open until midnight Mountain Time", () => {
    assert.equal(computeDecisionExpiry(now, "2026-12-18").toISOString(), "2026-12-19T06:59:59.999Z");
  });

  it("uses 5 days when the event is further out", () => {
    assert.equal(computeDecisionExpiry(now, "2027-01-15").getTime(), now.getTime() + 5 * DAY);
  });

  it("uses 5 days when the event date has already passed", () => {
    assert.equal(computeDecisionExpiry(now, "2026-12-10").getTime(), now.getTime() + 5 * DAY);
  });
});

describe("internal endpoint auth", () => {
  it("accepts only the exact bearer secret", () => {
    assert.equal(secretsMatch("s3cret-value", readBearerToken("Bearer s3cret-value")), true);
    assert.equal(secretsMatch("s3cret-value", readBearerToken("Bearer s3cret-valuX")), false);
    assert.equal(secretsMatch("s3cret-value", readBearerToken("Bearer s3cret")), false);
    assert.equal(secretsMatch("s3cret-value", readBearerToken("s3cret-value")), false);
    assert.equal(secretsMatch("s3cret-value", readBearerToken(null)), false);
  });

  it("refuses everything when the secret is not configured", () => {
    assert.equal(secretsMatch(undefined, "anything"), false);
    assert.equal(secretsMatch("", ""), false);
    assert.equal(secretsMatch("   ", "   "), false);
  });
});

describe("Forky webhook signature", () => {
  it("is sha256=<hex HMAC-SHA256 of the raw body>", () => {
    assert.equal(
      signForkyWebhookBody("The quick brown fox jumps over the lazy dog", "key"),
      "sha256=f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    );
  });
});

describe("Forky webhook payload", () => {
  const decision = {
    answer_label: "Take it",
    answer_letter: "B",
    answer_note: null,
    answered_at: "2026-12-18T16:12:04Z",
    answered_by: "11111111-1111-4111-8111-111111111111",
    answered_via: "email_link",
    customer_email: "should-not-leak@example.com",
    digest_date: "2026-12-18",
    digest_number: 1,
    id: "22222222-2222-4222-8222-222222222222",
    inquiry_id: null,
    is_test: true,
    kind: "question",
    options: [{ label: "Take it", letter: "B" }],
    order_id: null,
    question: "What should we do?",
    source: "digest",
    status: "answered",
    title: "TEST Aakash",
  };

  it("carries the fields Forky needs and a stable event id", () => {
    const payload = buildForkyWebhookPayload({
      answeredByRole: "owner",
      decision,
      event: "decision.answered",
      eventId: "33333333-3333-4333-8333-333333333333",
      sentAt: new Date("2026-12-18T16:12:05Z"),
    });

    assert.equal(payload.event_id, "33333333-3333-4333-8333-333333333333");
    assert.equal(payload.decision.id, decision.id);
    assert.equal(payload.decision.answer_letter, "B");
    assert.equal(payload.decision.answer_note, null);
    assert.equal(payload.decision.answered_at, "2026-12-18T16:12:04Z");
    assert.equal(payload.decision.answered_by, decision.answered_by);
    assert.equal(payload.decision.answered_by_role, "owner");
    assert.equal(payload.decision.is_test, true);
    assert.equal(JSON.stringify(payload).includes("should-not-leak"), false);
  });

  it("maps database events to webhook event names", () => {
    assert.equal(toForkyEventName("answered", "question"), "decision.answered");
    assert.equal(toForkyEventName("changed", "question"), "decision.changed");
    assert.equal(toForkyEventName("undone", "question"), "decision.undone");
    assert.equal(toForkyEventName("created", "correction"), "correction.created");
    assert.equal(toForkyEventName("expired", "question"), null);
  });
});

describe("internal API validation", () => {
  const base = {
    options: [
      { label: "I sent the quote", letter: "a" },
      { label: "Take it", letter: "B" },
    ],
    question: "What should we do with Aakash?",
    title: "TEST Aakash Gupta: 26 DIY cupcake kits",
  };

  it("accepts a question, upper-cases letters, and defaults is_test to false", () => {
    const parsed = createDecisionsRequestSchema.parse({ decisions: [base] });
    assert.equal(parsed.decisions[0].options[0].letter, "A");
    assert.equal(parsed.decisions[0].is_test, false);
    assert.equal(parsed.decisions[0].urgency, "week");
  });

  it("rejects duplicate option letters and unknown urgency", () => {
    const duplicate = { ...base, options: [{ label: "x", letter: "A" }, { label: "y", letter: "a" }] };
    assert.equal(createDecisionsRequestSchema.safeParse({ decisions: [duplicate] }).success, false);
    assert.equal(createDecisionsRequestSchema.safeParse({ decisions: [{ ...base, urgency: "now" }] }).success, false);
  });

  it("requires exactly one PATCH action", () => {
    assert.equal(patchDecisionRequestSchema.safeParse({ processed: true }).success, true);
    assert.equal(patchDecisionRequestSchema.safeParse({ answer: { letter: "B" } }).success, true);
    assert.equal(patchDecisionRequestSchema.safeParse({}).success, false);
    assert.equal(patchDecisionRequestSchema.safeParse({ cancel: true, processed: true }).success, false);
    assert.equal(patchDecisionRequestSchema.safeParse({ answer: {} }).success, false);
    assert.equal(patchDecisionRequestSchema.safeParse({ status: "answered" }).success, false);
  });

  it("parses is_test and unprocessed list filters", () => {
    const parsed = listDecisionsQuerySchema.parse({ is_test: "false", status: "answered", unprocessed: "1" });
    assert.equal(parsed.is_test, false);
    assert.equal(parsed.unprocessed, true);
    assert.equal(listDecisionsQuerySchema.safeParse({ is_test: "maybe" }).success, false);
  });
});

describe("display helpers", () => {
  it("sorts today, then this week, then tidy up, then by event date", () => {
    const rows = [
      { created_at: "1", event_date: null, id: "tidy", urgency: "tidy" },
      { created_at: "1", event_date: "2026-12-23", id: "week-late", urgency: "week" },
      { created_at: "1", event_date: "2026-12-19", id: "week-early", urgency: "week" },
      { created_at: "1", event_date: "2026-12-18", id: "today", urgency: "today" },
    ];
    assert.deepEqual(sortOpenDecisions(rows).map((row: { id: string }) => row.id), ["today", "week-early", "week-late", "tidy"]);
  });

  it("only preselects a real option", () => {
    const options = [{ label: "Take it", letter: "B" }];
    assert.equal(findPickedOption(options, "b")?.label, "Take it");
    assert.equal(findPickedOption(options, "Z"), null);
    assert.equal(findPickedOption(options, null), null);
  });
});
