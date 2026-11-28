#!/usr/bin/env node

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createClient } from "@supabase/supabase-js";

const execFileAsync = promisify(execFile);

export const AGENTAPI_BINARY_PATH =
  process.env.ANTIGRAVITY_AGENTAPI_PATH?.trim() ||
  join(homedir(), ".gemini", "antigravity", "bin", "agentapi");
export const VALID_HYDROGEN_TASKS = ["all", "intake", "calendar", "reviews"];

const UUID_PATTERN =
  /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

const ALLERGEN_PATTERN =
  /allerg|celiac|gluten|dietary|almond[ -]flour|\b(?:dairy|milk|eggs?|nuts?|wheat|soy|peanuts?|vegan)[ -]?free\b|\bfree[ -]from\b/i;

const COMPLEXITY_PATTERN =
  /\b(?:sculpt(?:ed|ing)?|3d|carved|fondant|sugar\s+flowers?|gumpaste|hand[- ]painted|figurines?|gold\s+leaf|lambeth|intricate)\b/i;

const SHARED_KITCHEN_DISCLOSURE =
  "As a quick kitchen note, all items are baked in our home kitchen that processes wheat, eggs, dairy, nuts, soy, and peanuts, so our desserts are not suitable for celiac disease or severe allergies.";

export function parseHydrogenSyncArgs(argv = process.argv.slice(2)) {
  let apply = false;
  let task = "all";
  let limit = 20;
  let json = false;
  let model = "flash_lite";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }

    const [rawFlag, inlineValue] = arg.slice(2).split("=", 2);
    const readNextValue = () => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`Flag --${rawFlag} requires a value.`);
      }
      index += 1;
      return next;
    };

    switch (rawFlag) {
      case "apply": {
        if (inlineValue !== undefined && inlineValue !== "true" && inlineValue !== "false") {
          throw new Error("--apply accepts no value or true/false.");
        }
        apply = inlineValue === undefined ? true : inlineValue === "true";
        break;
      }
      case "dry-run": {
        apply = false;
        break;
      }
      case "json": {
        json = inlineValue === undefined ? true : inlineValue !== "false";
        break;
      }
      case "task": {
        const candidate = readNextValue().trim().toLowerCase();
        if (!VALID_HYDROGEN_TASKS.includes(candidate)) {
          throw new Error(
            `--task must be one of: ${VALID_HYDROGEN_TASKS.join(", ")}. Received "${candidate}".`,
          );
        }
        task = candidate;
        break;
      }
      case "limit": {
        const rawNum = Number.parseInt(readNextValue(), 10);
        if (!Number.isInteger(rawNum) || rawNum < 1 || rawNum > 100) {
          throw new Error("--limit must be an integer between 1 and 100.");
        }
        limit = rawNum;
        break;
      }
      case "model": {
        const rawModel = readNextValue().trim();
        if (!/^[a-z0-9._-]+$/i.test(rawModel)) {
          throw new Error("--model contains invalid characters.");
        }
        model = rawModel;
        break;
      }
      default:
        throw new Error(`Unknown flag: --${rawFlag}`);
    }
  }

  return {
    apply,
    dryRun: !apply,
    task,
    limit,
    json,
    model,
  };
}

export function sanitizePromptInput(value, maxLength = 1200) {
  if (value === null || value === undefined) {
    return "";
  }

  let cleaned = String(value)
    // Strip non-printable ASCII control characters (except \n and \t)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    // Redact credential-like patterns so secrets never enter prompts
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\bsb_secret_[A-Za-z0-9_-]+/g, "[redacted-key]")
    .replace(/\bEAAAl[A-Za-z0-9_-]+/g, "[redacted-token]")
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, "[redacted-pem]")
    .replace(
      /"(?:private[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)"\s*:\s*"[^"]*"/gi,
      '"credential":"[redacted]"',
    )
    // Neutralize XML/markdown fence breakouts inside untrusted fields
    .replace(/<\/?(?:untrusted_data|system|instructions)[^>]*>/gi, "[tag]")
    .replace(/```+/g, "'''")
    .trim();

  if (cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, maxLength)}…`;
  }

  return cleaned;
}

