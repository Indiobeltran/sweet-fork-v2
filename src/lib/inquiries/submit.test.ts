import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { serializeNetlifyFormsPayload, submitNetlifyFormsBridge } from "./netlify-bridge.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildInquiryIntakeReview, buildInquirySubmissionMetadata } from "./intake-review.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { isAllowedInquiryRequestOrigin } from "./request-origin.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { submitInquiryRequest } from "./client-submit.ts";
import type { InquiryEstimate, InquiryProductItem } from "@/types/domain";
import type { InquiryFormValues } from "@/lib/validations/inquiry";

test("serializeNetlifyFormsPayload correctly formats URL-encoded parameters", () => {
  const mockItems: InquiryProductItem[] = [
    {
      productType: "custom-cake",
      quantity: 1,
      servings: 24,
      flavorNotes: "Chocolate",
      designNotes: "Blue icing",
    },
  ];

  const payload = serializeNetlifyFormsPayload({
    inquiryId: "test-uuid-1234",
    referenceCode: "SF-TESTREF",
    customerName: "Jane Doe",
    customerEmail: "jane@example.com",
    customerPhone: "801-555-1234",
    eventDate: "2026-08-20",
    eventType: "wedding",
    fulfillmentMethod: "delivery",
    budgetRange: "150-300",
    budgetFlexibility: "moderate",
    additionalNotes: "Some extra notes here",
    orderItems: mockItems,
    origin: "https://sweet-fork-v2.netlify.app",
  });

  const params = new URLSearchParams(payload);

  assert.equal(params.get("form-name"), "inquiry-notification");
  assert.equal(params.get("inquiryId"), "test-uuid-1234");
  assert.equal(params.get("referenceCode"), "SF-TESTREF");
  assert.equal(params.get("name"), "Jane Doe");
  assert.equal(params.get("email"), "jane@example.com");
  assert.equal(params.get("phone"), "801-555-1234");
  assert.equal(params.get("eventDate"), "2026-08-20");
  assert.equal(params.get("eventType"), "wedding");
  assert.equal(params.get("fulfillmentMethod"), "delivery");
  assert.equal(params.get("budgetRange"), "$150 to $300");
  assert.equal(params.get("budgetFlexibility"), "Some flexibility");
  assert.equal(params.get("notes"), "Some extra notes here");
  assert.equal(params.get("items"), "Custom cake: 24 servings");
  assert.equal(
    params.get("adminUrl"),
    "https://sweet-fork-v2.netlify.app/admin/inquiries/test-uuid-1234"
  );
  assert.ok(params.has("submittedAtMountain"));
  assert.ok(params.has("submittedAtUtc"));
});

test("serializeNetlifyFormsPayload includes Mountain Time (MDT/MST) and UTC timestamps", () => {
  const mockItems: InquiryProductItem[] = [
    {
      productType: "custom-cake",
      quantity: 1,
      servings: 24,
    },
  ];

  const baseData = {
    inquiryId: "test-uuid-1234",
    referenceCode: "SF-TESTREF",
    customerName: "Jane Doe",
    customerEmail: "jane@example.com",
    customerPhone: "801-555-1234",
    eventDate: "2026-08-20",
    eventType: "wedding",
    fulfillmentMethod: "delivery",
    budgetRange: "150-300" as const,
    budgetFlexibility: "moderate" as const,
    additionalNotes: "Some extra notes here",
    orderItems: mockItems,
    origin: "https://sweet-fork-v2.netlify.app",
  };

  // Test summer date (MDT)
  const summerDate = new Date("2026-06-13T02:14:00.000Z");
  const summerPayload = serializeNetlifyFormsPayload(baseData, summerDate);
  const summerParams = new URLSearchParams(summerPayload);

  assert.equal(summerParams.get("submittedAtUtc"), "2026-06-13T02:14:00.000Z");

  const mountainSummer = summerParams.get("submittedAtMountain") ?? "";
  assert.ok(mountainSummer.includes("Jun 12, 2026"));
  assert.ok(mountainSummer.includes("8:14 PM"));
  assert.ok(
    mountainSummer.includes("MDT") ||
    mountainSummer.includes("GMT-6") ||
    mountainSummer.includes("UTC-6") ||
    mountainSummer.includes("Mountain Daylight Time")
  );

  // Test winter date (MST)
  const winterDate = new Date("2026-12-13T02:14:00.000Z");
  const winterPayload = serializeNetlifyFormsPayload(baseData, winterDate);
  const winterParams = new URLSearchParams(winterPayload);

  assert.equal(winterParams.get("submittedAtUtc"), "2026-12-13T02:14:00.000Z");

  const mountainWinter = winterParams.get("submittedAtMountain") ?? "";
  assert.ok(mountainWinter.includes("Dec 12, 2026"));
  assert.ok(mountainWinter.includes("7:14 PM"));
  assert.ok(
    mountainWinter.includes("MST") ||
    mountainWinter.includes("GMT-7") ||
    mountainWinter.includes("UTC-7") ||
    mountainWinter.includes("Mountain Standard Time")
  );
});

