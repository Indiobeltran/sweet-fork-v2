import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve as resolvePath } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { AnalyticsEventEmitter } from "@/lib/analytics/events";
import type { InquirySubmissionResult } from "@/lib/inquiries/submit";
import type { InquiryFormValues } from "@/lib/validations/inquiry";

type SubmitInquiryCall = {
  context?: { intakeMode?: string; secondsToSend?: number | null };
  origin: string | undefined;
  rawValues: unknown;
};

type RouteTestSpyRegistry = {
  createAdminSupabaseClient: (...args: unknown[]) => never;
  createAdminSupabaseClientCalls: unknown[][];
  nextSubmitResult: InquirySubmissionResult;
  submitInquiry: (
    rawValues: unknown,
    origin?: string,
    context?: SubmitInquiryCall["context"],
  ) => Promise<InquirySubmissionResult>;
  submitInquiryCalls: SubmitInquiryCall[];
  submitNetlifyFormsBridge: (...args: unknown[]) => Promise<boolean>;
  submitNetlifyFormsBridgeCalls: unknown[][];
};

const SPY_REGISTRY_SYMBOL = Symbol.for("sweetfork.apiInquiriesRouteTestSpies");

const DEFAULT_PERSISTED_RESULT: InquirySubmissionResult = {
  inquiryId: "11111111-2222-4333-8444-555555555555",
  persisted: true,
  referenceCode: "SF-11111111",
};

const spyRegistry: RouteTestSpyRegistry = {
  createAdminSupabaseClientCalls: [],
  createAdminSupabaseClient(...args: unknown[]): never {
    spyRegistry.createAdminSupabaseClientCalls.push(args);
    throw new Error("createAdminSupabaseClient should not be called in route tests");
  },
  nextSubmitResult: { ...DEFAULT_PERSISTED_RESULT },
  submitInquiryCalls: [],
  async submitInquiry(rawValues: unknown, origin?: string, context?: SubmitInquiryCall["context"]) {
    spyRegistry.submitInquiryCalls.push({ rawValues, origin, context });
    return { ...spyRegistry.nextSubmitResult };
  },
  submitNetlifyFormsBridgeCalls: [],
  async submitNetlifyFormsBridge(...args: unknown[]) {
    spyRegistry.submitNetlifyFormsBridgeCalls.push(args);
    return true;
  },
};

(globalThis as Record<symbol, unknown>)[SPY_REGISTRY_SYMBOL] = spyRegistry;

function resetSpies(nextResult: InquirySubmissionResult = DEFAULT_PERSISTED_RESULT) {
  spyRegistry.submitInquiryCalls.length = 0;
  spyRegistry.createAdminSupabaseClientCalls.length = 0;
  spyRegistry.submitNetlifyFormsBridgeCalls.length = 0;
  spyRegistry.nextSubmitResult = { ...nextResult };
}

const submitStubModuleSource = `
const registry = globalThis[Symbol.for("sweetfork.apiInquiriesRouteTestSpies")];

export class InquirySubmissionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "InquirySubmissionError";
    this.status = status;
  }
}

export async function submitInquiry(rawValues, origin, context) {
  return registry.submitInquiry(rawValues, origin, context);
}
`;

const supabaseAdminStubModuleSource = `
const registry = globalThis[Symbol.for("sweetfork.apiInquiriesRouteTestSpies")];

export function createAdminClient(...args) {
  return registry.createAdminSupabaseClient(...args);
}

export function createAdminSupabaseClient(...args) {
  return registry.createAdminSupabaseClient(...args);
}
`;

const netlifyBridgeStubModuleSource = `
const registry = globalThis[Symbol.for("sweetfork.apiInquiriesRouteTestSpies")];

export function serializeNetlifyFormsPayload() {
  return "";
}

export async function submitNetlifyFormsBridge(...args) {
  return registry.submitNetlifyFormsBridge(...args);
}
`;

