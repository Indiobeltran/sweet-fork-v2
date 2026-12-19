"use server";

import { revalidatePath } from "next/cache";

import { markOrderPaidQuickAction, undoMarkOrderPaidQuickAction } from "@/app/admin/(protected)/orders/actions";
import { requireAdmin } from "@/lib/auth";
import { buildOrderCalendarTimestamps, getBusinessDateKey } from "@/lib/business-time";
import {
  deleteOrderGoogleCalendarEvent,
  isGoogleCalendarConfigured,
  pushOrderToGoogleCalendar,
} from "@/lib/admin/google-calendar-sync";
import {
  applyManualReviewedToggle,
  MANUAL_REVIEWED_CLIENTS_SETTING_KEY,
  parseManualReviewedClients,
  toManualReviewedSettingJson,
} from "@/lib/admin/manual-reviews";
import {
  applyRefundToOrderNet,
  calculateOrderPaymentSnapshot,
  resolveOrderTotalsFromGrandTotal,
} from "@/lib/admin/order-payments";
import { mergeOrderWorkflowMetadata } from "@/lib/admin/order-workflow";
import {
  cancelSquareInvoice,
  isSquareConfigured,
  pushOrderDraftToSquare,
  syncRecentSquareInvoices,
  UNMATCHED_SQUARE_INVOICES_SETTING_KEY,
  type UnmatchedSquareInvoice,
} from "@/lib/admin/square-integration";
import {
  buildCopyForSquareSummary,
  buildCustomerItemSummary,
  getLockBakingBlockers,
  isPickupPayMethod,
  type PickupPayMethod,
  type StudioBoardStage,
} from "@/lib/admin/studio-board";
import { customerSafeSummary, isStartOrderWizardSummary } from "@/lib/inquiries/wizard-readback";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Enums, Json, TablesInsert, TablesUpdate } from "@/types/supabase.generated";

export type StudioActionResponse = {
  copySummary?: string;
  duplicateMatchOrderId?: string | null;
  duplicateMatchSummary?: string | null;
  invoiceNumber?: string | null;
  invoiceUrl?: string | null;
  message: string;
  ok: boolean;
  orderId?: string | null;
  pushedToSquare?: boolean;
};