test("submitNetlifyFormsBridge targets /__forms.html and handles successful response", async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = "";
  let calledMethod = "";
  let calledHeaders: Record<string, string> = {};
  let calledBody = "";

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    calledUrl = String(input);
    calledMethod = init?.method ?? "";
    calledHeaders = (init?.headers ?? {}) as Record<string, string>;
    calledBody = String(init?.body ?? "");

    return {
      ok: true,
      status: 200,
      text: async () => "OK",
    } as Response;
  };

  try {
    const success = await submitNetlifyFormsBridge("foo=bar", "https://sweet-fork-v2.netlify.app");
    assert.equal(success, true);
    assert.equal(calledUrl, "https://sweet-fork-v2.netlify.app/__forms.html");
    assert.equal(calledMethod, "POST");
    assert.equal(calledHeaders["Content-Type"], "application/x-www-form-urlencoded");
    assert.equal(calledBody, "foo=bar");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("submitNetlifyFormsBridge handles network failure (fail-soft) without throwing", async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => {
    throw new Error("Network connection lost");
  };

  try {
    const success = await submitNetlifyFormsBridge("foo=bar", "https://sweet-fork-v2.netlify.app");
    assert.equal(success, false); // Fail-soft, returns false instead of throwing
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("submitNetlifyFormsBridge handles HTTP error response (fail-soft) without throwing", async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => {
    return {
      ok: false,
      status: 404,
      text: async () => "Not Found",
    } as Response;
  };

  try {
    const success = await submitNetlifyFormsBridge("foo=bar", "https://sweet-fork-v2.netlify.app");
    assert.equal(success, false); // Fail-soft, returns false instead of throwing
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("isAllowedInquiryRequestOrigin allows Netlify site aliases during production deploys", () => {
  assert.equal(
    isAllowedInquiryRequestOrigin({
      originHeader: "https://sweet-fork-v2.netlify.app",
      requestUrl: "https://main--sweet-fork-v2.netlify.app/api/inquiries",
      env: {
        NODE_ENV: "production",
        NEXT_PUBLIC_SITE_URL: "https://sweet-fork-v2.netlify.app",
        URL: "https://sweet-fork-v2.netlify.app",
        DEPLOY_PRIME_URL: "https://main--sweet-fork-v2.netlify.app",
      },
    }),
    true,
  );
});

test("isAllowedInquiryRequestOrigin rejects unrelated origins", () => {
  assert.equal(
    isAllowedInquiryRequestOrigin({
      originHeader: "https://example.com",
      requestUrl: "https://main--sweet-fork-v2.netlify.app/api/inquiries",
      env: {
        NODE_ENV: "production",
        NEXT_PUBLIC_SITE_URL: "https://www.thesweetfork.com",
        URL: "https://sweet-fork-v2.netlify.app",
        DEPLOY_PRIME_URL: "https://main--sweet-fork-v2.netlify.app",
      },
    }),
    false,
  );
});

test("submitInquiryRequest returns only an explicit persistence confirmation", async () => {
  let requestBody: string | undefined;
  let requestHeaders: HeadersInit | undefined;

  const result = await submitInquiryRequest({
    fetchImpl: async (_input, init) => {
      requestBody = init?.body as string;
      requestHeaders = init?.headers;

      return new Response(
        JSON.stringify({
          inquiryId: "persisted-inquiry-id",
          persisted: true,
          referenceCode: "SF-PERSISTED",
        }),
        { status: 201 },
      );
    },
    honeypotValue: "",
    startedAt: 123456,
    values: {
      customerEmail: "customer@example.com",
      designNotes: "private free text",
    } as never,
  });

  assert.deepEqual(result, {
    inquiryId: "persisted-inquiry-id",
    persisted: true,
    referenceCode: "SF-PERSISTED",
  });
  assert.deepEqual(JSON.parse(requestBody ?? ""), {
    payload: {
      customerEmail: "customer@example.com",
      designNotes: "private free text",
    },
    startedAt: 123456,
    website: "",
  });
  assert.deepEqual(requestHeaders, {
    "Content-Type": "application/json",
  });
});

test("submitInquiryRequest rejects failed requests and unconfirmed success payloads", async () => {
  await assert.rejects(
    submitInquiryRequest({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: "We could not submit the inquiry right now." }),
          { status: 500 },
        ),
      honeypotValue: "",
      startedAt: 123456,
      values: {} as never,
    }),
    /could not submit/i,
  );

  await assert.rejects(
    submitInquiryRequest({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            inquiryId: "not-confirmed",
            persisted: false,
            referenceCode: "SF-NOTCONFIRMED",
          }),
          { status: 201 },
        ),
      honeypotValue: "",
      startedAt: 123456,
      values: {} as never,
    }),
    /could not confirm/i,
  );
});

