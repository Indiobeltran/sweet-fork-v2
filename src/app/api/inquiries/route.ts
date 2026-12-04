import { createHash } from "node:crypto";

import { NextResponse } from "next/server";

import { InquirySubmissionError, submitInquiry } from "@/lib/inquiries/submit";
import { isAllowedInquiryRequestOrigin } from "@/lib/inquiries/request-origin";
import {
  MAX_INQUIRY_PAYLOAD_SIZE_BYTES,
  normalizeInquiryFormValues,
} from "@/lib/validations/inquiry";

const MIN_SUBMISSION_TIME_MS = 3500;
const MAX_INQUIRY_REQUEST_SIZE_BYTES =
  MAX_INQUIRY_PAYLOAD_SIZE_BYTES + 5_000;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_SUBMISSIONS_PER_WINDOW = 5;
const DUPLICATE_SUBMISSION_WINDOW_MS = 15 * 60 * 1000;

const submissionAttempts = new Map<string, number[]>();
const recentSubmissionFingerprints = new Map<string, number>();
const pendingSubmissionFingerprints = new Set<string>();
const textEncoder = new TextEncoder();

function isPreviewDeployContext(value: string | undefined): boolean {
  return value === "deploy-preview" || value === "branch-deploy";
}

function normalizeHostname(rawHost: string | null | undefined): string | null {
  if (!rawHost) {
    return null;
  }

  const firstEntry = rawHost.split(",")[0]?.trim().toLowerCase();

  if (!firstEntry) {
    return null;
  }

  if (firstEntry.startsWith("[")) {
    const closingBracketIndex = firstEntry.indexOf("]");
    return closingBracketIndex > 0
      ? firstEntry.slice(1, closingBracketIndex)
      : null;
  }

  const colonIndex = firstEntry.indexOf(":");
  const hostname =
    colonIndex >= 0 ? firstEntry.slice(0, colonIndex) : firstEntry;

  return hostname.length > 0 ? hostname : null;
}

function isNetlifyPreviewHost(request: Request): boolean {
  const candidates: Array<string | null> = [
    normalizeHostname(request.headers.get("x-forwarded-host")),
    normalizeHostname(request.headers.get("host")),
  ];

  try {
    candidates.push(normalizeHostname(new URL(request.url).hostname));
  } catch {
    // Request URL validation is handled separately by origin validation.
  }

  return candidates.some((hostname) =>
    Boolean(hostname && hostname.endsWith(".netlify.app")),
  );
}

function isPreviewRequest(request: Request): boolean {
  const runtimeDeployContext = process.env.CONTEXT;
  const buildDeployContext = process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;

  return (
    isPreviewDeployContext(runtimeDeployContext) ||
    isPreviewDeployContext(buildDeployContext) ||
    isNetlifyPreviewHost(request)
  );
}

function isPreviewDryRunGuardActive(request: Request): boolean {
  return (
    isPreviewRequest(request) &&
    process.env.ALLOW_PREVIEW_INQUIRY_WRITES !== "true"
  );
}

function isInquirySubmissionError(
  error: unknown,
): error is Pick<InquirySubmissionError, "message" | "status"> {
  return Boolean(
    error &&
      typeof error === "object" &&
      "message" in error &&
      "status" in error &&
      typeof error.message === "string" &&
      typeof error.status === "number",
  );
}

function getClientIdentifier(request: Request) {
  const netlifyClientIp = request.headers.get("x-nf-client-connection-ip");
  const vercelForwardedFor = request.headers.get("x-vercel-forwarded-for");
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const connectingIp = request.headers.get("cf-connecting-ip");

  return (
    netlifyClientIp?.split(",")[0]?.trim() ||
    vercelForwardedFor?.split(",")[0]?.trim() ||
    forwardedFor?.split(",")[0]?.trim() ||
    connectingIp?.trim() ||
    realIp?.trim() ||
    "anonymous"
  );
}

function registerSubmissionAttempt(identifier: string) {
  const now = Date.now();
  const recentAttempts = (submissionAttempts.get(identifier) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  );

  submissionAttempts.set(identifier, [...recentAttempts, now]);

  return recentAttempts.length >= MAX_SUBMISSIONS_PER_WINDOW;
}