function revalidateStudioPaths(extraOrderId?: string | null, extraInquiryId?: string | null) {
  revalidatePath("/admin");
  revalidatePath("/admin/inquiries");
  revalidatePath("/admin/orders");
  revalidatePath("/admin/calendar");
  revalidatePath("/admin/studio");

  if (extraOrderId) {
    revalidatePath(`/admin/orders/${extraOrderId}`);
  }
  if (extraInquiryId) {
    revalidatePath(`/admin/inquiries/${extraInquiryId}`);
  }
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeText(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePhoneDigits(value: string | null | undefined): string {
  return value ? value.replace(/\D/g, "") : "";
}

function assertSupabaseOk(
  error: { code?: string | null; message: string } | null | undefined,
  actionLabel: string,
): void {
  if (error) {
    if (
      error.code === "42703" ||
      error.code === "PGRST204" ||
      /column .* does not exist|schema cache|could not find the .* column/i.test(error.message)
    ) {
      console.error(`[board] ${actionLabel}: database migration pending`, error.code);
      throw new Error("That didn't save. The app needs an update first. Ask Brandon.");
    }
    console.error(`[board] ${actionLabel} failed`, error.code ?? "", error.message);
    throw new Error("That didn't save. Nothing changed. Try again.");
  }
}

async function ensureOrderCalendarRow(
  supabase: ReturnType<typeof createAdminClient>,
  params: {
    customerId: string;
    customerName: string;
    eventDate: string;
    eventType: string;
    fulfillmentMethod: Enums<"fulfillment_method">;
    fulfillmentWindow: string | null;
    inquiryId: string | null;
    orderId: string;
    venueAddress: string | null;
    venueName: string | null;
  },
): Promise<{ syncedToGoogle: boolean; warning: string | null }> {
  const { data: existing, error: lookupError } = await supabase
    .from("calendar_entries")
    .select("id")
    .eq("order_id", params.orderId)
    .limit(1)
    .maybeSingle();

  if (lookupError) {
    console.error("[board] Unable to check calendar entry", lookupError.message);
    throw new Error("The calendar didn't update. Try again.");
  }

  const { allDay, endsAtIso, startsAtIso } = buildOrderCalendarTimestamps(
    params.eventDate,
    params.fulfillmentWindow,
  );
  const locationText =
    params.fulfillmentMethod === "delivery"
      ? params.venueName ?? params.venueAddress ?? "Northern Utah delivery"
      : "Centerville studio pickup";
  const title = `${params.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}: ${params.customerName} · ${params.eventType}`;

  if (existing?.id) {
    const { error: updateError } = await supabase
      .from("calendar_entries")
      .update({
        all_day: allDay,
        ends_at: endsAtIso,
        entry_type: params.fulfillmentMethod === "delivery" ? "delivery" : "pickup",
        location_text: locationText,
        starts_at: startsAtIso,
        title,
      })
      .eq("id", existing.id);

    if (updateError) {
      console.error("[board] Unable to update calendar entry", updateError.message);
    throw new Error("The calendar didn't update. Try again.");
    }
  } else {
    const { error: insertError } = await supabase.from("calendar_entries").insert({
      all_day: allDay,
      customer_id: params.customerId,
      ends_at: endsAtIso,
      entry_type: params.fulfillmentMethod === "delivery" ? "delivery" : "pickup",
      inquiry_id: params.inquiryId,
      is_private: false,
      location_text: locationText,
      notes: params.fulfillmentWindow
        ? `Window: ${params.fulfillmentWindow}`
        : "Scheduled from Studio Board",
      order_id: params.orderId,
      starts_at: startsAtIso,
      title,
    });

    if (insertError) {
      console.error("[board] Unable to create calendar entry", insertError.message);
    throw new Error("The calendar didn't update. Try again.");
    }
  }

  if (isGoogleCalendarConfigured()) {
    const pushResult = await pushOrderToGoogleCalendar(params.orderId);
    if (pushResult.ok) {
      return { syncedToGoogle: true, warning: null };
    }
    return {
      syncedToGoogle: false,
      warning: "Saved on your calendar, but your phone calendar (Google) didn't update. Try again from the Calendar tab.",
    };
  }

  return { syncedToGoogle: false, warning: null };
}

async function autoBridgeInquiryToOrder(params: {
  adminProfileId: string;
  explicitDepositAmount?: number | null;
  explicitTotalAmount?: number | null;
  inquiryId: string;
  supabase: ReturnType<typeof createAdminClient>;
  targetStatus: "quoted" | "confirmed";
}): Promise<{
  clientEmail: string;
  clientName: string;
  clientPhone: string;
  depositDueAmount: number;
  eventDate: string;
  eventType: string;
  fulfillmentMethod: Enums<"fulfillment_method">;
  itemSummary: string;
  orderId: string;
  timeWindow: string;
  totalAmount: number;
}> {
  const { supabase, inquiryId, targetStatus } = params;

  const [
    { data: inquiry, error: inqError },
    { data: inquiryItems },
    { data: existingOrder },
    { data: currentQuote },
    { data: inquiryNotes },
  ] = await Promise.all([
    supabase
      .from("inquiries")
      .select(
        "id, customer_id, customer_name, customer_email, customer_phone, instagram_handle, preferred_contact, how_did_you_hear, event_type, event_date, fulfillment_method, delivery_window, venue_name, venue_address, estimated_min, estimated_max, internal_summary, additional_notes, reviewed_at, submitted_at",
      )
      .eq("id", inquiryId)
      .maybeSingle(),
    supabase
      .from("inquiry_items")
      .select("*")
      .eq("inquiry_id", inquiryId)
      .order("sort_order", { ascending: true }),
    supabase
      .from("orders")
      .select("id, customer_id, total_amount, deposit_due_amount, status, confirmed_at, quoted_at, order_kind")
      .eq("inquiry_id", inquiryId)
      .eq("order_kind", "main")
      .neq("status", "cancelled")
      .maybeSingle(),
    supabase
      .from("inquiry_quotes")
      .select("id, version, final_price, deposit_amount, customer_scope")
      .eq("inquiry_id", inquiryId)
      .eq("is_current", true)
      .eq("status", "finalized")
      .maybeSingle(),
    supabase
      .from("inquiry_notes")
      .select("note_body, is_pinned")
      .eq("inquiry_id", inquiryId)
      .order("created_at", { ascending: false }),
  ]);

  if (inqError || !inquiry) {
    throw new Error("That inquiry couldn't be loaded. Refresh and try again.");
  }

  // Never fall back to inquiry.estimated_max / estimated_min — require a real finalized quote or explicit price.
  const resolvedTotal =
    params.explicitTotalAmount !== undefined &&
    params.explicitTotalAmount !== null &&
    params.explicitTotalAmount > 0
      ? roundMoney(params.explicitTotalAmount)
      : currentQuote && currentQuote.final_price > 0
        ? roundMoney(currentQuote.final_price)
        : existingOrder && existingOrder.total_amount > 0
          ? roundMoney(existingOrder.total_amount)
          : 0;

  if (targetStatus === "confirmed") {
    const blockers = getLockBakingBlockers({
      finalizedPrice: resolvedTotal,
      fulfillmentMethod: inquiry.fulfillment_method,
      timeWindow: inquiry.delivery_window,
      venueAddress: inquiry.venue_address,
    });
    if (blockers.length > 0) {
      throw new Error(`Cannot lock Baking yet: ${blockers.join(", ")}.`);
    }
  } else if (resolvedTotal <= 0) {
    throw new Error("Quote needed before creating an order from this inquiry.");
  }

  const resolvedDeposit =
    params.explicitDepositAmount !== undefined &&
    params.explicitDepositAmount !== null &&
    params.explicitDepositAmount >= 0
      ? Math.min(roundMoney(params.explicitDepositAmount), resolvedTotal)
      : currentQuote && currentQuote.deposit_amount > 0
        ? Math.min(roundMoney(currentQuote.deposit_amount), resolvedTotal)
        : roundMoney(resolvedTotal * 0.5);

  const nowIso = new Date().toISOString();

  if (existingOrder?.id) {
    const patch: TablesUpdate<"orders"> = {
      ...(params.explicitTotalAmount && params.explicitTotalAmount > 0
        ? {
            balance_due_amount: resolvedTotal,
            deposit_due_amount: resolvedDeposit,
            subtotal_amount: resolvedTotal,
            total_amount: resolvedTotal,
          }
        : {}),
      ...(targetStatus === "confirmed"
        ? {
            confirmed_at: existingOrder.confirmed_at ?? nowIso,
            status: "confirmed",
          }
        : existingOrder.status === "draft"
          ? {
              quoted_at: existingOrder.quoted_at ?? nowIso,
              status: "quoted",
            }
          : {}),
    };

    if (Object.keys(patch).length > 0) {
      const { error: patchError } = await supabase
        .from("orders")
        .update(patch)
        .eq("id", existingOrder.id);
      assertSupabaseOk(patchError, "Could not update existing order");
    }

    if (targetStatus === "confirmed") {
      await ensureOrderCalendarRow(supabase, {
        customerId: existingOrder.customer_id,
        customerName: inquiry.customer_name,
        eventDate: inquiry.event_date,
        eventType: inquiry.event_type,
        fulfillmentMethod: inquiry.fulfillment_method,
        fulfillmentWindow: inquiry.delivery_window,
        inquiryId: inquiry.id,
        orderId: existingOrder.id,
        venueAddress: inquiry.venue_address,
        venueName: inquiry.venue_name,
      });
    }

    return {
      clientEmail: inquiry.customer_email,
      clientName: inquiry.customer_name,
      clientPhone: inquiry.customer_phone,
      depositDueAmount:
        params.explicitTotalAmount && params.explicitTotalAmount > 0
          ? resolvedDeposit
          : existingOrder.deposit_due_amount || resolvedDeposit,
      eventDate: inquiry.event_date,
      eventType: inquiry.event_type,
      fulfillmentMethod: inquiry.fulfillment_method,
      itemSummary:
        buildCustomerItemSummary(inquiryItems ?? []) ||
        customerSafeSummary(inquiry.internal_summary) ||
        inquiry.event_type,
      orderId: existingOrder.id,
      timeWindow: inquiry.delivery_window ?? "",
      totalAmount:
        params.explicitTotalAmount && params.explicitTotalAmount > 0
          ? resolvedTotal
          : existingOrder.total_amount || resolvedTotal,
    };
  }

  let customerId = inquiry.customer_id;

  if (!customerId && inquiry.customer_email.trim()) {
    const { data: matchedByEmail } = await supabase
      .from("customers")
      .select("id")
      .ilike("email", inquiry.customer_email.trim())
      .limit(1)
      .maybeSingle();
    if (matchedByEmail?.id) {
      customerId = matchedByEmail.id;
    }
  }

  if (!customerId && normalizePhoneDigits(inquiry.customer_phone).length >= 10) {
    const { data: recentCustomers } = await supabase
      .from("customers")
      .select("id, phone")
      .not("phone", "is", null)
      .limit(200);
    const targetDigits = normalizePhoneDigits(inquiry.customer_phone);
    const matchedByPhone = (recentCustomers ?? []).find(
      (c) => normalizePhoneDigits(c.phone) === targetDigits,
    );
    if (matchedByPhone?.id) {
      customerId = matchedByPhone.id;
    }
  }

  if (!customerId) {
    const { data: createdCustomer, error: custError } = await supabase
      .from("customers")
      .insert({
        email: inquiry.customer_email,
        full_name: inquiry.customer_name,
        instagram_handle: inquiry.instagram_handle,
        last_inquiry_at: inquiry.submitted_at,
        last_order_at: nowIso,
        lead_source: inquiry.how_did_you_hear,
        phone: inquiry.customer_phone,
        preferred_contact: inquiry.preferred_contact,
      } satisfies TablesInsert<"customers">)
      .select("id")
      .single();

    if (custError || !createdCustomer) {
      throw new Error("Customer record could not be created for this inquiry.");
    }
    customerId = createdCustomer.id;
  } else {
    const { error: touchCustomerErr } = await supabase
      .from("customers")
      .update({
        last_inquiry_at: inquiry.submitted_at,
        last_order_at: nowIso,
      })
      .eq("id", customerId);
    assertSupabaseOk(touchCustomerErr, "Could not update customer timestamps");
  }

  const metadataBase: Json = currentQuote
    ? {
        inquiryQuoteId: currentQuote.id,
        inquiryQuoteVersion: currentQuote.version,
      }
    : {};

  const orderInsert: TablesInsert<"orders"> = {
    balance_due_amount: resolvedTotal,
    confirmed_at: targetStatus === "confirmed" ? nowIso : null,
    customer_id: customerId,
    delivery_address:
      inquiry.fulfillment_method === "delivery" ? inquiry.venue_address : null,
    deposit_due_amount: resolvedDeposit,
    event_date: inquiry.event_date,
    event_type: inquiry.event_type,
    fulfillment_method: inquiry.fulfillment_method,
    fulfillment_window: inquiry.delivery_window,
    inquiry_id: inquiry.id,
    // Square shows this on the customer's invoice: never copy the wizard's Studio-only summary.
    internal_summary:
      buildCustomerItemSummary(inquiryItems ?? []) ||
      customerSafeSummary(currentQuote?.customer_scope) ||
      customerSafeSummary(inquiry.internal_summary) ||
      null,
    metadata: metadataBase,
    order_kind: "main",
    payment_status: "unpaid",
    quoted_at: nowIso,
    status: targetStatus,
    subtotal_amount: resolvedTotal,
    tax_amount: 0,
    total_amount: resolvedTotal,
    venue_address: inquiry.venue_address,
    venue_name: inquiry.venue_name,
  };

  const { data: newOrder, error: orderErr } = await supabase
    .from("orders")
    .insert(orderInsert)
    .select("id")
    .single();

  if (orderErr || !newOrder) {
    throw new Error("That didn't save. Nothing changed. Try again.");
  }

  const itemsList = inquiryItems ?? [];
  if (itemsList.length > 0) {
    const share = itemsList.length === 1 ? resolvedTotal : null;
    const itemInserts: TablesInsert<"order_items">[] = itemsList.map((item) => ({
      color_palette: item.color_palette,
      cookie_count: item.cookie_count,
      cupcake_count: item.cupcake_count,
      design_notes: item.design_notes,
      detail_json: item.detail_json,
      flavor_notes: item.flavor_notes,
      icing_style: item.icing_style,
      inquiry_item_id: item.id,
      kit_count: item.kit_count,
      line_total: share,
      macaron_count: item.macaron_count,
      order_id: newOrder.id,
      product_id: item.product_id,
      product_label: item.product_label,
      product_type: item.product_type,
      quantity: item.quantity,
      servings: item.servings,
      shape: item.shape,
      size_label: item.size_label,
      sort_order: item.sort_order,
      tiers: item.tiers,
      topper_text: item.topper_text,
      unit_price: share && item.quantity === 1 ? share : null,
      wedding_servings: item.wedding_servings,
    }));
    const { error: itemsErr } = await supabase.from("order_items").insert(itemInserts);
    assertSupabaseOk(itemsErr, "Could not copy inquiry items to order");
  } else {
    const { error: fallbackItemErr } = await supabase.from("order_items").insert({
      line_total: resolvedTotal,
      order_id: newOrder.id,
      product_label:
        customerSafeSummary(inquiry.internal_summary) || `Custom ${inquiry.event_type} Cake`,
      product_type: "custom-cake",
      quantity: 1,
      sort_order: 1,
      unit_price: resolvedTotal,
    });
    assertSupabaseOk(fallbackItemErr, "Could not create default order item");
  }

  const pinnedInquiryNote = (inquiryNotes ?? []).find((n) => n.is_pinned) ?? (inquiryNotes ?? [])[0];
  if (pinnedInquiryNote?.note_body) {
    const { error: noteErr } = await supabase.from("order_notes").insert({
      author_profile_id: params.adminProfileId,
      is_pinned: true,
      note_body: pinnedInquiryNote.note_body,
      note_type: "internal",
      order_id: newOrder.id,
    });
    assertSupabaseOk(noteErr, "Could not copy pinned inquiry note");
  }

  const { error: inqStatusErr } = await supabase
    .from("inquiries")
    .update({
      customer_id: customerId,
      reviewed_at: inquiry.reviewed_at ?? nowIso,
      status: "approved",
    })
    .eq("id", inquiry.id);
  assertSupabaseOk(inqStatusErr, "Could not mark inquiry approved");

  if (targetStatus === "confirmed") {
    await ensureOrderCalendarRow(supabase, {
      customerId,
      customerName: inquiry.customer_name,
      eventDate: inquiry.event_date,
      eventType: inquiry.event_type,
      fulfillmentMethod: inquiry.fulfillment_method,
      fulfillmentWindow: inquiry.delivery_window,
      inquiryId: inquiry.id,
      orderId: newOrder.id,
      venueAddress: inquiry.venue_address,
      venueName: inquiry.venue_name,
    });
  }

  return {
    clientEmail: inquiry.customer_email,
    clientName: inquiry.customer_name,
    clientPhone: inquiry.customer_phone,
    depositDueAmount: resolvedDeposit,
    eventDate: inquiry.event_date,
    eventType: inquiry.event_type,
    fulfillmentMethod: inquiry.fulfillment_method,
    itemSummary:
      buildCustomerItemSummary(itemsList) ||
      customerSafeSummary(inquiry.internal_summary) ||
      inquiry.event_type,
    orderId: newOrder.id,
    timeWindow: inquiry.delivery_window ?? "",
    totalAmount: resolvedTotal,
  };
}

export type StudioTicketItemEdit = {
  designNotes: string;
  flavorNotes: string;
  id: string;
  label: string;
};

const MAX_EDITABLE_ITEMS = 25;

function normalizeItemEdits(items: StudioTicketItemEdit[] | undefined): Array<{
  designNotes: string | null;
  flavorNotes: string | null;
  id: string;
  label: string | null;
}> {
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .slice(0, MAX_EDITABLE_ITEMS)
    .filter((item) => typeof item?.id === "string" && item.id.trim().length > 0)
    .map((item) => ({
      designNotes: normalizeText(item.designNotes),
      flavorNotes: normalizeText(item.flavorNotes),
      id: item.id.trim(),
      label: normalizeText(item.label),
    }));
}

const ORDER_ITEM_SUMMARY_COLUMNS =
  "product_type, product_label, quantity, servings, wedding_servings, cupcake_count, cookie_count, macaron_count, kit_count, size_label, sort_order";

export async function saveStudioTicketEditsAction(input: {
  clientEmail: string;
  clientId: string | null;
  clientName: string;
  clientPhone: string;
  contactUpdateScope?: "order_only" | "customer_everywhere";
  eventDate: string;
  eventType: string;
  fulfillmentMethod: Enums<"fulfillment_method">;
  inquiryId: string | null;
  /** One entry per line item, edited separately so items never overwrite each other. */
  items: StudioTicketItemEdit[];
  kind: "inquiry" | "order";
  kitchenNotes: string;
  orderId: string | null;
  pinnedNoteId: string | null;
  rentalDepositAmount?: number | null;
  rentalItem?: string | null;
  rentalReturnBy?: string | null;
  rentalReturned?: boolean;
  /** Order summary text, used only when the ticket has no line items. */
  summaryLabel?: string;
  timeWindow: string;
  venueAddress: string;
  venueName: string;
}): Promise<StudioActionResponse> {
  const admin = await requireAdmin();

  const clientName = normalizeText(input.clientName);
  const eventDate = normalizeText(input.eventDate);
  const eventType = normalizeText(input.eventType) ?? "Celebration";
  const fulfillmentMethod: Enums<"fulfillment_method"> =
    input.fulfillmentMethod === "delivery" ? "delivery" : "pickup";

  if (!clientName || !eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
    return {
      message: "Enter a client name and an event date.",
      ok: false,
    };
  }

  const supabase = createAdminClient();
  const timeWindow = normalizeText(input.timeWindow);
  const venueName = normalizeText(input.venueName);
  const venueAddress = normalizeText(input.venueAddress);
  const itemEdits = normalizeItemEdits(input.items);
  const summaryLabel = normalizeText(input.summaryLabel);
  const joinedDesignNotes =
    itemEdits
      .map((item) => item.designNotes)
      .filter(Boolean)
      .join(" · ") || null;
  const kitchenNotes = normalizeText(input.kitchenNotes);
  const clientEmail = normalizeText(input.clientEmail);
  const clientPhone = normalizeText(input.clientPhone);

  try {
    if (input.kind === "order" && input.orderId) {
      const { data: currentOrder, error: orderLoadError } = await supabase
        .from("orders")
        .select(
          `id, customer_id, inquiry_id, order_kind, metadata, status, internal_summary, order_items(${ORDER_ITEM_SUMMARY_COLUMNS})`,
        )
        .eq("id", input.orderId)
        .maybeSingle();

      assertSupabaseOk(orderLoadError, "Could not load order");
      if (!currentOrder) {
        return { message: "Order could not be found.", ok: false };
      }

      // internal_summary is what Square shows the customer. Refresh it from the items only
      // when it was auto-generated (empty, the wizard's Studio-only text, the previous item
      // summary, or a bare item label from older Board saves); keep a hand-written one.
      const itemsBefore = [...(currentOrder.order_items ?? [])].sort(
        (a, b) => a.sort_order - b.sort_order,
      );
      const currentSummary = currentOrder.internal_summary?.trim() ?? "";
      const summaryWasAutoGenerated =
        !currentSummary ||
        isStartOrderWizardSummary(currentSummary) ||
        currentSummary === buildCustomerItemSummary(itemsBefore) ||
        itemsBefore.some((item) => item.product_label?.trim() === currentSummary);

      const contactScope = input.contactUpdateScope ?? "customer_everywhere";
      const baseNextMeta = mergeOrderWorkflowMetadata(currentOrder.metadata, {
        designNotes: joinedDesignNotes,
      });
      const metaObj =
        baseNextMeta && typeof baseNextMeta === "object" && !Array.isArray(baseNextMeta)
          ? ({ ...baseNextMeta } as Record<string, Json>)
          : {};

      if (contactScope === "order_only") {
        metaObj.contactOverride = {
          email: clientEmail ?? "",
          name: clientName,
          phone: clientPhone ?? "",
        };
      } else {
        delete metaObj.contactOverride;
      }

      const rentalItem = normalizeText(input.rentalItem);
      const rentalDepositAmount =
        typeof input.rentalDepositAmount === "number" &&
        Number.isFinite(input.rentalDepositAmount) &&
        input.rentalDepositAmount >= 0
          ? roundMoney(input.rentalDepositAmount)
          : 0;
      const rawRentalReturnBy = normalizeText(input.rentalReturnBy);
      const rentalReturnBy =
        rawRentalReturnBy && /^\d{4}-\d{2}-\d{2}$/.test(rawRentalReturnBy)
          ? rawRentalReturnBy
          : null;

      const { error: orderUpdateError } = await supabase
        .from("orders")
        .update({
          delivery_address: fulfillmentMethod === "delivery" ? venueAddress : null,
          event_date: eventDate,
          event_type: eventType,
          fulfillment_method: fulfillmentMethod,
          fulfillment_window: timeWindow,
          ...(itemEdits.length === 0 && input.summaryLabel !== undefined
            ? { internal_summary: summaryLabel }
            : {}),
          metadata: metaObj,
          production_notes: kitchenNotes,
          ...(input.rentalItem !== undefined
            ? {
                rental_deposit_amount: rentalDepositAmount,
                rental_item: rentalItem,
                rental_return_by: rentalReturnBy,
                rental_returned: Boolean(input.rentalReturned),
              }
            : {}),
          venue_address: venueAddress,
          venue_name: venueName,
        })
        .eq("id", currentOrder.id);
      assertSupabaseOk(orderUpdateError, "Could not save order details");

      if (contactScope === "customer_everywhere") {
        const { error: customerUpdateError } = await supabase
          .from("customers")
          .update({
            ...(clientEmail ? { email: clientEmail } : {}),
            full_name: clientName,
            phone: clientPhone,
          })
          .eq("id", currentOrder.customer_id);
        assertSupabaseOk(customerUpdateError, "Could not update client contact info");
      }

      const linkedInquiryItemEdits: Array<{
        designNotes: string | null;
        flavorNotes: string | null;
        inquiryItemId: string;
        label: string | null;
      }> = [];
      for (const [index, item] of itemEdits.entries()) {
        const { data: updatedItem, error: itemUpdateError } = await supabase
          .from("order_items")
          .update({
            design_notes: item.designNotes,
            flavor_notes: item.flavorNotes,
            // Kitchen notes stay on the first item, as before.
            ...(index === 0 ? { kitchen_notes: kitchenNotes } : {}),
            ...(item.label ? { product_label: item.label } : {}),
          })
          .eq("id", item.id)
          .eq("order_id", currentOrder.id)
          .select("inquiry_item_id")
          .maybeSingle();
        assertSupabaseOk(itemUpdateError, "Could not save order item details");
        if (updatedItem?.inquiry_item_id) {
          linkedInquiryItemEdits.push({
            designNotes: item.designNotes,
            flavorNotes: item.flavorNotes,
            inquiryItemId: updatedItem.inquiry_item_id,
            label: item.label,
          });
        }
      }

      if (itemEdits.length > 0 && summaryWasAutoGenerated) {
        const { data: itemsAfter, error: itemsReloadError } = await supabase
          .from("order_items")
          .select(ORDER_ITEM_SUMMARY_COLUMNS)
          .eq("order_id", currentOrder.id)
          .order("sort_order", { ascending: true });
        assertSupabaseOk(itemsReloadError, "Order saved, but its summary could not refresh");
        const refreshedSummary = buildCustomerItemSummary(itemsAfter ?? []);
        if (refreshedSummary && refreshedSummary !== currentSummary) {
          const { error: summaryUpdateError } = await supabase
            .from("orders")
            .update({ internal_summary: refreshedSummary })
            .eq("id", currentOrder.id);
          assertSupabaseOk(summaryUpdateError, "Order saved, but its summary could not refresh");
        }
      }

      // Keep linked inquiry in sync when editing a main order's event/address/window/items
      if (currentOrder.inquiry_id && (currentOrder.order_kind ?? "main") === "main") {
        const { error: inqSyncErr } = await supabase
          .from("inquiries")
          .update({
            ...(contactScope === "customer_everywhere"
              ? {
                  ...(clientEmail ? { customer_email: clientEmail } : {}),
                  customer_name: clientName,
                  ...(clientPhone ? { customer_phone: clientPhone } : {}),
                }
              : {}),
            delivery_window: timeWindow,
            event_date: eventDate,
            event_type: eventType,
            fulfillment_method: fulfillmentMethod,
            venue_address: venueAddress,
            venue_name: venueName,
          })
          .eq("id", currentOrder.inquiry_id);
        assertSupabaseOk(inqSyncErr, "Order saved, but linked inquiry could not sync");

        for (const linked of linkedInquiryItemEdits) {
          const { error: inqItemSyncErr } = await supabase
            .from("inquiry_items")
            .update({
              design_notes: linked.designNotes,
              flavor_notes: linked.flavorNotes,
              ...(linked.label ? { product_label: linked.label } : {}),
            })
            .eq("id", linked.inquiryItemId);
          assertSupabaseOk(inqItemSyncErr, "Order item saved, but linked inquiry item could not sync");
        }
      }

      if (kitchenNotes) {
        if (input.pinnedNoteId) {
          const { error: noteUpdateError } = await supabase
            .from("order_notes")
            .update({ is_pinned: true, note_body: kitchenNotes })
            .eq("id", input.pinnedNoteId)
            .eq("order_id", currentOrder.id);
          assertSupabaseOk(noteUpdateError, "Could not update kitchen note");
        } else {
          const { error: noteInsertError } = await supabase.from("order_notes").insert({
            author_profile_id: admin.id,
            is_pinned: true,
            note_body: kitchenNotes,
            note_type: "internal",
            order_id: currentOrder.id,
          });
          assertSupabaseOk(noteInsertError, "Could not save kitchen note");
        }
      }

      if (currentOrder.status === "confirmed" || currentOrder.status === "in-production") {
        await ensureOrderCalendarRow(supabase, {
          customerId: currentOrder.customer_id,
          customerName: clientName,
          eventDate,
          eventType,
          fulfillmentMethod,
          fulfillmentWindow: timeWindow,
          inquiryId: currentOrder.inquiry_id,
          orderId: currentOrder.id,
          venueAddress,
          venueName,
        });
      }

      revalidateStudioPaths(currentOrder.id, currentOrder.inquiry_id);
      return {
        message: "Order details saved.",
        ok: true,
        orderId: currentOrder.id,
      };
    }

    if (input.inquiryId) {
      const { error: inquiryUpdateError } = await supabase
        .from("inquiries")
        .update({
          ...(clientEmail ? { customer_email: clientEmail } : {}),
          customer_name: clientName,
          ...(clientPhone ? { customer_phone: clientPhone } : {}),
          delivery_window: timeWindow,
          event_date: eventDate,
          event_type: eventType,
          fulfillment_method: fulfillmentMethod,
          // The wizard's internal summary stays intact when the inquiry has items.
          ...(itemEdits.length === 0 && input.summaryLabel !== undefined
            ? { internal_summary: summaryLabel }
            : {}),
          venue_address: venueAddress,
          venue_name: venueName,
        })
        .eq("id", input.inquiryId);
      assertSupabaseOk(inquiryUpdateError, "Could not save inquiry details");

      for (const item of itemEdits) {
        const { error: itemUpdateError } = await supabase
          .from("inquiry_items")
          .update({
            design_notes: item.designNotes,
            flavor_notes: item.flavorNotes,
            ...(item.label ? { product_label: item.label } : {}),
          })
          .eq("id", item.id)
          .eq("inquiry_id", input.inquiryId);
        assertSupabaseOk(itemUpdateError, "Could not save inquiry item details");
      }

      if (kitchenNotes) {
        if (input.pinnedNoteId) {
          const { error: noteUpdateError } = await supabase
            .from("inquiry_notes")
            .update({ is_pinned: true, note_body: kitchenNotes })
            .eq("id", input.pinnedNoteId)
            .eq("inquiry_id", input.inquiryId);
          assertSupabaseOk(noteUpdateError, "Could not update inquiry note");
        } else {
          const { error: noteInsertError } = await supabase.from("inquiry_notes").insert({
            author_profile_id: admin.id,
            inquiry_id: input.inquiryId,
            is_pinned: true,
            note_body: kitchenNotes,
            note_type: "internal",
          });
          assertSupabaseOk(noteInsertError, "Could not save inquiry note");
        }
      }

      revalidateStudioPaths(null, input.inquiryId);
      return {
        message: "Inquiry details saved.",
        ok: true,
      };
    }

    return { message: "Something went wrong opening this order. Close it and open it again.", ok: false };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "That didn't save. Nothing changed. Try again.",
      ok: false,
    };
  }
}

export async function quickPriceAndPushSquareAction(input: {
  depositDueAmount?: number | null;
  inquiryId: string | null;
  kind: "inquiry" | "order";
  orderId: string | null;
  pushToSquare: boolean;
  totalAmount: number;
}): Promise<StudioActionResponse> {
  const admin = await requireAdmin();

  if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
    return {
      message: "Enter a total price above $0.",
      ok: false,
    };
  }

  const totalAmount = roundMoney(input.totalAmount);
  const depositDueAmount =
    input.depositDueAmount !== undefined &&
    input.depositDueAmount !== null &&
    Number.isFinite(input.depositDueAmount) &&
    input.depositDueAmount >= 0
      ? Math.min(roundMoney(input.depositDueAmount), totalAmount)
      : roundMoney(totalAmount * 0.5);

  const supabase = createAdminClient();

  try {
    let targetOrderId = input.orderId;
    let copySummary = "";

    if (input.kind === "inquiry" && input.inquiryId) {
      const bridged = await autoBridgeInquiryToOrder({
        adminProfileId: admin.id,
        explicitDepositAmount: depositDueAmount,
        explicitTotalAmount: totalAmount,
        inquiryId: input.inquiryId,
        supabase,
        targetStatus: "quoted",
      });
      targetOrderId = bridged.orderId;
      copySummary = buildCopyForSquareSummary({
        clientEmail: bridged.clientEmail,
        clientName: bridged.clientName,
        clientPhone: bridged.clientPhone,
        depositDueAmount: bridged.depositDueAmount,
        eventDate: bridged.eventDate,
        eventType: bridged.eventType,
        fulfillmentMethod: bridged.fulfillmentMethod,
        itemSummary: bridged.itemSummary,
        timeWindow: bridged.timeWindow,
        totalAmount: bridged.totalAmount,
      });
    } else if (targetOrderId) {
      const { data: orderRow, error: orderLoadError } = await supabase
        .from("orders")
        .select(
          "id, status, quoted_at, discount_amount, delivery_fee, tax_amount, event_date, event_type, fulfillment_method, fulfillment_window, internal_summary, customers(full_name, email, phone), payments(amount, payment_type, status)",
        )
        .eq("id", targetOrderId)
        .maybeSingle();

      assertSupabaseOk(orderLoadError, "Could not load order for pricing");
      if (!orderRow) {
        return { message: "Order could not be found.", ok: false };
      }

      // The Board price field holds the grand total (ticket.totalAmount):
      // keep total = entered and derive subtotal = entered - delivery - tax + discount
      // so saving an unchanged pre-filled price is a strict no-op and Square gets the grand total.
      const resolvedTotals = resolveOrderTotalsFromGrandTotal({
        deliveryFee: orderRow.delivery_fee,
        discountAmount: orderRow.discount_amount,
        grandTotal: totalAmount,
        taxAmount: orderRow.tax_amount,
      });
      const effectiveDepositDue = Math.min(depositDueAmount, resolvedTotals.totalAmount);

      const paymentSnapshot = calculateOrderPaymentSnapshot(
        {
          deposit_due_amount: effectiveDepositDue,
          total_amount: resolvedTotals.totalAmount,
        },
        orderRow.payments ?? [],
      );

      const { error: priceUpdateErr } = await supabase
        .from("orders")
        .update({
          balance_due_amount: paymentSnapshot.balanceDue,
          deposit_due_amount: effectiveDepositDue,
          payment_status: paymentSnapshot.paymentStatus,
          ...(orderRow.status === "draft"
            ? { quoted_at: orderRow.quoted_at ?? new Date().toISOString(), status: "quoted" }
            : {}),
          subtotal_amount: resolvedTotals.subtotalAmount,
          total_amount: resolvedTotals.totalAmount,
        })
        .eq("id", targetOrderId);
      assertSupabaseOk(priceUpdateErr, "Could not save quote price");

      copySummary = buildCopyForSquareSummary({
        clientEmail: orderRow.customers?.email ?? "",
        clientName: orderRow.customers?.full_name ?? "Sweet Fork Client",
        clientPhone: orderRow.customers?.phone ?? "",
        depositDueAmount: effectiveDepositDue,
        eventDate: orderRow.event_date,
        eventType: orderRow.event_type,
        fulfillmentMethod: orderRow.fulfillment_method,
        itemSummary: customerSafeSummary(orderRow.internal_summary) ?? orderRow.event_type,
        timeWindow: orderRow.fulfillment_window ?? "",
        totalAmount: resolvedTotals.totalAmount,
      });
    } else {
      return { message: "Something went wrong opening this order. Close it and open it again.", ok: false };
    }

    if (input.pushToSquare && isSquareConfigured()) {
      const sqRes = await pushOrderDraftToSquare(targetOrderId!);
      revalidateStudioPaths(targetOrderId, input.inquiryId);

      if (sqRes.ok) {
        return {
          copySummary,
          invoiceNumber: sqRes.invoiceNumber,
          invoiceUrl: sqRes.invoiceUrl,
          message: sqRes.message,
          ok: true,
          orderId: targetOrderId,
          pushedToSquare: true,
        };
      }

      return {
        copySummary,
        message: `Saved $${totalAmount} quote (${sqRes.message})`,
        ok: true,
        orderId: targetOrderId,
        pushedToSquare: false,
      };
    }

    revalidateStudioPaths(targetOrderId, input.inquiryId);
    return {
      copySummary,
      message: input.pushToSquare
        ? `Saved $${totalAmount} quote ($${depositDueAmount} deposit). Square API isn't connected yet — summary ready to copy.`
        : `Saved $${totalAmount} total ($${depositDueAmount} deposit).`,
      ok: true,
      orderId: targetOrderId,
      pushedToSquare: false,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Unable to save price or Square draft.",
      ok: false,
    };
  }
}

