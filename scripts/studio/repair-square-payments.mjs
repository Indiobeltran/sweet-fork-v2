#!/usr/bin/env node
/**
 * Idempotent, dry-run-by-default repair script for Sweet Fork v2 Square payment rows.
 *
 * Usage:
 *   node scripts/studio/repair-square-payments.mjs             # --dry-run (default, zero writes)
 *   node scripts/studio/repair-square-payments.mjs --dry-run   # explicit dry-run
 *   node scripts/studio/repair-square-payments.mjs --apply     # apply verified changes
 *   node scripts/studio/repair-square-payments.mjs --json      # JSON report output
 *
 * Safety rules:
 * - Never deletes any row (always voids duplicates with status='voided').
 * - Verifies linked tenders against the live Square API before rewriting keys.
 * - Skips and reports anything ambiguous rather than guessing.
 * - Safe to run BEFORE or AFTER migrations 20261128180000..182000 (detects whether
 *   rental columns, tip enum, and signed refund constraints exist and defers
 *   post-migration-only steps cleanly if run pre-migration).
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const SQUARE_API_VERSION = "2025-01-23";

export const REPAIR_IDS = {
  bethanyPayments: [
    "f13671bf-f092-4e1d-b7c0-24c9ab07917a",
    "3b01c4d4-1d08-4631-92df-136abed12981",
  ],
  erinSep26Payments: [
    "c1d493c5-f19e-43bf-8e4f-afe56e56f53a",
    "6a94079a-fed1-4342-841c-3a03c855e0a1",
  ],
  inspectCustomerNames: ["Janiel", "Katie", "Lily"],
  melanie: {
    balancePaymentId: "87c17803-1c3b-459b-bbec-d56e4a8eaf55",
    balanceSquareId: "cvh6rrIpWIL2bp2UVawUALh331bZY",
    depositPaymentId: "9a967ae5-ab7a-4f6d-9e2b-d0dc7cd988d3",
    depositSquareId: "a84MUTarTXFBrkboE9g9NNrdicbZY",
    orderId: "2a54bb8d-61b9-47d3-a2b5-99ccef962cc5",
    tipAmount: 20,
    tipFallbackPaidAt: "2026-11-07T17:50:00.000Z",
    tipIntentId: "sq-tip:cvh6rrIpWIL2bp2UVawUALh331bZY",
  },
  sharedKeyRewritePairs: [
    {
      label: "Deja",
      paymentIds: [
        "d3b8e338-e584-4b2a-a795-a2daa36a933a",
        "5053e7d6-5197-407d-9ea5-1e84dffb4c83",
      ],
    },
    {
      label: "Erin Aug 3",
      paymentIds: [
        "feb2fd87-8bd5-442b-8c3d-7e7fca47454e",
        "8c671095-4d83-4c1e-a3de-b99540147d17",
      ],
    },
    {
      label: "Hendy",
      paymentIds: [
        "ece5d181-b76f-4ebf-a402-fe40588ae734",
        "b9c0a50d-b39a-44ed-82d6-0ffeca7160fe",
      ],
    },
    {
      label: "Marissa",
      paymentIds: [
        "476cddd0-082a-4e69-be58-d7d93e8b8867",
        "c10d2201-5973-45fe-9bba-d6579c0f64cd",
      ],
    },
    {
      label: "Tiffany",
      paymentIds: [
        "e48d979a-a924-4d93-b3c9-2de832878653",
        "41da557b-8afe-4f88-ba58-c9c3142ed342",
      ],
    },
    {
      label: "Tricia",
      paymentIds: [
        "d6592b58-26ff-40d4-92b4-5e394507488d",
        "b76d010c-6d1c-42c0-a551-1e6b733786de",
      ],
    },
  ],
  tara: {
    balancePaymentId: "73231e65-65dc-4733-a6d5-6db5a4f17334",
    balanceSquareId: "yKvXiyCC8sKqq4dYVajC9lKFt0eZY",
    depositPaymentId: "45cb5009-a957-4dcc-89f4-98b711523339",
    depositSquareId: "Os1VC0cpfMICMnnvV4EANAn6j4OZY",
    duplicateVoidPaymentId: "53d0b39c-09d9-4a44-adb8-4f0ed9ad5f3f",
    orderId: "6c6b74bd-7e17-40ce-be69-a9963c6a63f2",
    refundPaymentId: "76f11d79-9722-40d6-9bd6-13e40d7b1306",
    rental: {
      depositAmount: 0,
      item: "Macaron tower stand",
      note: "$30 fee waived",
      returnBy: "2026-11-21",
      returned: false,
    },
  },
};

export function parseRepairArgs(argv) {
  let apply = false;
  let json = false;
  for (const arg of argv) {
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--dry-run") {
      apply = false;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      return { apply: false, help: true, json: false };
    } else {
      throw new Error(`Unknown argument: ${arg}. Use --dry-run (default), --apply, or --json.`);
    }
  }
  return { apply, help: false, json };
}

export function assertCanApplyRepair({ apply, squareConfigured }) {
  if (apply && !squareConfigured) {
    throw new Error(
      "Refusing to run --apply without Square API access (square_api=false). Configure SQUARE_ACCESS_TOKEN so every tender is verified against Square before modifying records.",
    );
  }
}

function loadEnvLocalIfNeeded(env) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const envPath = path.join(repoRoot, ".env.local");
  if (!fs.existsSync(envPath)) {
    return;
  }
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    if (!key || env[key]) {
      continue;
    }
    let val = trimmed.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
}

function roundMoney(amount) {
  return Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
}

function isObjectRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getSquareBaseUrl(environment) {
  return environment === "sandbox"
    ? "https://connect.squareupsandbox.com"
    : "https://connect.squareup.com";
}

export function createSquareVerifier({ accessToken, environment = "production", fetchImpl = globalThis.fetch }) {
  const paymentCache = new Map();
  const orderCache = new Map();

  async function request(apiPath) {
    if (!accessToken) {
      return { data: null, ok: false, reason: "SQUARE_ACCESS_TOKEN not configured" };
    }
    const res = await fetchImpl(`${getSquareBaseUrl(environment)}${apiPath}`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "Square-Version": SQUARE_API_VERSION,
      },
      method: "GET",
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const detail =
        Array.isArray(data?.errors) && data.errors[0]?.detail
          ? String(data.errors[0].detail)
          : `HTTP ${res.status}`;
      return { data, ok: false, reason: detail };
    }
    return { data, ok: true, reason: null };
  }

  return {
    configured: Boolean(accessToken),

    async getPayment(paymentId) {
      if (!paymentId) {
        return null;
      }
      if (paymentCache.has(paymentId)) {
        return paymentCache.get(paymentId);
      }
      const res = await request(`/v2/payments/${encodeURIComponent(paymentId)}`);
      if (!res.ok || !isObjectRecord(res.data?.payment)) {
        paymentCache.set(paymentId, null);
        return null;
      }
      const p = res.data.payment;
      const amountCents = Number(p.amount_money?.amount ?? 0);
      const tipCents = Number(p.tip_money?.amount ?? 0);
      const totalCents = Number(p.total_money?.amount ?? amountCents + tipCents);
      const normalized = {
        amountCents,
        createdAt: typeof p.created_at === "string" ? p.created_at : null,
        id: String(p.id),
        orderId: typeof p.order_id === "string" ? p.order_id : null,
        principalDollars: roundMoney(amountCents / 100),
        status: typeof p.status === "string" ? p.status : "UNKNOWN",
        tipCents,
        tipDollars: roundMoney(tipCents / 100),
        totalDollars: roundMoney(totalCents / 100),
      };
      paymentCache.set(paymentId, normalized);
      return normalized;
    },

    async getOrderTenders(squareOrderId) {
      if (!squareOrderId) {
        return [];
      }
      if (orderCache.has(squareOrderId)) {
        return orderCache.get(squareOrderId);
      }
      const res = await request(`/v2/orders/${encodeURIComponent(squareOrderId)}`);
      if (!res.ok || !isObjectRecord(res.data?.order)) {
        orderCache.set(squareOrderId, []);
        return [];
      }
      const tendersRaw = Array.isArray(res.data.order.tenders) ? res.data.order.tenders : [];
      const tenders = tendersRaw
        .filter((t) => isObjectRecord(t) && (t.payment_id || t.id))
        .map((t) => {
          const amountCents = Number(t.amount_money?.amount ?? 0);
          const tipCents = Number(t.tip_money?.amount ?? 0);
          return {
            amountCents,
            createdAt: typeof t.created_at === "string" ? t.created_at : null,
            id: String(t.payment_id || t.id),
            principalDollars: roundMoney(Math.max(0, amountCents - tipCents) / 100),
            tipCents,
            tipDollars: roundMoney(tipCents / 100),
            totalDollars: roundMoney(amountCents / 100),
          };
        });
      orderCache.set(squareOrderId, tenders);
      return tenders;
    },

    async searchPaymentsByWindow({ amountDollars, referenceIso }) {
      if (!accessToken || !referenceIso) {
        return [];
      }
      const center = new Date(referenceIso);
      if (Number.isNaN(center.getTime())) {
        return [];
      }
      const begin = new Date(center.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
      const end = new Date(center.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString();
      const params = new URLSearchParams({
        begin_time: begin,
        end_time: end,
        limit: "100",
      });
      const res = await request(`/v2/payments?${params.toString()}`);
      if (!res.ok || !Array.isArray(res.data?.payments)) {
        return [];
      }
      return res.data.payments
        .filter((p) => isObjectRecord(p) && p.status === "COMPLETED")
        .map((p) => {
          const amountCents = Number(p.amount_money?.amount ?? 0);
          const tipCents = Number(p.tip_money?.amount ?? 0);
          return {
            amountCents,
            createdAt: typeof p.created_at === "string" ? p.created_at : null,
            id: String(p.id),
            orderId: typeof p.order_id === "string" ? p.order_id : null,
            principalDollars: roundMoney(amountCents / 100),
            tipCents,
            tipDollars: roundMoney(tipCents / 100),
          };
        })
        .filter((p) => Math.abs(p.principalDollars - Number(amountDollars)) <= 0.01);
    },
  };
}

function isCanonicalSquareKey(key) {
  return typeof key === "string" && /^sq-(pay|tip):[A-Za-z0-9_-]{12,}$/.test(key.trim());
}

/**
 * Pure repair planner so both live runs and unit tests execute identical decision logic.
 */