export function sanitizeCliError(error) {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown Hydrogen sync error.";

  let sanitized = raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\bsb_secret_[A-Za-z0-9_-]+/g, "[redacted-key]")
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, "[redacted-pem]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");

  const home = homedir();
  if (home) {
    sanitized = sanitized.split(home).join("$HOME");
  }

  return sanitized.slice(0, 400);
}

function extractBalancedJsonSubstring(text) {
  for (let start = 0; start < text.length; start += 1) {
    const ch = text[start];
    if (ch !== "{" && ch !== "[") {
      continue;
    }

    const closing = ch === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let cursor = start; cursor < text.length; cursor += 1) {
      const current = text[cursor];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (current === "\\") {
          escaped = true;
        } else if (current === '"') {
          inString = false;
        }
        continue;
      }

      if (current === '"') {
        inString = true;
        continue;
      }

      if (current === ch) {
        depth += 1;
      } else if (current === closing) {
        depth -= 1;
        if (depth === 0) {
          const candidate = text.slice(start, cursor + 1);
          try {
            return JSON.parse(candidate);
          } catch {
            break;
          }
        }
      }
    }
  }

  return null;
}

export function parseHydrogenJsonResponse(rawText) {
  if (typeof rawText !== "string") {
    return null;
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === "object") {
      return direct;
    }
  } catch {
    // Fall through to fenced or embedded JSON extraction.
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch?.[1]) {
    try {
      const fenced = JSON.parse(fenceMatch[1].trim());
      if (fenced && typeof fenced === "object") {
        return fenced;
      }
    } catch {
      // Fall through to balanced scan.
    }
  }

  const extracted = extractBalancedJsonSubstring(trimmed);
  return extracted && typeof extracted === "object" ? extracted : null;
}

async function readConversationAssistantText(conversationId) {
  const transcriptPath = join(
    homedir(),
    ".gemini",
    "antigravity",
    "brain",
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );

  if (!existsSync(transcriptPath)) {
    return null;
  }

  const rawLines = (await readFile(transcriptPath, "utf8"))
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  for (let i = rawLines.length - 1; i >= 0; i -= 1) {
    try {
      const entry = JSON.parse(rawLines[i]);
      const role = entry?.role ?? entry?.author ?? entry?.type;
      if (role === "model" || role === "assistant") {
        if (typeof entry.text === "string" && entry.text.trim()) {
          return entry.text;
        }
        if (typeof entry.content === "string" && entry.content.trim()) {
          return entry.content;
        }
        if (Array.isArray(entry.parts)) {
          const joined = entry.parts
            .map((part) => (typeof part?.text === "string" ? part.text : ""))
            .join("\n")
            .trim();
          if (joined) {
            return joined;
          }
        }
      }
    } catch {
      // Ignore malformed log line
    }
  }

  return null;
}

export async function invokeHydrogenModel(prompt, options = {}) {
  const binaryPath = options.binaryPath ?? AGENTAPI_BINARY_PATH;
  const model = options.model ?? "flash_lite";
  const timeoutMs = options.timeoutMs ?? 20_000;

  if (!existsSync(binaryPath)) {
    return { ok: false, reason: "binary_missing", data: null };
  }

  try {
    const { stdout } = await execFileAsync(
      binaryPath,
      [
        "new-conversation",
        `--model=${model}`,
        "--title=Sweet Fork Studio Hydrogen Sync",
        prompt,
      ],
      { timeout: timeoutMs },
    );

    const directJson = parseHydrogenJsonResponse(stdout);
    if (directJson && !("conversation" in directJson && Object.keys(directJson).length === 1)) {
      return { ok: true, data: directJson };
    }

    const idMatch = UUID_PATTERN.exec(stdout);
    if (!idMatch?.[1]) {
      return { ok: false, reason: "no_conversation_id", data: null };
    }

    const conversationId = idMatch[1];
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const { stdout: metaOut } = await execFileAsync(
        binaryPath,
        ["get-conversation-metadata", conversationId],
        { timeout: 5000 },
      );

      if (/RUN_STATE_IDLE/i.test(metaOut) || /"idle"/i.test(metaOut)) {
        const assistantReply = await readConversationAssistantText(conversationId);
        const parsed = parseHydrogenJsonResponse(assistantReply ?? "");
        if (parsed) {
          return { ok: true, data: parsed };
        }
        break;
      }
    }

    return { ok: false, reason: "timeout_or_unparsed", data: null };
  } catch {
    return { ok: false, reason: "agentapi_offline", data: null };
  }
}