export type StudioCloseReason =
  | "customer_declined"
  | "no_response"
  | "melissa_declined"
  | "scam_spam"
  | "other";

export async function advanceStudioTicketStageAction(input: {
  forceCompleteWithBalance?: boolean;
  inquiryId: string | null;
  kind: "inquiry" | "order";
  orderId: string | null;
  targetStage: StudioBoardStage;
}): Promise<StudioActionResponse> {
  const admin = await requireAdmin();
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  try {
    if (input.kind === "inquiry" && input.inquiryId) {
      if (input.targetStage === "inquiries") {
        const { error: moveErr } = await supabase
          .from("inquiries")
          .update({ status: "reviewing" })
          .eq("id", input.inquiryId);
        assertSupabaseOk(moveErr, "Could not move inquiry");
        revalidateStudioPaths(null, input.inquiryId);
        return { message: "Moved to Inquiries.", ok: true };
      }

      if (input.targetStage === "quoted") {
        const { data: current, error: currentErr } = await supabase
          .from("inquiries")
          .select("reviewed_at")
          .eq("id", input.inquiryId)
          .maybeSingle();
        assertSupabaseOk(currentErr, "Could not load inquiry");

        const { error: quoteErr } = await supabase
          .from("inquiries")
          .update({
            reviewed_at: current?.reviewed_at ?? nowIso,
            status: "quoted",
          })
          .eq("id", input.inquiryId);
        assertSupabaseOk(quoteErr, "Could not mark inquiry quoted");

        revalidateStudioPaths(null, input.inquiryId);
        return { message: "Marked Quoted.", ok: true };
      }

      if (input.targetStage === "baking" || input.targetStage === "picked-up") {
        const bridged = await autoBridgeInquiryToOrder({
          adminProfileId: admin.id,
          inquiryId: input.inquiryId,
          supabase,
          targetStatus: "confirmed",
        });

        if (input.targetStage === "picked-up") {
          const [{ data: bridgedPayments, error: payErr }, { data: creditRows, error: credErr }] =
            await Promise.all([
              supabase
                .from("payments")
                .select("amount, payment_type, status")
                .eq("order_id", bridged.orderId),
              supabase
                .from("orders")
                .select("credit_amount")
                .eq("credit_toward_order_id", bridged.orderId)
                .neq("status", "cancelled"),
            ]);
          assertSupabaseOk(payErr, "Could not verify payment balance");
          assertSupabaseOk(credErr, "Could not verify applied credits");

          const appliedCredits = (creditRows ?? []).reduce(
            (sum, row) => sum + Math.max(0, Number(row.credit_amount ?? 0)),
            0,
          );
          const paymentSnapshot = calculateOrderPaymentSnapshot(
            {
              applied_credits: appliedCredits,
              deposit_due_amount: bridged.depositDueAmount,
              total_amount: bridged.totalAmount,
            },
            bridgedPayments ?? [],
          );

          if (paymentSnapshot.balanceDue > 0.01 && !input.forceCompleteWithBalance) {
            revalidateStudioPaths(bridged.orderId, input.inquiryId);
            return {
              message: `Balance of $${paymentSnapshot.balanceDue} is still owed. Record the final payment or confirm completion.`,
              ok: false,
              orderId: bridged.orderId,
            };
          }

          const { error: completeErr } = await supabase
            .from("orders")
            .update({
              completed_at: nowIso,
              fulfilled_at: nowIso,
              status: "completed",
            })
            .eq("id", bridged.orderId);
          assertSupabaseOk(completeErr, "Could not mark order completed");
        }

        revalidateStudioPaths(bridged.orderId, input.inquiryId);
        return {
          message:
            input.targetStage === "baking"
              ? "Auto-bridged to Baking order & added to Calendar."
              : bridged.fulfillmentMethod === "delivery"
                ? "Marked Delivered — ready for Google Review thank-you!"
                : "Marked Picked Up — ready for Google Review thank-you!",
          ok: true,
          orderId: bridged.orderId,
        };
      }
    }

    if (input.orderId) {
      const { data: order, error: loadOrderErr } = await supabase
        .from("orders")
        .select(
          "id, customer_id, inquiry_id, event_date, event_type, fulfillment_method, fulfillment_window, venue_name, venue_address, delivery_address, total_amount, confirmed_at, quoted_at, fulfilled_at, completed_at, customers(full_name)",
        )
        .eq("id", input.orderId)
        .maybeSingle();

      assertSupabaseOk(loadOrderErr, "Could not load order");
      if (!order) {
        return { message: "Order could not be found.", ok: false };
      }

      if (input.targetStage === "quoted" || input.targetStage === "inquiries") {
        const { error: quoteOrderErr } = await supabase
          .from("orders")
          .update({
            completed_at: null,
            fulfilled_at: null,
            quoted_at: order.quoted_at ?? nowIso,
            status: "quoted",
          })
          .eq("id", order.id);
        assertSupabaseOk(quoteOrderErr, "Could not move order to Quoted");
        // Undoing "Lock Baking" must not leave the order on the family calendar.
        const gcalDel = await deleteOrderGoogleCalendarEvent(order.id);
        revalidateStudioPaths(order.id, order.inquiry_id);
        return {
          message: gcalDel.warning ? "Moved to Quoted. Check your phone calendar: the baking day may still be there." : "Moved to Quoted.",
          ok: true,
          orderId: order.id,
        };
      }

      if (input.targetStage === "baking") {
        const blockers = getLockBakingBlockers({
          finalizedPrice: order.total_amount,
          fulfillmentMethod: order.fulfillment_method,
          timeWindow: order.fulfillment_window,
          venueAddress: order.delivery_address ?? order.venue_address,
        });
        if (blockers.length > 0) {
          return {
            message: `Cannot lock Baking yet: ${blockers.join(", ")}.`,
            ok: false,
            orderId: order.id,
          };
        }
        const { error: confirmOrderErr } = await supabase
          .from("orders")
          .update({
            // Cleared so Undo from Picked Up does not leave a stale completion time.
            completed_at: null,
            confirmed_at: order.confirmed_at ?? nowIso,
            fulfilled_at: null,
            status: "confirmed",
          })
          .eq("id", order.id);
        assertSupabaseOk(confirmOrderErr, "Could not lock order onto Baking");

        const calendarOutcome = await ensureOrderCalendarRow(supabase, {
          customerId: order.customer_id,
          customerName: order.customers?.full_name ?? "Sweet Fork Client",
          eventDate: order.event_date,
          eventType: order.event_type,
          fulfillmentMethod: order.fulfillment_method,
          fulfillmentWindow: order.fulfillment_window,
          inquiryId: order.inquiry_id,
          orderId: order.id,
          venueAddress: order.venue_address ?? order.delivery_address,
          venueName: order.venue_name,
        });

        revalidateStudioPaths(order.id, order.inquiry_id);
        return {
          message: calendarOutcome.warning
            ? `Locked onto Baking. ${calendarOutcome.warning}`
            : calendarOutcome.syncedToGoogle
              ? "Locked onto Baking & pushed to Google Calendar / Skylight."
              : "Locked onto Baking & scheduled on Studio Calendar.",
          ok: true,
          orderId: order.id,
        };
      }

      if (input.targetStage === "picked-up") {
        const [{ data: orderPayments, error: payLoadErr }, { data: creditRows, error: credErr }] =
          await Promise.all([
            supabase
              .from("payments")
              .select("amount, payment_type, status")
              .eq("order_id", order.id),
            supabase
              .from("orders")
              .select("credit_amount")
              .eq("credit_toward_order_id", order.id)
              .neq("status", "cancelled"),
          ]);
        assertSupabaseOk(payLoadErr, "Could not verify payment balance");
        assertSupabaseOk(credErr, "Could not verify applied credits");

        const appliedCredits = (creditRows ?? []).reduce(
          (sum, row) => sum + Math.max(0, Number(row.credit_amount ?? 0)),
          0,
        );
        const paymentSnapshot = calculateOrderPaymentSnapshot(
          {
            applied_credits: appliedCredits,
            deposit_due_amount: 0,
            total_amount: order.total_amount,
          },
          orderPayments ?? [],
        );
        const remainingBalance = paymentSnapshot.balanceDue;

        if (remainingBalance > 0.01 && !input.forceCompleteWithBalance) {
          return {
            message: `Balance of $${remainingBalance} is still owed. Record the final payment or confirm completion.`,
            ok: false,
            orderId: order.id,
          };
        }

        const { error: completeOrderErr } = await supabase
          .from("orders")
          .update({
            completed_at: order.completed_at ?? nowIso,
            fulfilled_at: order.fulfilled_at ?? nowIso,
            status: "completed",
          })
          .eq("id", order.id);
        assertSupabaseOk(completeOrderErr, "Could not mark order fulfilled");

        revalidateStudioPaths(order.id, order.inquiry_id);
        return {
          message:
            order.fulfillment_method === "delivery"
              ? "Marked Delivered — ready for Google Review thank-you!"
              : "Marked Picked Up — ready for Google Review thank-you!",
          ok: true,
          orderId: order.id,
        };
      }
    }

    return { message: "Ticket could not be advanced.", ok: false };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Stage transition could not be completed.",
      ok: false,
    };
  }
}