export async function buildRepairPlan({
  customers = [],
  orders = [],
  payments = [],
  schemaCapabilities = { hasRentalColumns: true, hasSignedRefundsAndTip: true },
  squareVerifier,
}) {
  const actions = [];
  const skipped = [];
  const reports = [];

  const orderById = new Map(orders.map((o) => [o.id, o]));
  const paymentById = new Map(payments.map((p) => [p.id, p]));
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const plannedPaymentUpdates = new Map();

  function queuePaymentUpdate(paymentId, patch, reason, requiresPostMigration = false) {
    const existing = paymentById.get(paymentId);
    if (!existing) {
      skipped.push({ id: paymentId, reason: `Payment row not found in database (${reason}).` });
      return;
    }

    const diff = {};
    for (const [field, value] of Object.entries(patch)) {
      if (existing[field] !== value) {
        diff[field] = value;
      }
    }
    if (Object.keys(diff).length === 0) {
      return;
    }

    const merged = { ...(plannedPaymentUpdates.get(paymentId) ?? {}), ...diff };
    plannedPaymentUpdates.set(paymentId, merged);
    actions.push({
      before: Object.fromEntries(Object.keys(diff).map((k) => [k, existing[k]])),
      id: paymentId,
      patch: diff,
      reason,
      requiresPostMigration,
      table: "payments",
      type: "update",
    });
  }

  // 1) Tara (order 6c6b74bd-7e17-40ce-be69-a9963c6a63f2)
  const taraOrder = orderById.get(REPAIR_IDS.tara.orderId);
  if (taraOrder) {
    const dupRow = paymentById.get(REPAIR_IDS.tara.duplicateVoidPaymentId);
    if (dupRow && dupRow.status !== "voided") {
      const existingNotes = typeof dupRow.notes === "string" ? dupRow.notes.trim() : "";
      const voidNote = "Voided duplicate $90 row created by 2026-11-28 sync.";
      queuePaymentUpdate(
        dupRow.id,
        {
          notes: existingNotes.includes(voidNote)
            ? existingNotes
            : [existingNotes, voidNote].filter(Boolean).join(" | "),
          provider_intent_id: null,
          status: "voided",
        },
        "Tara: void duplicate $90 payment from 2026-11-28 sync",
      );
    }

    const refundRow = paymentById.get(REPAIR_IDS.tara.refundPaymentId);
    if (refundRow) {
      if (!schemaCapabilities.hasSignedRefundsAndTip) {
        skipped.push({
          id: refundRow.id,
          reason:
            "Tara refund row requires migration 20261128182000 (signed refund constraint) before setting amount = -90.",
        });
      } else {
        queuePaymentUpdate(
          refundRow.id,
          {
            amount: -90,
            payment_type: "refund",
            status: "paid",
          },
          "Tara: normalize refund row to amount -90, type refund, status paid",
          true,
        );
      }
    }

    // Verify Tara's deposit & balance against Square API before assigning keys
    const taraDepSq = await squareVerifier.getPayment(REPAIR_IDS.tara.depositSquareId);
    const taraBalSq = await squareVerifier.getPayment(REPAIR_IDS.tara.balanceSquareId);

    const taraDepRow = paymentById.get(REPAIR_IDS.tara.depositPaymentId);
    if (taraDepRow) {
      if (taraDepSq && Math.abs(taraDepSq.principalDollars - Math.abs(taraDepRow.amount)) <= 0.01) {
        queuePaymentUpdate(
          taraDepRow.id,
          {
            provider_intent_id: `sq-pay:${REPAIR_IDS.tara.depositSquareId}`,
            provider_name: "square",
            reference_code: REPAIR_IDS.tara.depositSquareId,
            ...(taraDepSq.createdAt && !taraDepRow.paid_at ? { paid_at: taraDepSq.createdAt } : {}),
          },
          "Tara: verified deposit key against Square tender",
        );
      } else {
        skipped.push({
          id: taraDepRow.id,
          reason: `Tara deposit Square verification failed or mismatched (${taraDepSq ? `Square $${taraDepSq.principalDollars}` : "not found in Square"}).`,
        });
      }
    }

    const taraBalRow = paymentById.get(REPAIR_IDS.tara.balancePaymentId);
    if (taraBalRow) {
      if (taraBalSq && Math.abs(taraBalSq.principalDollars - Math.abs(taraBalRow.amount)) <= 0.01) {
        queuePaymentUpdate(
          taraBalRow.id,
          {
            provider_intent_id: `sq-pay:${REPAIR_IDS.tara.balanceSquareId}`,
            provider_name: "square",
            reference_code: REPAIR_IDS.tara.balanceSquareId,
            ...(taraBalSq.createdAt && !taraBalRow.paid_at ? { paid_at: taraBalSq.createdAt } : {}),
          },
          "Tara: verified balance key against Square tender",
        );
      } else {
        skipped.push({
          id: taraBalRow.id,
          reason: `Tara balance Square verification failed or mismatched (${taraBalSq ? `Square $${taraBalSq.principalDollars}` : "not found in Square"}).`,
        });
      }
    }

    // Tara order net, squareOrderId fix, and towerRental migration
    const verifiedTaraSquareOrderId = taraDepSq?.orderId ?? taraBalSq?.orderId ?? null;
    const currentMeta = isObjectRecord(taraOrder.metadata) ? { ...taraOrder.metadata } : {};
    const nextMeta = { ...currentMeta };
    let metaChanged = false;

    if (verifiedTaraSquareOrderId && currentMeta.squareOrderId !== verifiedTaraSquareOrderId) {
      nextMeta.squareOrderId = verifiedTaraSquareOrderId;
      metaChanged = true;
    }
    if ("towerRental" in nextMeta && schemaCapabilities.hasRentalColumns) {
      nextMeta.towerRentalMigratedNote = REPAIR_IDS.tara.rental.note;
      delete nextMeta.towerRental;
      metaChanged = true;
    }

    const taraOrderPatch = {};
    if (roundMoney(taraOrder.discount_amount ?? 0) !== 90) {
      taraOrderPatch.discount_amount = 90;
    }
    if (roundMoney(taraOrder.total_amount) !== 440) {
      taraOrderPatch.total_amount = 440;
    }
    if (roundMoney(taraOrder.balance_due_amount ?? 0) !== 0) {
      taraOrderPatch.balance_due_amount = 0;
    }
    if (taraOrder.payment_status !== "paid") {
      taraOrderPatch.payment_status = "paid";
    }
    if (metaChanged) {
      taraOrderPatch.metadata = nextMeta;
    }

    if (schemaCapabilities.hasRentalColumns) {
      if (taraOrder.rental_item !== REPAIR_IDS.tara.rental.item) {
        taraOrderPatch.rental_item = REPAIR_IDS.tara.rental.item;
      }
      if (taraOrder.rental_return_by !== REPAIR_IDS.tara.rental.returnBy) {
        taraOrderPatch.rental_return_by = REPAIR_IDS.tara.rental.returnBy;
      }
      if (Boolean(taraOrder.rental_returned) !== REPAIR_IDS.tara.rental.returned) {
        taraOrderPatch.rental_returned = REPAIR_IDS.tara.rental.returned;
      }
      if (roundMoney(taraOrder.rental_deposit_amount ?? 0) !== REPAIR_IDS.tara.rental.depositAmount) {
        taraOrderPatch.rental_deposit_amount = REPAIR_IDS.tara.rental.depositAmount;
      }
    } else {
      skipped.push({
        id: taraOrder.id,
        reason:
          "Tara rental columns (Macaron tower stand) deferred until migration 20261128182000 is applied.",
      });
    }

    if (Object.keys(taraOrderPatch).length > 0) {
      actions.push({
        before: Object.fromEntries(Object.keys(taraOrderPatch).map((k) => [k, taraOrder[k]])),
        id: taraOrder.id,
        patch: taraOrderPatch,
        reason:
          "Tara: set net total $440 / discount $90 / balance $0 / paid, fix metadata.squareOrderId, and move towerRental into rental columns",
        requiresPostMigration: schemaCapabilities.hasRentalColumns,
        table: "orders",
        type: "update",
      });
    }
  } else {
    skipped.push({ id: REPAIR_IDS.tara.orderId, reason: "Tara order not found." });
  }

  // 2) Melanie (order 2a54bb8d-61b9-47d3-a2b5-99ccef962cc5)
  const melanieOrder = orderById.get(REPAIR_IDS.melanie.orderId);
  if (melanieOrder) {
    const melDepSq = await squareVerifier.getPayment(REPAIR_IDS.melanie.depositSquareId);
    const melBalSq = await squareVerifier.getPayment(REPAIR_IDS.melanie.balanceSquareId);

    const melDepRow = paymentById.get(REPAIR_IDS.melanie.depositPaymentId);
    if (melDepRow) {
      if (melDepSq && Math.abs(melDepSq.principalDollars - Math.abs(melDepRow.amount)) <= 0.01) {
        queuePaymentUpdate(
          melDepRow.id,
          {
            provider_intent_id: `sq-pay:${REPAIR_IDS.melanie.depositSquareId}`,
            provider_name: "square",
            reference_code: REPAIR_IDS.melanie.depositSquareId,
          },
          "Melanie: verified deposit key against Square tender",
        );
      } else {
        skipped.push({
          id: melDepRow.id,
          reason: `Melanie deposit Square verification failed or mismatched (${melDepSq ? `Square $${melDepSq.principalDollars}` : "not found"}).`,
        });
      }
    }

    const melBalRow = paymentById.get(REPAIR_IDS.melanie.balancePaymentId);
    if (melBalRow) {
      if (melBalSq && Math.abs(melBalSq.principalDollars - Math.abs(melBalRow.amount)) <= 0.01) {
        queuePaymentUpdate(
          melBalRow.id,
          {
            provider_intent_id: `sq-pay:${REPAIR_IDS.melanie.balanceSquareId}`,
            provider_name: "square",
            reference_code: REPAIR_IDS.melanie.balanceSquareId,
          },
          "Melanie: verified balance key against Square tender",
        );
      } else {
        skipped.push({
          id: melBalRow.id,
          reason: `Melanie balance Square verification failed or mismatched (${melBalSq ? `Square $${melBalSq.principalDollars}` : "not found"}).`,
        });
      }
    }

    // Confirm $95 tender ($75 principal + $20 tip) before inserting Melanie's tip row
    const melanieTipAlreadyExists = payments.some(
      (p) =>
        p.order_id === melanieOrder.id &&
        p.status !== "voided" &&
        (p.provider_intent_id === REPAIR_IDS.melanie.tipIntentId ||
          (p.payment_type === "tip" && Math.abs(p.amount - REPAIR_IDS.melanie.tipAmount) <= 0.01)),
    );
    if (!melanieTipAlreadyExists) {
      const tipConfirmed =
        melBalSq &&
        Math.abs(melBalSq.totalDollars - 95) <= 0.01 &&
        Math.abs(melBalSq.tipDollars - REPAIR_IDS.melanie.tipAmount) <= 0.01;
      if (!tipConfirmed) {
        skipped.push({
          id: melanieOrder.id,
          reason: `Melanie $20 tip skipped because Square tender ${REPAIR_IDS.melanie.balanceSquareId} did not confirm $95 ($75 + $20 tip).`,
        });
      } else if (!schemaCapabilities.hasSignedRefundsAndTip) {
        skipped.push({
          id: melanieOrder.id,
          reason:
            "Melanie $20 tip insert deferred until migration 20261128182000 (tip enum value) is applied.",
        });
      } else {
        actions.push({
          record: {
            amount: REPAIR_IDS.melanie.tipAmount,
            currency_code: "USD",
            customer_id: melanieOrder.customer_id,
            method: "card",
            notes: `Verified tip from Square payment ${REPAIR_IDS.melanie.balanceSquareId}`,
            order_id: melanieOrder.id,
            paid_at: melBalSq.createdAt ?? REPAIR_IDS.melanie.tipFallbackPaidAt,
            payment_type: "tip",
            provider_intent_id: REPAIR_IDS.melanie.tipIntentId,
            provider_name: "square",
            reference_code: REPAIR_IDS.melanie.balanceSquareId,
            status: "paid",
          },
          reason: "Melanie: insert verified $20 Square tip row (sq-tip:...)",
          requiresPostMigration: true,
          table: "payments",
          type: "insert",
        });
      }
    }
  } else {
    skipped.push({ id: REPAIR_IDS.melanie.orderId, reason: "Melanie order not found." });
  }

  // 3) Rewrite shared keys from reference_code -> sq-pay:<reference_code> (verified against Square)
  for (const group of REPAIR_IDS.sharedKeyRewritePairs) {
    for (const paymentId of group.paymentIds) {
      const row = paymentById.get(paymentId);
      if (!row) {
        skipped.push({ id: paymentId, reason: `${group.label}: payment row not found.` });
        continue;
      }
      const ref = typeof row.reference_code === "string" ? row.reference_code.trim() : "";
      if (!ref || ref.length < 12) {
        skipped.push({
          id: paymentId,
          reason: `${group.label}: reference_code "${ref}" is missing or too short to be a Square payment ID.`,
        });
        continue;
      }

      const sqPay = await squareVerifier.getPayment(ref);
      if (!sqPay) {
        skipped.push({
          id: paymentId,
          reason: `${group.label}: Square API did not confirm payment ID ${ref}.`,
        });
        continue;
      }
      if (Math.abs(sqPay.principalDollars - Math.abs(row.amount)) > 0.01) {
        skipped.push({
          id: paymentId,
          reason: `${group.label}: amount mismatch (DB $${row.amount} vs Square principal $${sqPay.principalDollars}) for ${ref}.`,
        });
        continue;
      }

      queuePaymentUpdate(
        paymentId,
        {
          provider_intent_id: `sq-pay:${ref}`,
          provider_name: "square",
        },
        `${group.label}: rewrite shared key to verified sq-pay:${ref} and normalize provider_name='square'`,
      );
    }
  }

  // 4) Bethany (short receipt codes 3niy / PXKL, no Square link -> null provider_intent_id)
  for (const paymentId of REPAIR_IDS.bethanyPayments) {
    const row = paymentById.get(paymentId);
    if (!row) {
      skipped.push({ id: paymentId, reason: "Bethany: payment row not found." });
      continue;
    }
    if (row.provider_intent_id !== null) {
      queuePaymentUpdate(
        paymentId,
        {
          provider_intent_id: null,
          ...(row.provider_name ? { provider_name: row.provider_name.trim().toLowerCase() } : {}),
        },
        `Bethany: clear shared non-Square key (short receipt code "${row.reference_code ?? ""}") to NULL`,
      );
    }
  }

  // Track Square tender IDs already assigned to any payment row on a given order
  // so no two rows can ever receive the same sq-pay:<id> key.
  const assignedTendersByOrderId = new Map();
  function getAssignedSet(orderId) {
    let set = assignedTendersByOrderId.get(orderId);
    if (!set) {
      set = new Set();
      for (const p of payments) {
        if (p.order_id === orderId && typeof p.provider_intent_id === "string") {
          const m = /^sq-pay:([A-Za-z0-9_-]{12,})$/.exec(p.provider_intent_id.trim());
          if (m) {
            set.add(m[1]);
          }
        }
      }
      assignedTendersByOrderId.set(orderId, set);
    }
    return set;
  }

  function pickUnambiguousTender(tenders, row, assignedSet) {
    const unused = tenders.filter((t) => !assignedSet.has(t.id));
    const amountMatches = unused.filter(
      (t) => Math.abs(t.principalDollars - Math.abs(row.amount)) <= 0.01,
    );
    if (amountMatches.length === 1) {
      return { match: amountMatches[0], reason: null };
    }
    if (amountMatches.length > 1) {
      const rowDate =
        typeof row.paid_at === "string"
          ? row.paid_at.slice(0, 10)
          : typeof row.created_at === "string"
            ? row.created_at.slice(0, 10)
            : null;
      if (rowDate) {
        const dateMatches = amountMatches.filter(
          (t) => typeof t.createdAt === "string" && t.createdAt.slice(0, 10) === rowDate,
        );
        if (dateMatches.length === 1) {
          return { match: dateMatches[0], reason: null };
        }
      }
      return {
        match: null,
        reason: `Ambiguous (${amountMatches.length} Square tenders matched $${row.amount})`,
      };
    }
    return { match: null, reason: `No Square tender matched $${row.amount}` };
  }

  // 5) Erin Sep 26 (strictly scoped to the order's metadata.squareOrderId; never guess across account)
  for (const paymentId of REPAIR_IDS.erinSep26Payments) {
    const row = paymentById.get(paymentId);
    if (!row) {
      skipped.push({ id: paymentId, reason: "Erin Sep 26: payment row not found." });
      continue;
    }
    if (row.status !== "paid" || isCanonicalSquareKey(row.provider_intent_id)) {
      continue;
    }

    const ord = orderById.get(row.order_id);
    const ordMeta = isObjectRecord(ord?.metadata) ? ord.metadata : {};
    const squareOrderId =
      typeof ordMeta.squareOrderId === "string" && ordMeta.squareOrderId.trim()
        ? ordMeta.squareOrderId.trim()
        : null;

    if (!squareOrderId) {
      reports.push({
        label: "Erin Sep 26",
        paymentId,
        status:
          "Order has no metadata.squareOrderId — leaving provider_intent_id NULL rather than matching unrelated account payments.",
      });
      continue;
    }

    const assignedSet = getAssignedSet(row.order_id);
    const orderTenders = await squareVerifier.getOrderTenders(squareOrderId);
    let resolution = pickUnambiguousTender(orderTenders, row, assignedSet);

    if (!resolution.match && orderTenders.length === 0) {
      const searched = await squareVerifier.searchPaymentsByWindow({
        amountDollars: Math.abs(row.amount),
        referenceIso: row.paid_at ?? row.created_at,
      });
      const orderScoped = searched.filter((c) => c.orderId === squareOrderId);
      resolution = pickUnambiguousTender(orderScoped, row, assignedSet);
    }

    if (resolution.match) {
      assignedSet.add(resolution.match.id);
      queuePaymentUpdate(
        paymentId,
        {
          provider_intent_id: `sq-pay:${resolution.match.id}`,
          provider_name: "square",
          reference_code: resolution.match.id,
        },
        `Erin Sep 26: matched Square tender ${resolution.match.id} on order ${squareOrderId}`,
      );
    } else {
      reports.push({
        label: "Erin Sep 26",
        paymentId,
        squareOrderId,
        status: `${resolution.reason ?? "No unambiguous Square match"} — leaving provider_intent_id NULL.`,
      });
    }
  }

  // 6) Report Janiel, Katie, and Lily key status (skip pending/voided/failed rows; 1 tender -> at most 1 row)
  for (const firstName of REPAIR_IDS.inspectCustomerNames) {
    const lowerTarget = firstName.toLowerCase();
    const matchedOrders = orders.filter((ord) => {
      const cust = customerById.get(ord.customer_id);
      const fullName = (cust?.full_name ?? "").toLowerCase();
      return fullName.includes(lowerTarget);
    });
    const matchedOrderIds = new Set(matchedOrders.map((o) => o.id));
    const matchedPayments = payments.filter((p) => matchedOrderIds.has(p.order_id));

    if (matchedPayments.length === 0) {
      reports.push({
        label: firstName,
        status: "No payment rows found for customer name match.",
      });
      continue;
    }

    for (const row of matchedPayments) {
      const ord = orderById.get(row.order_id);
      const ordMeta = isObjectRecord(ord?.metadata) ? ord.metadata : {};
      const currentKey = row.provider_intent_id;
      const alreadyCanonical = isCanonicalSquareKey(currentKey);
      const isPaidRow = row.status === "paid";

      reports.push({
        amount: row.amount,
        currentProviderIntentId: currentKey,
        currentProviderName: row.provider_name,
        label: firstName,
        orderId: row.order_id,
        paymentId: row.id,
        paymentStatus: row.status,
        referenceCode: row.reference_code,
        status: !isPaidRow
          ? `skipped (${row.status} row)`
          : alreadyCanonical
            ? "canonical sq-pay/sq-tip key"
            : "non-canonical or missing key",
      });

      // Only assign Square keys to paid rows — skip pending, voided, failed, refunded rows
      if (!isPaidRow || alreadyCanonical) {
        continue;
      }

      const assignedSet = getAssignedSet(row.order_id);
      let resolvedSquareId = null;
      const directCandidates = [
        typeof currentKey === "string" && currentKey.length >= 12 ? currentKey.trim() : null,
        typeof row.reference_code === "string" && row.reference_code.length >= 12
          ? row.reference_code.trim()
          : null,
      ].filter(Boolean);

      for (const candidateId of directCandidates) {
        if (assignedSet.has(candidateId)) {
          continue;
        }
        const sqPay = await squareVerifier.getPayment(candidateId);
        if (sqPay && Math.abs(sqPay.principalDollars - Math.abs(row.amount)) <= 0.01) {
          resolvedSquareId = sqPay.id;
          break;
        }
      }

      if (!resolvedSquareId && typeof ordMeta.squareOrderId === "string" && ordMeta.squareOrderId) {
        const tenders = await squareVerifier.getOrderTenders(ordMeta.squareOrderId);
        const resolution = pickUnambiguousTender(tenders, row, assignedSet);
        if (resolution.match) {
          resolvedSquareId = resolution.match.id;
        } else if (resolution.reason) {
          skipped.push({
            id: row.id,
            reason: `${firstName}: ${resolution.reason} on Square order ${ordMeta.squareOrderId} — skipped rather than guessing.`,
          });
          continue;
        }
      }

      if (resolvedSquareId && !assignedSet.has(resolvedSquareId)) {
        assignedSet.add(resolvedSquareId);
        queuePaymentUpdate(
          row.id,
          {
            provider_intent_id: `sq-pay:${resolvedSquareId}`,
            provider_name: "square",
            reference_code: resolvedSquareId,
          },
          `${firstName}: verified non-canonical key against Square payment ${resolvedSquareId}`,
        );
      } else {
        skipped.push({
          id: row.id,
          reason: `${firstName}: could not unambiguously verify payment key via Square API (current key: ${currentKey ?? "null"}, ref: ${row.reference_code ?? "null"}).`,
        });
      }
    }
  }

  // 7) Normalize any remaining uppercase provider_name values (e.g. "Square" -> "square")
  for (const row of payments) {
    if (
      typeof row.provider_name === "string" &&
      row.provider_name !== row.provider_name.trim().toLowerCase() &&
      !plannedPaymentUpdates.has(row.id)
    ) {
      queuePaymentUpdate(
        row.id,
        { provider_name: row.provider_name.trim().toLowerCase() },
        `Normalize provider_name casing ("${row.provider_name}" -> "${row.provider_name.trim().toLowerCase()}")`,
      );
    }
  }

  return {
    actions,
    reports,
    skipped,
  };
}