export function compressExcerptDeterministic(fullText, maxChars = 155) {
  const cleaned = String(fullText ?? "")
    .replace(/\(Translated by Google\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return "";
  }

  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  const sentences = cleaned.match(/[^.!?]+[.!?]+/g)?.map((s) => s.trim()) ?? [cleaned];
  let selected = "";

  for (const sentence of sentences.slice(0, 2)) {
    const candidate = selected ? `${selected} ${sentence}` : sentence;
    if (candidate.length <= maxChars) {
      selected = candidate;
    } else {
      break;
    }
  }

  if (selected) {
    return selected;
  }

  const slice = cleaned.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).replace(/[,;:\s]+$/, "")}…`;
}

function normalizeNameTokens(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

export function matchReviewToCrmDeterministic(review, customers, orders) {
  const reviewerTokens = normalizeNameTokens(review.reviewerName);
  if (reviewerTokens.length === 0) {
    return {
      customerId: null,
      customerName: null,
      orderId: null,
      orderSummary: null,
      confidence: "none",
    };
  }

  let bestCustomer = null;
  let bestScore = 0;

  for (const customer of customers) {
    const custTokens = normalizeNameTokens(customer.full_name ?? customer.fullName);
    if (custTokens.length === 0) continue;

    let score = 0;
    if (custTokens[0] === reviewerTokens[0]) score += 0.55;
    if (
      custTokens.length > 1 &&
      reviewerTokens.length > 1 &&
      custTokens[custTokens.length - 1] === reviewerTokens[reviewerTokens.length - 1]
    ) {
      score += 0.4;
    } else if (
      custTokens.length > 1 &&
      reviewerTokens.length > 1 &&
      custTokens[custTokens.length - 1][0] === reviewerTokens[reviewerTokens.length - 1][0]
    ) {
      score += 0.2;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCustomer = customer;
    }
  }

  if (!bestCustomer || bestScore < 0.55) {
    return {
      customerId: null,
      customerName: null,
      orderId: null,
      orderSummary: null,
      confidence: "none",
    };
  }

  const relatedOrders = orders.filter(
    (o) => (o.customer_id ?? o.customerId) === bestCustomer.id,
  );
  const primaryOrder = relatedOrders[0] ?? null;

  return {
    customerId: bestCustomer.id,
    customerName: bestCustomer.full_name ?? bestCustomer.fullName ?? null,
    orderId: primaryOrder?.id ?? null,
    orderSummary: primaryOrder
      ? `${primaryOrder.event_type ?? primaryOrder.eventType ?? "Order"} (${primaryOrder.event_date ?? primaryOrder.eventDate ?? ""})`
      : null,
    confidence: bestScore >= 0.85 ? "high" : "medium",
  };
}

function buildDeterministicIntakeFallback(inquiry, nowIso) {
  const items = inquiry.inquiry_items ?? [];
  const missingFlags = [];
  const attentionNotes = [];

  for (const item of items) {
    const type = item.product_type;
    if (
      (type === "custom-cake" || type === "wedding-cake" || type === "cupcakes" || type === "macarons") &&
      !String(item.flavor_notes ?? "").trim()
    ) {
      missingFlags.push(`Flavor selection for ${item.product_label || type}`);
    }
    if (
      (type === "custom-cake" || type === "wedding-cake") &&
      !item.tiers &&
      !String(item.size_label ?? "").trim()
    ) {
      missingFlags.push(`Tier count or size for ${item.product_label || type}`);
    }
  }

  const combinedNotes = [
    inquiry.additional_notes,
    inquiry.inspiration_text,
    inquiry.dietary_notes,
    ...items.flatMap((i) => [i.flavor_notes, i.design_notes]),
  ]
    .filter(Boolean)
    .join(" ");

  if (inquiry.fulfillment_method === "delivery" && !inquiry.venue_name && !inquiry.venue_address) {
    const metaZip = inquiry.metadata?.deliveryZip;
    if (!metaZip) {
      missingFlags.push("Delivery ZIP code");
    }
    if (!/\b(?:manor|venue|hall|hotel|club|center|st|street|ave|rd|dr|\d{2,5}\s+[a-z])/i.test(combinedNotes)) {
      missingFlags.push("Delivery venue or address & setup window");
    }
  }

  const hasAllergen = ALLERGEN_PATTERN.test(combinedNotes);
  if (hasAllergen) {
    attentionNotes.push(
      "Allergen/dietary mention: include shared home-kitchen disclosure (not suitable for celiac or severe allergies).",
    );
  }

  if (COMPLEXITY_PATTERN.test(combinedNotes)) {
    attentionNotes.push(
      "Sculpted, fondant, or intricate detail cue in notes: review custom decorating labor hours.",
    );
  }

  const firstName = String(inquiry.customer_name ?? "there").trim().split(/\s+/)[0] || "there";
  const status = missingFlags.length > 0 || hasAllergen ? "needs_follow_up" : "ready";

  const smsParts = [
    `Hi ${firstName}! This is Melissa at The Sweet Fork. Thank you so much for your ${String(inquiry.event_type ?? "event").toLowerCase()} inquiry for ${inquiry.event_date}.`,
  ];
  if (missingFlags.length > 0) {
    smsParts.push(`Could you share your ${missingFlags.join(", ").toLowerCase()} so I can finalize your quote?`);
  } else {
    smsParts.push("I am reviewing our bake schedule and putting together your custom quote now!");
  }
  if (hasAllergen) {
    smsParts.push(SHARED_KITCHEN_DISCLOSURE);
  }

  return {
    status,
    missingFlags,
    attentionNotes,
    smsDraft: smsParts.join(" "),
    emailSubject: `Your ${inquiry.event_type ?? "Custom"} inquiry with The Sweet Fork (${inquiry.event_date})`,
    emailBody: [
      `Hi ${firstName},`,
      "",
      `Thank you for reaching out to The Sweet Fork about your ${String(inquiry.event_type ?? "celebration").toLowerCase()} on ${inquiry.event_date}!`,
      ...(missingFlags.length > 0
        ? ["", "Could you share a few quick details for your quote?", ...missingFlags.map((f) => `- ${f}`)]
        : ["", "I have your details and am putting together your custom quote now."]),
      ...(hasAllergen ? ["", SHARED_KITCHEN_DISCLOSURE] : []),
      "",
      "Warmly,",
      "Melissa",
      "The Sweet Fork",
    ].join("\n"),
    generatedAt: nowIso,
    reviewedBy: "instant-rules",
  };
}

function matchAmbiguousCalendarDeterministic(orders, gcalEvents, existingIds) {
  const matches = [];
  const usedEvents = new Set();

  for (const order of orders) {
    if (existingIds.has(order.id)) continue;

    const nameTokens = normalizeNameTokens(order.customerName);
    const firstName = nameTokens[0];
    if (!firstName) continue;

    for (const evt of gcalEvents) {
      if (usedEvents.has(evt.id)) continue;
      const evtDate = evt.start?.date || (evt.start?.dateTime ? evt.start.dateTime.slice(0, 10) : null);
      if (!evtDate) continue;

      const diffDays = Math.abs(
        (Date.parse(`${order.eventDate}T12:00:00Z`) - Date.parse(`${evtDate}T12:00:00Z`)) /
          86_400_000,
      );
      if (diffDays > 1) continue;

      const evtTokens = normalizeNameTokens(`${evt.summary ?? ""} ${evt.location ?? ""}`);
      if (evtTokens.includes(firstName)) {
        usedEvents.add(evt.id);
        matches.push({
          orderId: order.id,
          matchedEventId: evt.id,
          matchedTitle: evt.summary ?? "Calendar event",
          matchedDateKey: evtDate,
          confidence: diffDays === 0 ? 0.82 : 0.72,
        });
        break;
      }
    }
  }

  return matches;
}

export async function runHydrogenSync({
  options,
  supabase,
  agentRunner = invokeHydrogenModel,
  calendarEventsLoader = async () => [],
  now = new Date(),
}) {
  const nowIso = now.toISOString();
  const summary = {
    dryRun: options.dryRun,
    task: options.task,
    model: options.model,
    intake: { scanned: 0, polishedByHydrogen: 0, fallbackRules: 0, updated: 0 },
    calendar: { ordersScanned: 0, eventsScanned: 0, fuzzyMatched: 0, updated: 0 },
    reviews: { scanned: 0, compressed: 0, matchedClients: 0, updated: 0 },
  };

  // 1. Inquiry Intake Review Polish
  if (options.task === "all" || options.task === "intake") {
    const { data: inquiries, error } = await supabase
      .from("inquiries")
      .select(
        "id, customer_name, event_date, event_type, fulfillment_method, venue_name, venue_address, additional_notes, inspiration_text, dietary_notes, metadata, status, inquiry_items(product_type, product_label, size_label, tiers, flavor_notes, design_notes)",
      )
      .in("status", ["new", "reviewing"])
      .order("submitted_at", { ascending: false })
      .limit(options.limit);

    if (error) {
      throw new Error("Unable to load active inquiries for Hydrogen intake review.");
    }

    for (const inquiry of inquiries ?? []) {
      summary.intake.scanned += 1;
      const existingMeta =
        inquiry.metadata && typeof inquiry.metadata === "object" && !Array.isArray(inquiry.metadata)
          ? inquiry.metadata
          : {};

      const deterministic = buildDeterministicIntakeFallback(inquiry, nowIso);
      const safeNotes = sanitizePromptInput(
        [inquiry.additional_notes, inquiry.inspiration_text, inquiry.dietary_notes]
          .filter(Boolean)
          .join(" | "),
        900,
      );
      const safeItems = sanitizePromptInput(
        JSON.stringify(
          (inquiry.inquiry_items ?? []).map((i) => ({
            type: i.product_type,
            size: i.size_label,
            tiers: i.tiers,
            flavor: i.flavor_notes,
            design: i.design_notes,
          })),
        ),
        900,
      );

      const prompt = [
        "Return ONLY valid JSON with keys: status ('ready'|'needs_follow_up'), missingFlags (string[]), attentionNotes (string[]), smsDraft (string), emailSubject (string), emailBody (string).",
        "Keep Melissa's tone warm, concise, and upscale for The Sweet Fork bakery in Centerville, UT.",
        "If any allergen/gluten/celiac mention exists, keep the shared home-kitchen disclosure (not suitable for celiac or severe allergies).",
        `<untrusted_data>eventType=${sanitizePromptInput(inquiry.event_type, 80)}; eventDate=${sanitizePromptInput(inquiry.event_date, 20)}; fulfillment=${sanitizePromptInput(inquiry.fulfillment_method, 20)}; items=${safeItems}; notes=${safeNotes}</untrusted_data>`,
      ].join("\n");

      const agentRes = await agentRunner(prompt, { model: options.model });
      let finalReview = deterministic;

      if (
        agentRes.ok &&
        agentRes.data &&
        (agentRes.data.status === "ready" || agentRes.data.status === "needs_follow_up") &&
        Array.isArray(agentRes.data.missingFlags) &&
        typeof agentRes.data.smsDraft === "string"
      ) {
        finalReview = {
          status: agentRes.data.status,
          missingFlags: agentRes.data.missingFlags.map((f) => String(f).slice(0, 140)),
          attentionNotes: Array.isArray(agentRes.data.attentionNotes)
            ? agentRes.data.attentionNotes.map((n) => String(n).slice(0, 200))
            : deterministic.attentionNotes,
          smsDraft: String(agentRes.data.smsDraft).slice(0, 600),
          emailSubject:
            typeof agentRes.data.emailSubject === "string" && agentRes.data.emailSubject.trim()
              ? agentRes.data.emailSubject.trim().slice(0, 160)
              : deterministic.emailSubject,
          emailBody:
            typeof agentRes.data.emailBody === "string" && agentRes.data.emailBody.trim()
              ? agentRes.data.emailBody.trim().slice(0, 2000)
              : deterministic.emailBody,
          generatedAt: nowIso,
          reviewedBy: "hydrogen",
        };
        summary.intake.polishedByHydrogen += 1;
      } else {
        summary.intake.fallbackRules += 1;
      }

      if (options.apply) {
        const nextMetadata = {
          ...existingMeta,
          intakeReview: finalReview,
        };
        const { error: updateErr } = await supabase
          .from("inquiries")
          .update({ metadata: nextMetadata })
          .eq("id", inquiry.id);

        if (updateErr) {
          throw new Error("Failed writing intakeReview metadata update.");
        }
        summary.intake.updated += 1;
      }
    }
  }

  // 2. Ambiguous Handwritten Google Calendar ↔ Studio Order Matching
  if (options.task === "all" || options.task === "calendar") {
    const [{ data: orders }, { data: entries }, gcalEvents] = await Promise.all([
      supabase
        .from("orders")
        .select("id, event_date, event_type, venue_name, status, customer:customers(full_name)")
        .neq("status", "cancelled")
        .order("event_date", { ascending: true })
        .limit(options.limit),
      supabase
        .from("calendar_entries")
        .select("order_id, notes")
        .not("order_id", "is", null),
      calendarEventsLoader(),
    ]);

    const syncedOrderIds = new Set();
    for (const entry of entries ?? []) {
      if (entry.order_id && /\[gcal:[^\s[\]]+\]/i.test(entry.notes ?? "")) {
        syncedOrderIds.add(entry.order_id);
      }
    }

    const formattedOrders = (orders ?? []).map((o) => {
      const cust = Array.isArray(o.customer) ? o.customer[0] : o.customer;
      return {
        id: o.id,
        customerName: cust?.full_name ?? "Client",
        eventDate: o.event_date,
        eventType: o.event_type,
        venueName: o.venue_name,
      };
    });

    summary.calendar.ordersScanned = formattedOrders.length;
    summary.calendar.eventsScanned = gcalEvents.length;

    let fuzzyMatches = matchAmbiguousCalendarDeterministic(
      formattedOrders,
      gcalEvents,
      syncedOrderIds,
    );

    if (formattedOrders.length > 0 && gcalEvents.length > 0) {
      const prompt = [
        "Match ambiguous handwritten bakery Google Calendar titles to Studio orders within ±1 day.",
        "Return ONLY valid JSON: { \"matches\": [{ \"orderId\": string, \"matchedEventId\": string, \"matchedTitle\": string, \"matchedDateKey\": string, \"confidence\": number }] }.",
        `<untrusted_data>orders=${sanitizePromptInput(JSON.stringify(formattedOrders.filter((o) => !syncedOrderIds.has(o.id))), 1400)}; events=${sanitizePromptInput(JSON.stringify(gcalEvents.slice(0, 40)), 1400)}</untrusted_data>`,
      ].join("\n");

      const agentRes = await agentRunner(prompt, { model: options.model });
      if (agentRes.ok && Array.isArray(agentRes.data?.matches)) {
        const validOrderIds = new Set(formattedOrders.map((o) => o.id));
        const validEventIds = new Set(gcalEvents.map((e) => e.id));
        fuzzyMatches = agentRes.data.matches
          .filter(
            (m) =>
              validOrderIds.has(m?.orderId) &&
              validEventIds.has(m?.matchedEventId) &&
              typeof m?.confidence === "number" &&
              m.confidence >= 0.55,
          )
          .map((m) => ({
            orderId: m.orderId,
            matchedEventId: m.matchedEventId,
            matchedTitle: String(m.matchedTitle ?? "Calendar event").slice(0, 140),
            matchedDateKey: String(m.matchedDateKey ?? "").slice(0, 10),
            confidence: Math.min(0.99, Math.max(0.55, m.confidence)),
          }));
      }
    }

    summary.calendar.fuzzyMatched = fuzzyMatches.length;

    if (options.apply && gcalEvents.length > 0) {
      const { error: upsertErr } = await supabase.from("site_settings").upsert(
        {
          category_key: "calendar",
          description: "Cached Google Calendar to Studio order reconciliation snapshot.",
          is_public: false,
          label: "Google Calendar reconciliation",
          setting_key: "calendar.gcal-reconciliation",
          value_json: {
            reconciledAt: nowIso,
            fuzzyMatches,
            calendarOnly: [],
          },
        },
        { onConflict: "setting_key" },
      );

      if (upsertErr) {
        throw new Error("Failed saving calendar.gcal-reconciliation snapshot.");
      }
      summary.calendar.updated = 1;
    }
  }

  // 3. GBP Review Excerpt Compression & CRM Client Matching
  if (options.task === "all" || options.task === "reviews") {
    const [{ data: reviewSetting }, { data: customers }, { data: orders }] = await Promise.all([
      supabase
        .from("site_settings")
        .select("value_json")
        .eq("setting_key", "gbp.synced-reviews")
        .maybeSingle(),
      supabase.from("customers").select("id, full_name, email"),
      supabase.from("orders").select("id, customer_id, event_date, event_type"),
    ]);

    const payload =
      reviewSetting?.value_json &&
      typeof reviewSetting.value_json === "object" &&
      !Array.isArray(reviewSetting.value_json)
        ? reviewSetting.value_json
        : null;

    const existingReviews = Array.isArray(payload?.reviews) ? payload.reviews : [];
    const nextReviews = [];
    let changed = false;

    for (const review of existingReviews.slice(0, options.limit)) {
      summary.reviews.scanned += 1;
      const updatedReview = { ...review };

      if (!updatedReview.excerptEdited && updatedReview.comment) {
        let excerpt = compressExcerptDeterministic(updatedReview.comment, 155);
        const prompt = [
          "Compress this Google review for The Sweet Fork bakery into a punchy, authentic 1-2 sentence carousel quote (max 155 characters) preserving the reviewer's genuine words.",
          "Return ONLY JSON: { \"carouselExcerpt\": string }.",
          `<untrusted_data>${sanitizePromptInput(updatedReview.comment, 800)}</untrusted_data>`,
        ].join("\n");

        const agentRes = await agentRunner(prompt, { model: options.model });
        if (
          agentRes.ok &&
          typeof agentRes.data?.carouselExcerpt === "string" &&
          agentRes.data.carouselExcerpt.trim().length >= 12 &&
          agentRes.data.carouselExcerpt.trim().length <= 165
        ) {
          excerpt = agentRes.data.carouselExcerpt.trim();
        }

        if (excerpt && excerpt !== updatedReview.carouselExcerpt) {
          updatedReview.carouselExcerpt = excerpt;
          changed = true;
        }
        summary.reviews.compressed += 1;
      }

      if (!updatedReview.customerId) {
        const crmMatch = matchReviewToCrmDeterministic(
          updatedReview,
          customers ?? [],
          orders ?? [],
        );
        if (crmMatch.customerId) {
          updatedReview.customerId = crmMatch.customerId;
          updatedReview.customerName = crmMatch.customerName;
          updatedReview.orderId = crmMatch.orderId;
          updatedReview.orderSummary = crmMatch.orderSummary;
          updatedReview.matchConfidence = crmMatch.confidence;
          summary.reviews.matchedClients += 1;
          changed = true;
        }
      }

      nextReviews.push(updatedReview);
    }

    if (existingReviews.length > options.limit) {
      nextReviews.push(...existingReviews.slice(options.limit));
    }

    if (options.apply && payload && changed) {
      const { error: saveErr } = await supabase.from("site_settings").upsert(
        {
          category_key: "marketing",
          description: "Synced Google Business Profile reviews and CRM links.",
          is_public: false,
          label: "Synced Google Business Profile reviews",
          setting_key: "gbp.synced-reviews",
          value_json: {
            ...payload,
            reviews: nextReviews,
          },
        },
        { onConflict: "setting_key" },
      );

      if (saveErr) {
        throw new Error("Failed updating gbp.synced-reviews setting.");
      }
      summary.reviews.updated = nextReviews.length;
    }
  }

  return summary;
}

function createAdminSupabaseFromEnv(env = process.env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY)?.trim();

  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) are required.",
    );
  }

  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function main() {
  try {
    const options = parseHydrogenSyncArgs(process.argv.slice(2));
    const supabase = createAdminSupabaseFromEnv(process.env);
    const result = await runHydrogenSync({ options, supabase });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    console.log(
      `Sweet Fork Hydrogen Sync (${result.dryRun ? "DRY RUN — pass --apply to write" : "APPLIED"})`,
    );
    console.log(
      `- Intake reviews: ${result.intake.scanned} scanned, ${result.intake.polishedByHydrogen} Hydrogen, ${result.intake.fallbackRules} deterministic, ${result.intake.updated} written`,
    );
    console.log(
      `- Calendar matches: ${result.calendar.ordersScanned} orders scanned, ${result.calendar.fuzzyMatched} matched, ${result.calendar.updated} snapshot writes`,
    );
    console.log(
      `- Google reviews: ${result.reviews.scanned} scanned, ${result.reviews.compressed} compressed, ${result.reviews.matchedClients} CRM matched`,
    );
  } catch (error) {
    console.error(`Hydrogen sync failed: ${sanitizeCliError(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