export async function syncStudioSquareAction(): Promise<StudioActionResponse> {
  await requireAdmin();

  const res = await syncRecentSquareInvoices();
  revalidateStudioPaths();

  return {
    message: res.message,
    ok: res.ok,
  };
}

export async function closeStudioTicketAction(input: {
  cancelSquareInvoice?: boolean;
  closeReason?: StudioCloseReason;
  depositDisposition?: "keep" | "refund";
  inquiryId: string | null;
  kind: "inquiry" | "order";
  orderId: string | null;
}): Promise<StudioActionResponse> {
  await requireAdmin();
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();
  const closeReason: StudioCloseReason = input.closeReason ?? "no_response";
  const inquiryStatusForReason: Enums<"inquiry_status"> =
    closeReason === "customer_declined" || closeReason === "melissa_declined"
      ? "declined"
      : "archived";

  try {
    if (input.kind === "inquiry" && input.inquiryId) {
      const { data: currentInq, error: inqLoadErr } = await supabase
        .from("inquiries")
        .select("metadata")
        .eq("id", input.inquiryId)
        .maybeSingle();
      assertSupabaseOk(inqLoadErr, "Could not load inquiry");

      const baseMeta =
        currentInq?.metadata &&
        typeof currentInq.metadata === "object" &&
        !Array.isArray(currentInq.metadata)
          ? ({ ...currentInq.metadata } as Record<string, Json>)
          : {};

      const { error } = await supabase
        .from("inquiries")
        .update({
          archived_at: nowIso,
          metadata: {
            ...baseMeta,
            closeReason,
            closedAt: nowIso,
          },
          status: inquiryStatusForReason,
        })
        .eq("id", input.inquiryId);

      assertSupabaseOk(error, "Could not close this inquiry");

      revalidateStudioPaths(null, input.inquiryId);
      return {
        message: "Closed and taken off the Board. You can still find it under Inquiries.",
        ok: true,
      };
    }

    if (input.orderId) {
      const { data: order, error: fetchError } = await supabase
        .from("orders")
        .select(
          "id, customer_id, inquiry_id, discount_amount, total_amount, deposit_due_amount, metadata, payments(amount, payment_type, status)",
        )
        .eq("id", input.orderId)
        .maybeSingle();

      assertSupabaseOk(fetchError, "Could not load order");
      if (!order) {
        return { message: "Order could not be found.", ok: false };
      }

      const orderMeta =
        order.metadata && typeof order.metadata === "object" && !Array.isArray(order.metadata)
          ? ({ ...order.metadata } as Record<string, Json>)
          : {};

      const notes: string[] = [];

      // Handle paid deposit disposition (Refund vs Keep) using shared payment math
      const paymentSnapshot = calculateOrderPaymentSnapshot(order, order.payments ?? []);
      const netPaid = paymentSnapshot.totalPaid;

      let nextPaymentStatus: Enums<"payment_status"> | undefined;
      let netOrderPatch: { balance_due_amount?: number; discount_amount?: number; total_amount?: number } =
        {};
      if (netPaid > 0.01 && input.depositDisposition === "refund") {
        const refundAmount = roundMoney(netPaid);
        const { error: refundErr } = await supabase.from("payments").insert({
          amount: -Math.abs(refundAmount),
          currency_code: "USD",
          customer_id: order.customer_id,
          method: "other",
          notes: `Refund recorded on cancellation (${closeReason.replace("_", " ")})`,
          order_id: order.id,
          paid_at: nowIso,
          payment_type: "refund",
          status: "paid",
        });
        assertSupabaseOk(refundErr, "Could not record refund payment");
        const adjustedNet = applyRefundToOrderNet(order, refundAmount);
        netOrderPatch = {
          balance_due_amount: 0,
          discount_amount: adjustedNet.discount_amount,
          total_amount: adjustedNet.total_amount,
        };
        nextPaymentStatus = "refunded";
        notes.push(`Recorded $${refundAmount} refund.`);
      } else if (netPaid > 0.01 && input.depositDisposition === "keep") {
        notes.push(`Kept $${roundMoney(netPaid)} deposit.`);
      }

      // Optionally cancel open Square invoice
      const squareInvoiceId =
        typeof orderMeta.squareInvoiceId === "string" && orderMeta.squareInvoiceId.trim()
          ? orderMeta.squareInvoiceId.trim()
          : null;

      if (input.cancelSquareInvoice && squareInvoiceId && isSquareConfigured()) {
        const sqCancel = await cancelSquareInvoice(squareInvoiceId);
        if (sqCancel.ok) {
          orderMeta.squareInvoiceStatus = "CANCELED";
          notes.push("Canceled Square invoice.");
        } else {
          notes.push(`Square invoice not canceled: ${sqCancel.message}`);
        }
      } else if (squareInvoiceId) {
        notes.push("Remember to cancel the Square invoice in Square if it was sent.");
      }

      const { error: cancelError } = await supabase
        .from("orders")
        .update({
          cancelled_at: nowIso,
          ...netOrderPatch,
          metadata: {
            ...orderMeta,
            closeReason,
            closedAt: nowIso,
            ...(input.depositDisposition ? { depositDisposition: input.depositDisposition } : {}),
          },
          ...(nextPaymentStatus ? { payment_status: nextPaymentStatus } : {}),
          status: "cancelled",
        })
        .eq("id", order.id);

      assertSupabaseOk(cancelError, "Could not cancel this order");

      if (order.inquiry_id) {
        const { data: linkedInq } = await supabase
          .from("inquiries")
          .select("metadata")
          .eq("id", order.inquiry_id)
          .maybeSingle();
        const linkedMeta =
          linkedInq?.metadata &&
          typeof linkedInq.metadata === "object" &&
          !Array.isArray(linkedInq.metadata)
            ? ({ ...linkedInq.metadata } as Record<string, Json>)
            : {};

        const { error: inqErr } = await supabase
          .from("inquiries")
          .update({
            archived_at: nowIso,
            metadata: {
              ...linkedMeta,
              closeReason,
              closedAt: nowIso,
            },
            status: inquiryStatusForReason,
          })
          .eq("id", order.inquiry_id);
        assertSupabaseOk(inqErr, "Order cancelled, but linked inquiry could not be archived");
      }

      // Remove Studio calendar row & Google Calendar / Skylight event
      const gcalDel = await deleteOrderGoogleCalendarEvent(order.id);
      if (gcalDel.deletedGoogleEvent) {
        notes.push("Removed from Google Calendar & Skylight.");
      } else if (gcalDel.warning) {
        notes.push("Check your phone calendar: the baking day may still be there.");
      }

      revalidateStudioPaths(order.id, order.inquiry_id);
      return {
        message: ["Closed & removed from Board.", ...notes].join(" "),
        ok: true,
        orderId: order.id,
      };
    }

    return { message: "Ticket could not be closed.", ok: false };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Could not close this ticket.",
      ok: false,
    };
  }
}