async function detectSchemaCapabilities(supabase) {
  const { error: rentalErr } = await supabase
    .from("orders")
    .select("rental_item")
    .limit(1);
  const hasRentalColumns = !rentalErr;

  // Check whether migration 20261128182000 (tip enum + signed refund constraint) is applied
  // by testing a read-only filter on payment_type = 'tip'
  const { error: tipErr } = await supabase
    .from("payments")
    .select("id")
    .eq("payment_type", "tip")
    .limit(1);
  const hasSignedRefundsAndTip = !tipErr;

  return { hasRentalColumns, hasSignedRefundsAndTip };
}

async function main() {
  const args = parseRepairArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/studio/repair-square-payments.mjs [--dry-run | --apply] [--json]",
    );
    return;
  }

  loadEnvLocalIfNeeded(process.env);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const squareToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
  const squareEnv =
    process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase() === "sandbox"
      ? "sandbox"
      : "production";

  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).",
    );
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const schemaCapabilities = await detectSchemaCapabilities(supabase);
  const orderSelect = schemaCapabilities.hasRentalColumns
    ? "id, customer_id, discount_amount, total_amount, balance_due_amount, payment_status, status, metadata, rental_item, rental_deposit_amount, rental_return_by, rental_returned"
    : "id, customer_id, discount_amount, total_amount, balance_due_amount, payment_status, status, metadata";

  const [ordersRes, paymentsRes, customersRes] = await Promise.all([
    supabase.from("orders").select(orderSelect),
    supabase
      .from("payments")
      .select(
        "id, order_id, customer_id, payment_type, status, amount, method, paid_at, created_at, reference_code, provider_name, provider_intent_id, notes",
      ),
    supabase.from("customers").select("id, full_name, email"),
  ]);

  if (ordersRes.error) {
    throw new Error(`Failed loading orders: ${ordersRes.error.message}`);
  }
  if (paymentsRes.error) {
    throw new Error(`Failed loading payments: ${paymentsRes.error.message}`);
  }
  if (customersRes.error) {
    throw new Error(`Failed loading customers: ${customersRes.error.message}`);
  }

  const squareVerifier = createSquareVerifier({
    accessToken: squareToken,
    environment: squareEnv,
  });

  // Never allow --apply to run partially without live Square API verification
  assertCanApplyRepair({
    apply: args.apply,
    squareConfigured: squareVerifier.configured,
  });

  const plan = await buildRepairPlan({
    customers: customersRes.data ?? [],
    orders: ordersRes.data ?? [],
    payments: paymentsRes.data ?? [],
    schemaCapabilities,
    squareVerifier,
  });

  const applied = [];
  const errors = [];

  if (args.apply) {
    for (const action of plan.actions) {
      if (action.type === "update") {
        const { error } = await supabase
          .from(action.table)
          .update(action.patch)
          .eq("id", action.id);
        if (error) {
          errors.push({ action, error: error.message });
        } else {
          applied.push(action);
        }
      } else if (action.type === "insert") {
        const { error } = await supabase.from(action.table).insert(action.record);
        if (error) {
          errors.push({ action, error: error.message });
        } else {
          applied.push(action);
        }
      }
    }
  }

  const summary = {
    appliedCount: applied.length,
    errorCount: errors.length,
    errors,
    mode: args.apply ? "apply" : "dry-run",
    plannedCount: plan.actions.length,
    reports: plan.reports,
    schemaCapabilities,
    skipped: plan.skipped,
    squareConfigured: squareVerifier.configured,
  };

  if (args.json) {
    console.log(JSON.stringify({ ...summary, actions: plan.actions }, null, 2));
  } else {
    console.log(`\n=== Sweet Fork Square Payment Repair (${summary.mode.toUpperCase()}) ===`);
    console.log(
      `Schema ready: rental_columns=${schemaCapabilities.hasRentalColumns}, signed_refunds_and_tip=${schemaCapabilities.hasSignedRefundsAndTip}, square_api=${squareVerifier.configured}`,
    );
    console.log(`Planned changes: ${plan.actions.length}`);
    for (const action of plan.actions) {
      console.log(
        `  [${action.type.toUpperCase()} ${action.table}${action.id ? `/${action.id}` : ""}] ${action.reason}`,
      );
      if (action.type === "update") {
        console.log(`    before: ${JSON.stringify(action.before)}`);
        console.log(`    after:  ${JSON.stringify(action.patch)}`);
      } else {
        console.log(`    insert: ${JSON.stringify(action.record)}`);
      }
    }

    if (plan.reports.length > 0) {
      console.log(`\nCustomer / Key Status Reports (${plan.reports.length}):`);
      for (const rep of plan.reports) {
        console.log(`  - [${rep.label}] ${JSON.stringify(rep)}`);
      }
    }

    if (plan.skipped.length > 0) {
      console.log(`\nSkipped / Deferred (${plan.skipped.length}):`);
      for (const item of plan.skipped) {
        console.log(`  - ${item.id}: ${item.reason}`);
      }
    }

    if (args.apply) {
      console.log(`\nApplied: ${applied.length} | Errors: ${errors.length}`);
      for (const err of errors) {
        console.error(`  ERROR on ${err.action.table}/${err.action.id ?? "new"}: ${err.error}`);
      }
    } else {
      console.log("\nDry-run complete. Re-run with --apply to execute these changes.");
    }
  }

  if (errors.length > 0) {
    process.exitCode = 1;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