function pruneSubmissionAttempts() {
  const now = Date.now();

  submissionAttempts.forEach((timestamps, key) => {
    const recentAttempts = timestamps.filter(
      (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
    );

    if (recentAttempts.length === 0) {
      submissionAttempts.delete(key);
      return;
    }

    submissionAttempts.set(key, recentAttempts);
  });
}

function parsePayload(payload: unknown) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new InquirySubmissionError(
      "We couldn't read the inquiry details. Please refresh the page and try again.",
    );
  }

  if (
    textEncoder.encode(JSON.stringify(payload)).byteLength >
    MAX_INQUIRY_PAYLOAD_SIZE_BYTES
  ) {
    throw new InquirySubmissionError(
      "Some inquiry details are too long to send at once. Please shorten the notes and try again.",
    );
  }

  return payload;
}

async function parseRequestBody(request: Request) {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";

  if (!contentType.startsWith("application/json")) {
    throw new InquirySubmissionError(
      "We couldn't read the inquiry details. Please refresh the page and try again.",
      415,
    );
  }

  const bodyText = await request.text();

  if (
    textEncoder.encode(bodyText).byteLength >
    MAX_INQUIRY_REQUEST_SIZE_BYTES
  ) {
    throw new InquirySubmissionError(
      "The inquiry is too large to send at once. Please shorten the notes and try again.",
      413,
    );
  }

  try {
    const parsed = JSON.parse(bodyText);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid request body.");
    }

    return parsed as Record<string, unknown>;
  } catch {
    throw new InquirySubmissionError(
      "We couldn't read the inquiry details. Please refresh the page and try again.",
    );
  }
}

function validateRequestOrigin(request: Request) {
  const originHeader = request.headers.get("origin");

  if (!isAllowedInquiryRequestOrigin({ originHeader, requestUrl: request.url })) {
    throw new InquirySubmissionError(
      "We couldn't verify this inquiry. Please refresh the page and try again.",
      403,
    );
  }
}

function validateRequestSize(request: Request) {
  const contentLengthHeader = request.headers.get("content-length");

  if (!contentLengthHeader) {
    return;
  }

  const contentLength = Number(contentLengthHeader);

  if (!Number.isFinite(contentLength) || contentLength < 0) {
    throw new InquirySubmissionError(
      "We couldn't read the inquiry details. Please refresh the page and try again.",
    );
  }

  if (contentLength > MAX_INQUIRY_REQUEST_SIZE_BYTES) {
    throw new InquirySubmissionError(
      "The inquiry is too large to send at once. Please shorten the notes and try again.",
      413,
    );
  }
}

function createSubmissionFingerprint(payload: unknown) {
  const normalized = normalizeInquiryFormValues(payload);

  const itemFingerprint = [...normalized.orderItems]
    .map((item) => ({
      colorPalette: item.colorPalette ?? "",
      cookieCount: item.cookieCount ?? 0,
      cupcakeCount: item.cupcakeCount ?? 0,
      designNotes: item.designNotes ?? "",
      flavorNotes: item.flavorNotes ?? "",
      icingStyle: item.icingStyle ?? "",
      inspirationNotes: item.inspirationNotes ?? "",
      kitCount: item.kitCount ?? 0,
      macaronCount: item.macaronCount ?? 0,
      productType: item.productType,
      servings: item.servings ?? 0,
      shape: item.shape ?? "",
      tiers: item.tiers ?? 0,
      topperText: item.topperText ?? "",
      weddingServings: item.weddingServings ?? 0,
    }))
    .sort((left, right) => left.productType.localeCompare(right.productType));

  const payloadFingerprint = {
    additionalNotes: normalized.additionalNotes ?? "",
    budgetFlexibility: normalized.budgetFlexibility,
    budgetRange: normalized.budgetRange,
    colorPalette: normalized.colorPalette ?? "",
    customerEmail: normalized.customerEmail,
    customerName: normalized.customerName.toLowerCase(),
    customerPhone: normalized.customerPhone.replace(/\D/g, ""),
    deliveryZip: normalized.deliveryZip ?? "",
    eventDate: normalized.eventDate,
    eventType: normalized.eventType.toLowerCase(),
    fulfillmentMethod: normalized.fulfillmentMethod,
    guestCount: normalized.guestCount ?? 0,
    inspirationLinks: [...normalized.inspirationLinks].sort(),
    inspirationText: normalized.inspirationText ?? "",
    orderItems: itemFingerprint,
    preferredContact: normalized.preferredContact,
  };

  return createHash("sha256")
    .update(JSON.stringify({ payload: payloadFingerprint }))
    .digest("hex");
}