export async function dismissPickedUpOrderAction(input: {
  orderId: string;
  /** Undo: put a cleared order back on the Board. */
  restore?: boolean;
}): Promise<StudioActionResponse> {
  await requireAdmin();
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  try {
    const { data: order, error: fetchError } = await supabase
      .from("orders")
      .select("id, inquiry_id, metadata")
      .eq("id", input.orderId)
      .maybeSingle();

    if (fetchError || !order) {
      return { message: "Order could not be found.", ok: false };
    }

    const baseMetadata =
      order.metadata && typeof order.metadata === "object" && !Array.isArray(order.metadata)
        ? ({ ...order.metadata } as Record<string, Json>)
        : {};

    const nextMetadata: Record<string, Json> = {
      ...baseMetadata,
      boardDismissedAt: nowIso,
    };
    if (input.restore) {
      delete nextMetadata.boardDismissedAt;
    }

    const { error: updateError } = await supabase
      .from("orders")
      .update({ metadata: nextMetadata })
      .eq("id", order.id);

    if (updateError) {
      return { message: "Could not clear this order from the Board.", ok: false };
    }

    revalidateStudioPaths(order.id, order.inquiry_id);
    return {
      message: input.restore
        ? "Back on the Board."
        : "Cleared from Board — order stays saved in your Client Book & reports.",
      ok: true,
      orderId: order.id,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Could not clear this order from the Board.",
      ok: false,
    };
  }
}