function toDataModuleUrl(source: string) {
  return `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
}

const submitStubUrl = toDataModuleUrl(submitStubModuleSource);
const supabaseAdminStubUrl = toDataModuleUrl(supabaseAdminStubModuleSource);
const netlifyBridgeStubUrl = toDataModuleUrl(netlifyBridgeStubModuleSource);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export {};",
      };
    }

    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }

    if (specifier === "@/lib/inquiries/submit") {
      return {
        shortCircuit: true,
        url: submitStubUrl,
      };
    }

    if (specifier === "@/lib/supabase/admin") {
      return {
        shortCircuit: true,
        url: supabaseAdminStubUrl,
      };
    }

    if (
      specifier === "@/lib/inquiries/netlify-bridge" ||
      specifier === "./netlify-bridge" ||
      specifier === "./netlify-bridge.ts"
    ) {
      return {
        shortCircuit: true,
        url: netlifyBridgeStubUrl,
      };
    }

    if (specifier.startsWith("@/")) {
      const base = resolvePath(process.cwd(), "src", specifier.slice(2));
      const candidate = existsSync(`${base}.ts`)
        ? `${base}.ts`
        : existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : existsSync(resolvePath(base, "index.ts"))
            ? resolvePath(base, "index.ts")
            : base;

      return {
        shortCircuit: true,
        url: pathToFileURL(candidate).href,
      };
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://") &&
      !/\.[a-z0-9]+$/i.test(specifier)
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const base = resolvePath(parentDir, specifier);
      const candidate = existsSync(`${base}.ts`)
        ? `${base}.ts`
        : existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : null;

      if (candidate) {
        return {
          shortCircuit: true,
          url: pathToFileURL(candidate).href,
        };
      }
    }

    return nextResolve(specifier, context);
  },
});

const routeModule = await import("@/app/api/inquiries/route");
const { POST } = routeModule;
const {
  createInquiryAnalyticsSession,
  emitGenerateLeadAfterPersistence,
} = await import("@/lib/analytics/events");
const {
  createEmptyInquiryValues,
  getMinimumInquiryDate,
} = await import("@/lib/validations/inquiry");

function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  const y = String(utc.getUTCFullYear()).padStart(4, "0");
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

let requestSequence = 0;

function createValidInquiryPayload(
  overrides: Partial<InquiryFormValues> = {},
): InquiryFormValues {
  requestSequence += 1;
  const eventDate = addDaysToDateKey(
    getMinimumInquiryDate(),
    20 + requestSequence,
  );

  return {
    ...createEmptyInquiryValues(),
    eventType: "Birthday",
    eventDate,
    guestCount: 24,
    fulfillmentMethod: "pickup",
    budgetRange: "150-300",
    budgetFlexibility: "moderate",
    orderItems: [
      {
        productType: "custom-cake",
        quantity: 1,
        servings: 24,
      },
    ],
    customerName: `Claire Bennett ${requestSequence}`,
    customerEmail: `claire-${requestSequence}@example.com`,
    customerPhone: "(801) 555-0148",
    preferredContact: "text",
    ...overrides,
  };
}

function createInquiryPostRequest({
  origin = "https://deploy-preview-42--sweet-fork-v2.netlify.app",
  clientIp,
  extraHeaders,
  intakeMode,
  payload = createValidInquiryPayload(),
  startedAt = Date.now() - 10_000,
  website = "",
}: {
  clientIp?: string;
  extraHeaders?: Record<string, string>;
  intakeMode?: string;
  origin?: string;
  payload?: InquiryFormValues;
  startedAt?: number;
  website?: string;
} = {}) {
  const ip = clientIp ?? `198.51.100.${(requestSequence % 250) + 1}`;
  return new Request(`${origin}/api/inquiries`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "x-nf-client-connection-ip": ip,
      ...extraHeaders,
    },
    body: JSON.stringify({
      payload,
      startedAt,
      website,
      intakeMode,
    }),
  });
}

async function assertDryRunResponse(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");

  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.previewDryRun, true);
  assert.equal(body.persisted, false);
  assert.equal(body.referenceCode, "SF-PREVIEW-DRYRUN");
  assert.equal(body.inquiryId, undefined);
  assert.equal("inquiryId" in body, false);

  assert.equal(spyRegistry.submitInquiryCalls.length, 0);
  assert.equal(spyRegistry.createAdminSupabaseClientCalls.length, 0);
  assert.equal(spyRegistry.submitNetlifyFormsBridgeCalls.length, 0);

  const { calls: trackEventCalls, trackEvent } = createTrackEventSpy();
  const analyticsSession = createInquiryAnalyticsSession();
  const emitted = emitGenerateLeadAfterPersistence({
    confirmation: body,
    emit: trackEvent,
    params: {
      budget_bucket: "150-300",
      delivery_method: "pickup",
      page_path: "/start-order",
      selected_product_count: 1,
    },
    session: analyticsSession,
  });

  assert.equal(emitted, false);
  assert.equal(trackEventCalls.length, 0);
  assert.equal(analyticsSession.generateLeadSent, false);
}

function createTrackEventSpy() {
  const calls: Array<{ eventName: string; params: Record<string, unknown> | undefined }> = [];
  const trackEvent: AnalyticsEventEmitter = (eventName, params) => {
    calls.push({ eventName, params });
    return true;
  };
  return { calls, trackEvent };
}

describe("POST /api/inquiries preview dry-run submit guard", () => {
  const originalContext = process.env.CONTEXT;
  const originalPublicDeployContext = process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
  const originalAllowPreviewWrites = process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

  beforeEach(() => {
    resetSpies();
    delete process.env.CONTEXT;
    delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;
  });

  afterEach(() => {
    if (originalContext === undefined) {
      delete process.env.CONTEXT;
    } else {
      process.env.CONTEXT = originalContext;
    }

    if (originalPublicDeployContext === undefined) {
      delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
    } else {
      process.env.NEXT_PUBLIC_DEPLOY_CONTEXT = originalPublicDeployContext;
    }

    if (originalAllowPreviewWrites === undefined) {
      delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;
    } else {
      process.env.ALLOW_PREVIEW_INQUIRY_WRITES = originalAllowPreviewWrites;
    }
  });

  it("exports only POST from src/app/api/inquiries/route.ts", () => {
    assert.deepEqual(Object.keys(routeModule), ["POST"]);
  });

  it("(a) CONTEXT=deploy-preview with ALLOW_PREVIEW_INQUIRY_WRITES unset returns dry-run 200 with zero persistence calls and zero generate_lead", async () => {
    process.env.CONTEXT = "deploy-preview";
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://deploy-preview-42--sweet-fork-v2.netlify.app",
      }),
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");

    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.previewDryRun, true);
    assert.equal(body.persisted, false);
    assert.equal(typeof body.referenceCode, "string");
    assert.ok(
      typeof body.referenceCode === "string" && body.referenceCode.length > 0,
    );
    assert.equal(body.referenceCode, "SF-PREVIEW-DRYRUN");
    assert.equal(body.inquiryId, undefined);
    assert.equal("inquiryId" in body, false);

    assert.equal(spyRegistry.submitInquiryCalls.length, 0);
    assert.equal(spyRegistry.createAdminSupabaseClientCalls.length, 0);
    assert.equal(spyRegistry.submitNetlifyFormsBridgeCalls.length, 0);

    const { calls: trackEventCalls, trackEvent } = createTrackEventSpy();
    const analyticsSession = createInquiryAnalyticsSession();
    const emitted = emitGenerateLeadAfterPersistence({
      confirmation: body,
      emit: trackEvent,
      params: {
        budget_bucket: "150-300",
        delivery_method: "pickup",
        page_path: "/start-order",
        selected_product_count: 1,
      },
      session: analyticsSession,
    });

    assert.equal(emitted, false);
    assert.equal(trackEventCalls.length, 0);
    assert.equal(analyticsSession.generateLeadSent, false);
  });

  it("(b) CONTEXT=branch-deploy with ALLOW_PREVIEW_INQUIRY_WRITES unset returns dry-run 200 with zero persistence calls and zero generate_lead", async () => {
    process.env.CONTEXT = "branch-deploy";
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://antigravity-start-order-wizard-v4--sweet-fork-v2.netlify.app",
      }),
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");

    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.previewDryRun, true);
    assert.equal(body.persisted, false);
    assert.equal(typeof body.referenceCode, "string");
    assert.ok(
      typeof body.referenceCode === "string" && body.referenceCode.length > 0,
    );
    assert.equal(body.referenceCode, "SF-PREVIEW-DRYRUN");
    assert.equal(body.inquiryId, undefined);
    assert.equal("inquiryId" in body, false);

    assert.equal(spyRegistry.submitInquiryCalls.length, 0);
    assert.equal(spyRegistry.createAdminSupabaseClientCalls.length, 0);
    assert.equal(spyRegistry.submitNetlifyFormsBridgeCalls.length, 0);

    const { calls: trackEventCalls, trackEvent } = createTrackEventSpy();
    const analyticsSession = createInquiryAnalyticsSession();
    const emitted = emitGenerateLeadAfterPersistence({
      confirmation: body,
      emit: trackEvent,
      params: {
        budget_bucket: "150-300",
        delivery_method: "pickup",
        page_path: "/start-order",
        selected_product_count: 1,
      },
      session: analyticsSession,
    });

    assert.equal(emitted, false);
    assert.equal(trackEventCalls.length, 0);
    assert.equal(analyticsSession.generateLeadSent, false);
  });

  it("still rejects malformed JSON and invalid content-type before activating the preview dry-run guard", async () => {
    process.env.CONTEXT = "deploy-preview";
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const malformedJsonResponse = await POST(
      new Request("https://deploy-preview-42--sweet-fork-v2.netlify.app/api/inquiries", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://deploy-preview-42--sweet-fork-v2.netlify.app",
        },
        body: "{not valid json",
      }),
    );
    assert.equal(malformedJsonResponse.status, 400);

    const invalidContentTypeResponse = await POST(
      new Request("https://deploy-preview-42--sweet-fork-v2.netlify.app/api/inquiries", {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          Origin: "https://deploy-preview-42--sweet-fork-v2.netlify.app",
        },
        body: "plain text",
      }),
    );
    assert.equal(invalidContentTypeResponse.status, 415);
    assert.equal(spyRegistry.submitInquiryCalls.length, 0);
  });

  it("(c) CONTEXT=deploy-preview with ALLOW_PREVIEW_INQUIRY_WRITES=true runs the real submit path", async () => {
    process.env.CONTEXT = "deploy-preview";
    process.env.ALLOW_PREVIEW_INQUIRY_WRITES = "true";

    const expectedResult: InquirySubmissionResult = {
      inquiryId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      persisted: true,
      referenceCode: "SF-AAAAAAAA",
    };
    resetSpies(expectedResult);

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://deploy-preview-42--sweet-fork-v2.netlify.app",
        clientIp: "203.0.113.10",
      }),
    );

    assert.equal(response.status, 201);
    assert.equal(spyRegistry.submitInquiryCalls.length, 1);
    assert.equal(
      spyRegistry.submitInquiryCalls[0]?.origin,
      "https://deploy-preview-42--sweet-fork-v2.netlify.app",
    );

    const body = (await response.json()) as Record<string, unknown>;
    assert.deepEqual(body, expectedResult);
    assert.equal("previewDryRun" in body, false);

    const { calls: trackEventCalls, trackEvent } = createTrackEventSpy();
    const analyticsSession = createInquiryAnalyticsSession();
    const emitted = emitGenerateLeadAfterPersistence({
      confirmation: body,
      emit: trackEvent,
      params: {
        budget_bucket: "150-300",
        delivery_method: "pickup",
        page_path: "/start-order",
        selected_product_count: 1,
      },
      session: analyticsSession,
    });

    assert.equal(emitted, true);
    assert.equal(trackEventCalls.length, 1);
    assert.equal(trackEventCalls[0]?.eventName, "generate_lead");
  });

  it("(d) CONTEXT=production with ALLOW_PREVIEW_INQUIRY_WRITES unset, 'false', and 'true' runs the real path with byte-identical JSON responses", async () => {
    const expectedResult: InquirySubmissionResult = {
      inquiryId: "99999999-8888-4777-8666-555555555555",
      persisted: true,
      referenceCode: "SF-99999999",
    };
    const expectedJson = JSON.stringify(expectedResult);

    const cases: Array<{
      allowPreviewWrites: string | undefined;
      clientIp: string;
      label: string;
    }> = [
      {
        label: "ALLOW_PREVIEW_INQUIRY_WRITES unset",
        allowPreviewWrites: undefined,
        clientIp: "203.0.113.21",
      },
      {
        label: 'ALLOW_PREVIEW_INQUIRY_WRITES="false"',
        allowPreviewWrites: "false",
        clientIp: "203.0.113.22",
      },
      {
        label: 'ALLOW_PREVIEW_INQUIRY_WRITES="true"',
        allowPreviewWrites: "true",
        clientIp: "203.0.113.23",
      },
    ];

    for (const testCase of cases) {
      resetSpies(expectedResult);
      process.env.CONTEXT = "production";
      if (testCase.allowPreviewWrites === undefined) {
        delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;
      } else {
        process.env.ALLOW_PREVIEW_INQUIRY_WRITES = testCase.allowPreviewWrites;
      }

      const response = await POST(
        createInquiryPostRequest({
          origin: "https://thesweetfork.com",
          clientIp: testCase.clientIp,
        }),
      );

      assert.equal(
        response.status,
        201,
        `Expected HTTP 201 for production (${testCase.label})`,
      );
      assert.equal(
        spyRegistry.submitInquiryCalls.length,
        1,
        `Expected submitInquiry to be called once for production (${testCase.label})`,
      );

      const rawText = await response.text();
      assert.equal(
        rawText,
        expectedJson,
        `Expected byte-identical JSON response for production (${testCase.label})`,
      );

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      assert.equal("previewDryRun" in parsed, false);
      assert.equal(parsed.persisted, true);
      assert.equal(parsed.inquiryId, expectedResult.inquiryId);
      assert.equal(parsed.referenceCode, expectedResult.referenceCode);
    }
  });

  it("(e) CONTEXT unset + NEXT_PUBLIC_DEPLOY_CONTEXT=deploy-preview triggers dry run with zero writes and zero generate_lead", async () => {
    delete process.env.CONTEXT;
    process.env.NEXT_PUBLIC_DEPLOY_CONTEXT = "deploy-preview";
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://thesweetfork.com",
        clientIp: "203.0.113.30",
      }),
    );

    await assertDryRunResponse(response);
  });

  it("(f) CONTEXT unset + NEXT_PUBLIC_DEPLOY_CONTEXT=branch-deploy triggers dry run with zero writes and zero generate_lead", async () => {
    delete process.env.CONTEXT;
    process.env.NEXT_PUBLIC_DEPLOY_CONTEXT = "branch-deploy";
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://thesweetfork.com",
        clientIp: "203.0.113.31",
      }),
    );

    await assertDryRunResponse(response);
  });

  it("(g) CONTEXT unset + host abc--sweetfork.netlify.app (Host header, x-forwarded-host, and URL host) triggers dry run with zero writes and zero generate_lead", async () => {
    delete process.env.CONTEXT;
    delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const hostHeaderRequest = createInquiryPostRequest({
      origin: "https://thesweetfork.com",
      clientIp: "203.0.113.32",
      extraHeaders: {
        Host: "ABC--SweetFork.Netlify.App:443",
      },
    });
    assert.equal(hostHeaderRequest.headers.get("host"), "ABC--SweetFork.Netlify.App:443");
    await assertDryRunResponse(await POST(hostHeaderRequest));

    resetSpies();
    const forwardedHostRequest = createInquiryPostRequest({
      origin: "https://thesweetfork.com",
      clientIp: "203.0.113.33",
      extraHeaders: {
        "x-forwarded-host": "abc--sweetfork.netlify.app:443, edge.internal",
      },
    });
    await assertDryRunResponse(await POST(forwardedHostRequest));

    resetSpies();
    const urlHostRequest = createInquiryPostRequest({
      origin: "https://abc--sweetfork.netlify.app",
      clientIp: "203.0.113.34",
    });
    await assertDryRunResponse(await POST(urlHostRequest));
  });

  it("(h) Preview (NEXT_PUBLIC_DEPLOY_CONTEXT=deploy-preview and abc--sweetfork.netlify.app) + ALLOW_PREVIEW_INQUIRY_WRITES=true runs the real submit path", async () => {
    delete process.env.CONTEXT;
    process.env.NEXT_PUBLIC_DEPLOY_CONTEXT = "deploy-preview";
    process.env.ALLOW_PREVIEW_INQUIRY_WRITES = "true";

    const expectedResult: InquirySubmissionResult = {
      inquiryId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      persisted: true,
      referenceCode: "SF-BBBBBBBB",
    };
    resetSpies(expectedResult);

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://abc--sweetfork.netlify.app",
        clientIp: "203.0.113.35",
        extraHeaders: {
          Host: "abc--sweetfork.netlify.app",
          "x-forwarded-host": "abc--sweetfork.netlify.app",
        },
      }),
    );

    assert.equal(response.status, 201);
    assert.equal(spyRegistry.submitInquiryCalls.length, 1);
    assert.equal(
      spyRegistry.submitInquiryCalls[0]?.origin,
      "https://abc--sweetfork.netlify.app",
    );

    const body = (await response.json()) as Record<string, unknown>;
    assert.deepEqual(body, expectedResult);
    assert.equal("previewDryRun" in body, false);

    const { calls: trackEventCalls, trackEvent } = createTrackEventSpy();
    const analyticsSession = createInquiryAnalyticsSession();
    const emitted = emitGenerateLeadAfterPersistence({
      confirmation: body,
      emit: trackEvent,
      params: {
        budget_bucket: "150-300",
        delivery_method: "pickup",
        page_path: "/start-order",
        selected_product_count: 1,
      },
      session: analyticsSession,
    });

    assert.equal(emitted, true);
    assert.equal(trackEventCalls.length, 1);
    assert.equal(trackEventCalls[0]?.eventName, "generate_lead");
  });

  it("(i) Production host (thesweetfork.com) with no preview env vars returns byte-identical JSON response to normal handler", async () => {
    delete process.env.CONTEXT;
    delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
    delete process.env.ALLOW_PREVIEW_INQUIRY_WRITES;

    const expectedResult: InquirySubmissionResult = {
      inquiryId: "77777777-6666-4555-8444-333333333333",
      persisted: true,
      referenceCode: "SF-77777777",
    };
    const expectedJson = JSON.stringify(expectedResult);
    resetSpies(expectedResult);

    const response = await POST(
      createInquiryPostRequest({
        origin: "https://thesweetfork.com",
        clientIp: "203.0.113.36",
        extraHeaders: {
          Host: "thesweetfork.com",
          "x-forwarded-host": "thesweetfork.com",
        },
      }),
    );

    assert.equal(response.status, 201);
    assert.equal(spyRegistry.submitInquiryCalls.length, 1);
    assert.equal(
      spyRegistry.submitInquiryCalls[0]?.origin,
      "https://thesweetfork.com",
    );

    const rawText = await response.text();
    assert.equal(rawText, expectedJson);

    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    assert.equal("previewDryRun" in parsed, false);
    assert.equal(parsed.persisted, true);
    assert.equal(parsed.inquiryId, expectedResult.inquiryId);
    assert.equal(parsed.referenceCode, expectedResult.referenceCode);
  });

  it("passes intake mode and seconds-to-send to submitInquiry; anything but \"describe\" is the form", async () => {
    delete process.env.CONTEXT;
    delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
    resetSpies();
    const production = { origin: "https://thesweetfork.com", extraHeaders: { Host: "thesweetfork.com" } };

    await POST(createInquiryPostRequest({ ...production, clientIp: "203.0.113.41", intakeMode: "describe", startedAt: Date.now() - 95_000 }));
    await POST(createInquiryPostRequest({ ...production, clientIp: "203.0.113.42", intakeMode: "<script>" }));
    await POST(createInquiryPostRequest({ ...production, clientIp: "203.0.113.43", startedAt: 1 }));

    const contexts = spyRegistry.submitInquiryCalls.map((call) => call.context);
    assert.equal(contexts.length, 3);
    assert.equal(contexts[0]?.intakeMode, "describe");
    assert.ok(Math.abs((contexts[0]?.secondsToSend ?? 0) - 95) <= 1);
    assert.equal(contexts[1]?.intakeMode, "form");
    assert.equal(contexts[2]?.intakeMode, "form");
    assert.equal(contexts[2]?.secondsToSend, 7 * 24 * 60 * 60);
  });
});