function pruneRecentSubmissionFingerprints() {
  const now = Date.now();

  recentSubmissionFingerprints.forEach((timestamp, key) => {
    if (now - timestamp >= DUPLICATE_SUBMISSION_WINDOW_MS) {
      recentSubmissionFingerprints.delete(key);
    }
  });
}

function getFingerprintKey(identifier: string, fingerprint: string) {
  return `${identifier}:${fingerprint}`;
}

function hasRecentSubmission(identifier: string, fingerprint: string) {
  pruneRecentSubmissionFingerprints();

  const key = getFingerprintKey(identifier, fingerprint);
  const submittedAt = recentSubmissionFingerprints.get(key);

  return pendingSubmissionFingerprints.has(key) || Boolean(
    submittedAt && Date.now() - submittedAt < DUPLICATE_SUBMISSION_WINDOW_MS,
  );
}

function markSubmissionPending(identifier: string, fingerprint: string) {
  pendingSubmissionFingerprints.add(getFingerprintKey(identifier, fingerprint));
}

function markSubmissionComplete(identifier: string, fingerprint: string) {
  const key = getFingerprintKey(identifier, fingerprint);

  pendingSubmissionFingerprints.delete(key);
  recentSubmissionFingerprints.set(key, Date.now());
}

function clearPendingSubmission(identifier: string, fingerprint: string) {
  pendingSubmissionFingerprints.delete(getFingerprintKey(identifier, fingerprint));
}

function validateSubmissionTiming(value: unknown) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    String(value).trim().length === 0
  ) {
    throw new InquirySubmissionError(
      "Please take a moment to review the inquiry before submitting.",
    );
  }

  const startedAt = Number(value);

  if (!Number.isFinite(startedAt) || Date.now() - startedAt < MIN_SUBMISSION_TIME_MS) {
    throw new InquirySubmissionError(
      "Please take a moment to review the inquiry before submitting.",
    );
  }
}

export async function POST(request: Request) {
  try {
    validateRequestSize(request);
    validateRequestOrigin(request);
    pruneSubmissionAttempts();

    const requestBody = await parseRequestBody(request);

    if (isPreviewDryRunGuardActive(request)) {
      return NextResponse.json(
        {
          persisted: false,
          previewDryRun: true,
          referenceCode: "SF-PREVIEW-DRYRUN",
        },
        {
          status: 200,
          headers: {
            "Cache-Control": "no-store",
          },
        },
      );
    }

    const honeypot = requestBody.website;
    const payload = requestBody.payload;
    const identifier = getClientIdentifier(request);

    if (typeof honeypot === "string" && honeypot.trim().length > 0) {
      throw new InquirySubmissionError(
        "We couldn't verify this inquiry. Please refresh the page and try again.",
      );
    }

    validateSubmissionTiming(requestBody.startedAt);

    if (registerSubmissionAttempt(identifier)) {
      return NextResponse.json(
        {
          error: "Too many inquiry attempts were received. Please wait a few minutes and try again.",
        },
        { status: 429 },
      );
    }

    const parsedPayload = parsePayload(payload);
    const fingerprint = createSubmissionFingerprint(parsedPayload);

    if (hasRecentSubmission(identifier, fingerprint)) {
      return NextResponse.json(
        {
          error:
            "This inquiry looks like it was just sent. Please wait a few minutes before submitting it again.",
        },
        { status: 429 },
      );
    }

    markSubmissionPending(identifier, fingerprint);

    let result: Awaited<ReturnType<typeof submitInquiry>>;

    try {
      const requestUrl = new URL(request.url);
      result = await submitInquiry(parsedPayload, requestUrl.origin);
    } catch (error) {
      clearPendingSubmission(identifier, fingerprint);
      throw error;
    }

    markSubmissionComplete(identifier, fingerprint);

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const message =
      isInquirySubmissionError(error)
        ? error.message
        : "We could not submit the inquiry right now. Please try again in a few minutes.";
    const status = isInquirySubmissionError(error) ? error.status : 500;

    if (!isInquirySubmissionError(error)) {
      console.error("Inquiry submission failed.", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }

    return NextResponse.json(
      {
        error: message,
      },
      { status },
    );
  }
}