export async function toggleTicketReviewedAction(input: {
  customerId: string | null;
  orderId: string | null;
  reviewed: boolean;
}): Promise<StudioActionResponse> {
  await requireAdmin();

  if (!input.customerId && !input.orderId) {
    return { message: "No client or order record found to mark reviewed.", ok: false };
  }

  const supabase = createAdminClient();

  try {
    const { data: existingRow } = await supabase
      .from("site_settings")
      .select("value_json")
      .eq("setting_key", MANUAL_REVIEWED_CLIENTS_SETTING_KEY)
      .maybeSingle();

    const currentState = parseManualReviewedClients(existingRow?.value_json ?? null);
    const nextState = applyManualReviewedToggle(currentState, {
      customerId: input.customerId,
      orderId: input.orderId,
      reviewed: input.reviewed,
    });

    const { error } = await supabase.from("site_settings").upsert(
      {
        category_key: "studio",
        description: "Clients and orders manually marked as reviewed on Google.",
        is_public: false,
        label: "Studio Manual Reviewed Clients",
        setting_key: MANUAL_REVIEWED_CLIENTS_SETTING_KEY,
        value_json: toManualReviewedSettingJson(nextState),
      },
      { onConflict: "setting_key" },
    );

    if (error) {
      return { message: "Could not update review status right now.", ok: false };
    }

    revalidateStudioPaths(input.orderId, null);
    return {
      message: input.reviewed
        ? "Marked as reviewed on Google."
        : "Removed manual review mark.",
      ok: true,
      orderId: input.orderId,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Could not update review status.",
      ok: false,
    };
  }
}