test("submitInquiry populates metadata.intakeReview while preserving all existing metadata fields", () => {
  const sampleValues: InquiryFormValues = {
    eventType: "Birthday",
    eventDate: "2026-09-12",
    guestCount: 20,
    fulfillmentMethod: "delivery",
    deliveryZip: "84014",
    budgetRange: "150-300",
    budgetFlexibility: "moderate",
    colorPalette: "Cream and gold",
    inspirationLinks: ["https://pinterest.com/pin/abc"],
    inspirationText: undefined,
    customerName: "Hannah Brooks",
    customerEmail: "hannah@example.com",
    customerPhone: "801-555-0192",
    instagramHandle: "@hannah",
    preferredContact: "text",
    howDidYouHear: "Google",
    additionalNotes: undefined,
    orderItems: [
      {
        productType: "custom-cake",
        quantity: 1,
        servings: 20,
      },
    ],
  };

  const sampleEstimate: InquiryEstimate = {
    minimum: 165,
    maximum: 235,
    summary: [],
    lineItems: [
      {
        productType: "custom-cake",
        label: "Custom cake",
        minimum: 165,
        maximum: 235,
      },
    ],
  };

  const signals = {
    clarity: "medium",
    priority: "standard",
    urgency: "standard",
    daysUntilEvent: 30,
  };

  const intakeReview = buildInquiryIntakeReview(
    sampleValues,
    sampleEstimate,
    new Date("2026-08-13T12:00:00.000Z"),
  );
  const metadata = buildInquirySubmissionMetadata({
    values: sampleValues,
    referenceCode: "SF-1234ABCD",
    signals,
    intakeReview,
  });

  assert.equal(metadata.source, "start-order-wizard");
  assert.equal(metadata.referenceCode, "SF-1234ABCD");
  assert.equal(metadata.deliveryZip, "84014");
  assert.equal(metadata.budgetRange, "150-300");
  assert.equal(metadata.budgetRangeLabel, "$150 to $300");
  assert.equal(metadata.budgetFlexibility, "moderate");
  assert.equal(metadata.budgetFlexibilityLabel, "Some flexibility");
  assert.deepEqual(metadata.placeholderSignals, signals);
  assert.equal(metadata.linkCount, 1);
  assert.equal(metadata.intakeReview.status, "needs_follow_up");
  assert.equal(metadata.intakeReview.reviewedBy, "instant-rules");
  assert.ok(metadata.intakeReview.missingFlags.length >= 2);
  assert.equal(metadata.intakeMode, "form");
  assert.equal(metadata.secondsToSend, null);

  const described = buildInquirySubmissionMetadata({
    values: sampleValues,
    referenceCode: "SF-1234ABCD",
    signals,
    intakeReview,
    intakeMode: "describe",
    secondsToSend: 142,
  });
  assert.equal(described.intakeMode, "describe");
  assert.equal(described.secondsToSend, 142);

  const submitSource = readFileSync(
    join(process.cwd(), "src/lib/inquiries/submit.ts"),
    "utf8",
  );
  assert.match(submitSource, /buildInquiryIntakeReview\(parsed\.data,\s*estimate\)/);
  assert.match(submitSource, /buildInquirySubmissionMetadata\(\{/);
});