export async function createLinkedOrderFromInquiryAction(input: {
  eventDate: string;
  inquiryId: string;
  label: string;
  orderKind: Exclude<Enums<"order_kind">, "main">;
  totalAmount: number;
}): Promise<StudioActionResponse> {
  await requireAdmin();

  const totalAmount = roundMoney(input.totalAmount);
  if (!input.inquiryId || !Number.isFinite(totalAmount) || totalAmount <= 0) {
    return { message: "Enter a valid price greater than $0.", ok: false };
  }

  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  try {
    const { data: inquiry, error: inqError } = await supabase
      .from("inquiries")
      .select(
        "id, customer_id, customer_name, customer_email, customer_phone, instagram_handle, preferred_contact, how_did_you_hear, event_type, event_date, fulfillment_method, delivery_window, venue_name, venue_address, submitted_at",
      )
      .eq("id", input.inquiryId)
      .maybeSingle();

    if (inqError || !inquiry) {
      return { message: "Inquiry could not be loaded.", ok: false };
    }

    let customerId = inquiry.customer_id;
    if (!customerId && inquiry.customer_email.trim()) {
      const { data: matched } = await supabase
        .from("customers")
        .select("id")
        .ilike("email", inquiry.customer_email.trim())
        .limit(1)
        .maybeSingle();
      customerId = matched?.id ?? null;
    }

    if (!customerId) {
      const { data: created, error: custError } = await supabase
        .from("customers")
        .insert({
          email: inquiry.customer_email,
          full_name: inquiry.customer_name,
          instagram_handle: inquiry.instagram_handle,
          last_inquiry_at: inquiry.submitted_at,
          last_order_at: nowIso,
          lead_source: inquiry.how_did_you_hear,
          phone: inquiry.customer_phone,
          preferred_contact: inquiry.preferred_contact,
        })
        .select("id")
        .single();

      if (custError || !created) {
        return { message: "That didn't save. Nothing changed. Try again.", ok: false };
      }
      customerId = created.id;

      const { error: linkCustErr } = await supabase
        .from("inquiries")
        .update({ customer_id: customerId })
        .eq("id", inquiry.id);
      if (linkCustErr) {
        console.error("[board] link client failed", linkCustErr.message);
        return { message: "That didn't save. Nothing changed. Try again.", ok: false };
      }
    }

    const kindLabel =
      input.orderKind === "tasting"
        ? "Tasting"
        : input.orderKind === "rental"
          ? "Rental"
          : "Add-on";
    const summaryLabel = normalizeText(input.label) ?? `${kindLabel} · ${inquiry.event_type}`;
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(input.eventDate.trim())
      ? input.eventDate.trim()
      : inquiry.event_date;

    const { data: createdOrder, error: orderErr } = await supabase
      .from("orders")
      .insert({
        balance_due_amount: totalAmount,
        customer_id: customerId,
        deposit_due_amount: totalAmount,
        event_date: targetDate,
        event_type: `${kindLabel} (${inquiry.event_type})`,
        fulfillment_method: "pickup",
        fulfillment_window: inquiry.delivery_window,
        inquiry_id: inquiry.id,
        internal_summary: summaryLabel,
        metadata: {},
        order_kind: input.orderKind,
        payment_status: "unpaid",
        quoted_at: nowIso,
        status: "quoted",
        subtotal_amount: totalAmount,
        tax_amount: 0,
        total_amount: totalAmount,
      })
      .select("id")
      .single();

    if (orderErr || !createdOrder) {
      console.error("[board] create order failed", orderErr?.message ?? "no row");
      return {
        message: "That didn't save. Nothing changed. Try again.",
        ok: false,
      };
    }

    const { error: itemErr } = await supabase.from("order_items").insert({
      line_total: totalAmount,
      order_id: createdOrder.id,
      product_label: summaryLabel,
      product_type: "custom-cake",
      quantity: 1,
      sort_order: 1,
      unit_price: totalAmount,
    });
    if (itemErr) {
      return {
        message: "The order was created, but its item didn't save. Open the order and add the item.",
        ok: false,
        orderId: createdOrder.id,
      };
    }

    revalidateStudioPaths(createdOrder.id, inquiry.id);
    return {
      message: `Created $${totalAmount} ${kindLabel} order — your main inquiry stays open on the Board.`,
      ok: true,
      orderId: createdOrder.id,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Could not create linked order.",
      ok: false,
    };
  }
}

export async function applyOrderCreditAction(input: {
  creditAmount: number;
  sourceOrderId: string;
  targetOrderId: string | null;
}): Promise<StudioActionResponse> {
  await requireAdmin();

  if (!input.sourceOrderId) {
    return { message: "Source order is required.", ok: false };
  }

  const normalizedCredit = input.targetOrderId ? roundMoney(input.creditAmount) : 0;
  if (input.targetOrderId && (!Number.isFinite(normalizedCredit) || normalizedCredit < 0)) {
    return { message: "Enter a valid non-negative credit amount.", ok: false };
  }
  if (input.targetOrderId && input.targetOrderId === input.sourceOrderId) {
    return { message: "An order cannot credit toward itself.", ok: false };
  }

  const supabase = createAdminClient();
  const { error } = await supabase
    .from("orders")
    .update({
      credit_amount: normalizedCredit,
      credit_toward_order_id: input.targetOrderId,
    })
    .eq("id", input.sourceOrderId);

  if (error) {
    console.error("[board] order credit failed", error.message);
    return { message: "That didn't save. Nothing changed. Try again.", ok: false };
  }

  revalidateStudioPaths(input.sourceOrderId, null);
  if (input.targetOrderId) {
    revalidateStudioPaths(input.targetOrderId, null);
  }

  return {
    message: input.targetOrderId
      ? `Applied $${normalizedCredit} credit toward the selected main order.`
      : "Cleared order credit link.",
    ok: true,
    orderId: input.sourceOrderId,
  };
}

async function removeUnmatchedSquareInvoiceFromCache(
  supabase: ReturnType<typeof createAdminClient>,
  invoiceId: string,
): Promise<void> {
  const { data } = await supabase
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", UNMATCHED_SQUARE_INVOICES_SETTING_KEY)
    .maybeSingle();

  const raw =
    data?.value_json && typeof data.value_json === "object" && !Array.isArray(data.value_json)
      ? (data.value_json as Record<string, Json>)
      : null;
  const list = Array.isArray(raw?.invoices) ? raw.invoices : [];
  const filtered = list.filter(
    (entry) =>
      !(
        entry &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        (entry as Record<string, Json>).invoiceId === invoiceId
      ),
  );

  await supabase.from("site_settings").upsert(
    {
      category_key: "integrations",
      description: "Recent Square invoices not yet linked to a Studio order.",
      is_public: false,
      label: "Unmatched Square Invoices",
      setting_key: UNMATCHED_SQUARE_INVOICES_SETTING_KEY,
      value_json: {
        invoices: filtered as Json,
        lastSyncedAt: new Date().toISOString(),
      },
    },
    { onConflict: "setting_key" },
  );
}

export async function createOrderFromSquareInvoiceAction(
  invoice: UnmatchedSquareInvoice,
  options?: { forceCreateDuplicate?: boolean },
): Promise<StudioActionResponse> {
  await requireAdmin();

  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  try {
    const totalAmount = roundMoney(Math.max(invoice.amountDollars, invoice.completedDollars));
    const eventDate =
      invoice.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(invoice.eventDate)
        ? invoice.eventDate
        : nowIso.slice(0, 10);

    // Check for an existing order matching the same customer + event date or amount before creating a duplicate
    if (!options?.forceCreateDuplicate) {
      const { data: existingOrders, error: dupCheckErr } = await supabase
        .from("orders")
        .select("id, event_date, total_amount, status, customers(full_name, email)")
        .neq("status", "cancelled")
        .order("event_date", { ascending: false })
        .limit(300);
      assertSupabaseOk(dupCheckErr, "Could not check for matching orders");

      const invEmail = (invoice.customerEmail ?? "").trim().toLowerCase();
      const invName = (invoice.customerName ?? "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, "")
        .replace(/\s+/g, " ");
      const invFirst = invName.split(" ")[0] ?? "";

      const matchingOrder = (existingOrders ?? []).find((ord) => {
        const cust = ord.customers;
        const custEmail = (cust?.email ?? "").trim().toLowerCase();
        const custName = (cust?.full_name ?? "")
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, "")
          .replace(/\s+/g, " ");
        const custFirst = custName.split(" ")[0] ?? "";

        const customerMatches =
          (invEmail && custEmail && invEmail === custEmail) ||
          (invName && custName && invName === custName) ||
          (invFirst.length >= 3 && invFirst === custFirst);

        if (!customerMatches) {
          return false;
        }

        const dateDiffDays =
          invoice.eventDate && ord.event_date
            ? Math.abs(
                Math.round(
                  (Date.parse(`${invoice.eventDate}T12:00:00Z`) -
                    Date.parse(`${ord.event_date}T12:00:00Z`)) /
                    (24 * 60 * 60 * 1000),
                ),
              )
            : null;
        const dateMatches = dateDiffDays !== null && dateDiffDays <= 7;
        const amountMatches = totalAmount > 0 && Math.abs(ord.total_amount - totalAmount) <= 1.01;

        return dateMatches || amountMatches;
      });

      if (matchingOrder) {
        const matchSummary = `${matchingOrder.customers?.full_name ?? "Client"} · ${matchingOrder.event_date} · $${Math.round(matchingOrder.total_amount)}`;
        return {
          duplicateMatchOrderId: matchingOrder.id,
          duplicateMatchSummary: matchSummary,
          message: `Existing order found (${matchSummary}). Link to it instead, or confirm to create a separate order.`,
          ok: false,
        };
      }
    }

    let customerId: string | null = null;
    if (invoice.customerEmail) {
      const { data: matched, error: custLookupErr } = await supabase
        .from("customers")
        .select("id")
        .ilike("email", invoice.customerEmail.trim())
        .limit(1)
        .maybeSingle();
      assertSupabaseOk(custLookupErr, "Could not look up customer");
      customerId = matched?.id ?? null;
    }

    if (!customerId) {
      const { data: createdCustomer, error: custErr } = await supabase
        .from("customers")
        .insert({
          email: invoice.customerEmail,
          full_name: invoice.customerName || "Square Customer",
          last_order_at: nowIso,
          lead_source: "square-invoice",
          phone: invoice.customerPhone,
          preferred_contact: invoice.customerPhone ? "text" : "email",
        })
        .select("id")
        .single();
      assertSupabaseOk(custErr, "Could not create customer from Square invoice");
      if (!createdCustomer) {
        return { message: "That didn't save. Nothing changed. Try again.", ok: false };
      }
      customerId = createdCustomer.id;
    }

    const depositDueAmount = roundMoney(totalAmount * 0.5);

    const { data: createdOrder, error: orderErr } = await supabase
      .from("orders")
      .insert({
        balance_due_amount: Math.max(roundMoney(totalAmount - invoice.completedDollars), 0),
        confirmed_at: invoice.completedDollars > 0 ? nowIso : null,
        customer_id: customerId,
        deposit_due_amount: depositDueAmount,
        event_date: eventDate,
        event_type: "Custom Order",
        fulfillment_method: "pickup",
        internal_summary: invoice.title || `Square Invoice #${invoice.invoiceNumber}`,
        metadata: {
          squareInvoiceId: invoice.invoiceId,
          squareInvoiceNumber: invoice.invoiceNumber,
          squareInvoiceStatus: invoice.status,
          ...(invoice.publicUrl ? { squareInvoiceUrl: invoice.publicUrl } : {}),
          ...(invoice.squareOrderId ? { squareOrderId: invoice.squareOrderId } : {}),
        },
        order_kind: "main",
        payment_status: "unpaid",
        quoted_at: nowIso,
        status: invoice.completedDollars > 0 ? "confirmed" : "quoted",
        subtotal_amount: totalAmount,
        tax_amount: 0,
        total_amount: totalAmount,
      })
      .select("id")
      .single();

    assertSupabaseOk(orderErr, "Could not create Studio order from Square invoice");
    if (!createdOrder) {
      return { message: "That didn't save. Nothing changed. Try again.", ok: false };
    }

    const { error: itemErr } = await supabase.from("order_items").insert({
      line_total: totalAmount,
      order_id: createdOrder.id,
      product_label: invoice.title || `Square Invoice #${invoice.invoiceNumber}`,
      product_type: "custom-cake",
      quantity: 1,
      sort_order: 1,
      unit_price: totalAmount,
    });
    assertSupabaseOk(itemErr, "Order created, but line item could not be added");

    await removeUnmatchedSquareInvoiceFromCache(supabase, invoice.invoiceId);
    if (isSquareConfigured()) {
      await syncRecentSquareInvoices().catch(() => {
        // Non-fatal follow-up sync
      });
    }

    revalidateStudioPaths(createdOrder.id, null);
    return {
      message: `Created an order from Square #${invoice.invoiceNumber} (${invoice.customerName}).`,
      ok: true,
      orderId: createdOrder.id,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Could not create order from Square invoice.",
      ok: false,
    };
  }
}

export async function linkSquareInvoiceToOrderAction(input: {
  /** Link to an open inquiry: it becomes a Quoted order priced from the invoice first. */
  inquiryId?: string | null;
  invoice: UnmatchedSquareInvoice;
  orderId?: string | null;
}): Promise<StudioActionResponse> {
  const admin = await requireAdmin();

  if ((!input.orderId && !input.inquiryId) || !input.invoice.invoiceId) {
    return { message: "Pick an order or inquiry to link this Square invoice to.", ok: false };
  }

  const supabase = createAdminClient();
  const invoiceTotal =
    typeof input.invoice.amountDollars === "number" &&
    Number.isFinite(input.invoice.amountDollars) &&
    input.invoice.amountDollars > 0
      ? roundMoney(input.invoice.amountDollars)
      : 0;

  try {
    let targetOrderId = input.orderId ?? null;
    if (!targetOrderId && input.inquiryId) {
      const bridged = await autoBridgeInquiryToOrder({
        adminProfileId: admin.id,
        explicitTotalAmount: invoiceTotal > 0 ? invoiceTotal : null,
        inquiryId: input.inquiryId,
        supabase,
        targetStatus: "quoted",
      });
      targetOrderId = bridged.orderId;
    }

    const { data: order, error: loadErr } = await supabase
      .from("orders")
      .select(
        "id, inquiry_id, metadata, status, quoted_at, total_amount, deposit_due_amount, delivery_fee, discount_amount, tax_amount",
      )
      .eq("id", targetOrderId as string)
      .maybeSingle();
    assertSupabaseOk(loadErr, "Could not load selected Studio order");
    if (!order) {
      return { message: "That order couldn't be found. Refresh and try again.", ok: false };
    }

    const existingMeta =
      order.metadata && typeof order.metadata === "object" && !Array.isArray(order.metadata)
        ? ({ ...order.metadata } as Record<string, Json>)
        : {};

    // An unpriced order takes its price from the Square invoice, so the Quoted card,
    // the Price tab and the payment sync all work from the real total.
    let pricePatch: TablesUpdate<"orders"> = {};
    if (!(order.total_amount > 0) && invoiceTotal > 0) {
      const totals = resolveOrderTotalsFromGrandTotal({
        deliveryFee: order.delivery_fee,
        discountAmount: order.discount_amount,
        grandTotal: invoiceTotal,
        taxAmount: order.tax_amount,
      });
      pricePatch = {
        balance_due_amount: totals.totalAmount,
        deposit_due_amount:
          order.deposit_due_amount > 0
            ? Math.min(order.deposit_due_amount, totals.totalAmount)
            : roundMoney(totals.totalAmount * 0.5),
        subtotal_amount: totals.subtotalAmount,
        total_amount: totals.totalAmount,
        ...(order.status === "draft"
          ? { quoted_at: order.quoted_at ?? new Date().toISOString(), status: "quoted" as const }
          : {}),
      };
    }

    const { error: updateErr } = await supabase
      .from("orders")
      .update({
        ...pricePatch,
        metadata: {
          ...existingMeta,
          squareInvoiceId: input.invoice.invoiceId,
          squareInvoiceNumber: input.invoice.invoiceNumber,
          squareInvoiceStatus: input.invoice.status,
          ...(input.invoice.publicUrl ? { squareInvoiceUrl: input.invoice.publicUrl } : {}),
          ...(input.invoice.squareOrderId
            ? { squareOrderId: input.invoice.squareOrderId }
            : {}),
        },
      })
      .eq("id", order.id);
    assertSupabaseOk(updateErr, "Could not link Square invoice to order");

    await removeUnmatchedSquareInvoiceFromCache(supabase, input.invoice.invoiceId);
    if (isSquareConfigured()) {
      await syncRecentSquareInvoices().catch(() => {
        // Non-fatal follow-up sync
      });
    }

    revalidateStudioPaths(order.id, order.inquiry_id);
    return {
      message: `Linked Square #${input.invoice.invoiceNumber} and synced payments.`,
      ok: true,
      orderId: order.id,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Could not link Square invoice to order.",
      ok: false,
    };
  }
}

/**
 * Board one-tap "Paid $X at pickup": records the remaining balance (amount worked out
 * server-side from the payments on file) and moves the order to Picked Up. If the move
 * fails, the payment is taken back out so nothing is left half done.
 */
export async function payBalanceAndPickUpAction(input: {
  method: PickupPayMethod;
  orderId: string;
}): Promise<StudioActionResponse & { paymentId?: string }> {
  await requireAdmin();

  if (!input.orderId || !isPickupPayMethod(input.method)) {
    return { message: "Pick Cash, Venmo or Card first.", ok: false };
  }

  const paid = await markOrderPaidQuickAction({
    method: input.method,
    orderId: input.orderId,
    paidDate: getBusinessDateKey(),
  });
  if (!paid.ok) {
    return { message: "That payment didn't save. Nothing changed. Try again.", ok: false };
  }
  const paymentId = paid.undo?.type === "payment" ? paid.undo.paymentId : undefined;

  const moved = await advanceStudioTicketStageAction({
    inquiryId: null,
    kind: "order",
    orderId: input.orderId,
    targetStage: "picked-up",
  });
  if (!moved.ok) {
    if (paymentId) await undoMarkOrderPaidQuickAction({ orderId: input.orderId, paymentId });
    return { message: `${moved.message} The payment was not kept.`, ok: false };
  }

  return { message: "Paid and picked up.", ok: true, paymentId };
}
