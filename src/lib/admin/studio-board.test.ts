import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { applyManualReviewedToggle, parseManualReviewedClients } from "./manual-reviews.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildCopyForSquareSummary, buildCustomerItemSummary, buildFallbackIntakeReview, buildStudioBoardTickets, buildTodayGroups, formatFriendlyEventDate, getPickupPayOffer, getStageMoveUndoTarget, isPickupPayMethod, STUDIO_BOARD_STAGES, ticketNeedsPrice, buildWeekendBakeSheetTally, getLockBakingBlockers, mapProductPricesToPresets, PICKED_UP_BOARD_WINDOW_DAYS, resolveSkylightStatus, resolveUpcomingWeekendWindow, shouldHidePickedUpOrderFromBoard, STUDIO_RECIPE_PRESETS, ticketNeedsReply, type StudioBoardInquirySource, type StudioBoardOrderSource } from "./studio-board.ts";

function makeInquiry(overrides: Partial<StudioBoardInquirySource> = {}): StudioBoardInquirySource {
  return {
    additional_notes: "Gluten-free question for one guest",
    archived_at: null,
    budget_max: 300,
    budget_min: 150,
    color_palette: "Ivory & champagne gold",
    customer_email: "hannah@example.com",
    customer_id: "cust-vip",
    customer_name: "Hannah Brooks",
    customer_phone: "801-555-0199",
    delivery_window: null,
    dietary_notes: null,
    estimated_max: 240,
    estimated_min: 180,
    event_date: "2026-12-05",
    event_time: null,
    event_type: "Birthday",
    fulfillment_method: "delivery",
    guest_count: 24,
    id: "inq-1001",
    inquiry_items: [
      {
        cookie_count: null,
        cupcake_count: null,
        design_notes: "Vintage piped border",
        flavor_notes: null,
        id: "ii-1",
        kit_count: null,
        macaron_count: null,
        product_label: "Custom Cake",
        product_type: "custom-cake",
        quantity: 1,
        servings: 24,
        size_label: "8-inch",
        sort_order: 1,
        tiers: 1,
        wedding_servings: null,
      },
    ],
    inquiry_notes: [],
    inquiry_quotes: [],
    internal_summary: "8-inch birthday cake",
    metadata: { referenceCode: "SF-HANNAH01" },
    preferred_contact: "text",
    status: "new",
    submitted_at: "2026-11-27T18:00:00.000Z",
    venue_address: null,
    venue_name: null,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<StudioBoardOrderSource> = {}): StudioBoardOrderSource {
  return {
    balance_due_amount: 160,
    customer_id: "cust-vip",
    customers: {
      email: "hannah@example.com",
      full_name: "Hannah Brooks",
      id: "cust-vip",
      notes: "Loves almond raspberry",
      phone: "801-555-0199",
      preferred_contact: "text",
    },
    delivery_address: null,
    deposit_due_amount: 160,
    event_date: "2026-12-05",
    event_type: "Birthday",
    fulfillment_method: "pickup",
    fulfillment_window: "10:30 AM",
    id: "ord-2001",
    inquiries: null,
    inquiry_id: null,
    internal_summary: "8-inch cake + 2 doz cupcakes",
    metadata: {
      squareInvoiceNumber: "000142",
      squareInvoiceStatus: "PARTIALLY_PAID",
      squareInvoiceUrl: "https://squareup.com/pay-invoice/sq-inv-55",
    },
    order_items: [
      {
        cookie_count: null,
        cupcake_count: null,
        design_notes: "Gold leaf accents",
        flavor_notes: "Almond raspberry",
        id: "oi-1",
        kit_count: null,
        kitchen_notes: "Chill overnight",
        line_total: 224,
        macaron_count: null,
        product_label: "Custom Cake",
        product_type: "custom-cake",
        quantity: 1,
        servings: 24,
        size_label: "8-inch",
        sort_order: 1,
        tiers: 1,
        wedding_servings: null,
      },
      {
        cookie_count: null,
        cupcake_count: 24,
        design_notes: null,
        flavor_notes: "Vanilla bean, Lemon curd",
        id: "oi-2",
        kit_count: null,
        kitchen_notes: null,
        line_total: 96,
        macaron_count: null,
        product_label: "Cupcakes",
        product_type: "cupcakes",
        quantity: 2,
        servings: null,
        size_label: null,
        sort_order: 2,
        tiers: null,
        wedding_servings: null,
      },
    ],
    order_notes: [],
    payment_status: "deposit-paid",
    payments: [{ amount: 160, payment_type: "deposit", status: "paid" }],
    production_notes: "Box together with gold ribbon",
    status: "confirmed",
    total_amount: 320,
    venue_address: null,
    venue_name: null,
    ...overrides,
  };
}

describe("Studio Board unified stages, VIP enrichment, Square %, and Skylight status", () => {
  it("maps active inquiries and orders into the 4 Studio stages and deduplicates converted inquiries", () => {
    const convertedInquiry = makeInquiry({ id: "inq-converted", status: "approved" });
    const freshInquiry = makeInquiry({ id: "inq-new", status: "new" });
    const quotedInquiry = makeInquiry({ id: "inq-quoted", status: "quoted" });
    const quotedOrder = makeOrder({
      id: "ord-quoted",
      inquiry_id: "inq-converted",
      payments: [],
      status: "quoted",
    });
    const bakingOrder = makeOrder({
      id: "ord-baking",
      status: "confirmed",
    });
    const pickedUpOrder = makeOrder({
      event_date: "2026-11-22",
      id: "ord-done",
      payments: [{ amount: 320, payment_type: "full", status: "paid" }],
      status: "completed",
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [
        {
          entry_type: "pickup",
          id: "cal-1",
          inquiry_id: null,
          notes: "[gcal:evt-123]",
          order_id: "ord-baking",
          starts_at: "2026-12-05T17:30:00.000Z",
          title: "Pickup: Hannah Brooks",
        },
        {
          entry_type: "pickup",
          id: "cal-2",
          inquiry_id: null,
          notes: "[gcal-fuzzy:evt-999]",
          order_id: "ord-quoted",
          starts_at: "2026-12-05T17:30:00.000Z",
          title: "Hannah cake",
        },
      ],
      customerHistories: [
        {
          email: "hannah@example.com",
          full_name: "Hannah Brooks",
          id: "cust-vip",
          notes: "VIP family client",
          orders: [
            {
              id: "past-1",
              order_items: [{ flavor_notes: "Almond raspberry", product_label: "Custom Cake" }],
              status: "completed",
              total_amount: 240,
            },
            {
              id: "past-2",
              order_items: [{ flavor_notes: "Dark chocolate", product_label: "Cupcakes" }],
              status: "completed",
              total_amount: 180,
            },
          ],
          phone: "801-555-0199",
        },
      ],
      inquiries: [convertedInquiry, freshInquiry, quotedInquiry],
      orders: [quotedOrder, bakingOrder, pickedUpOrder],
      todayKey: "2026-11-28",
    });

    // Converted inquiry is excluded because ord-quoted links to it
    assert.equal(tickets.some((t) => t.inquiryId === "inq-converted" && t.kind === "inquiry"), false);

    const byId = new Map(tickets.map((t) => [t.id, t]));
    const inqNewTicket = byId.get("inq:inq-new")!;
    assert.equal(inqNewTicket.stage, "inquiries");
    assert.equal(inqNewTicket.vip.isReturningVip, true);
    assert.equal(inqNewTicket.vip.badgeLabel, "2 past orders · $420");
    assert.deepEqual(inqNewTicket.vip.pastFlavorNotes, ["Almond raspberry", "Dark chocolate"]);
    assert.equal(inqNewTicket.intakeReview.status, "needs_follow_up");
    assert.equal(inqNewTicket.intakeReview.missingFlags.includes("Flavor selection needed"), true);
    assert.equal(
      inqNewTicket.intakeReview.missingFlags.includes("Delivery venue or address needed"),
      true,
    );
    assert.match(inqNewTicket.intakeReview.smsHref ?? "", /^sms:\+18015550199\?&body=/);

    const ordBakingTicket = byId.get("ord:ord-baking")!;
    assert.equal(ordBakingTicket.stage, "baking");
    assert.equal(ordBakingTicket.squareProgressPercent, 50);
    assert.equal(ordBakingTicket.squareInvoiceNumber, "000142");
    assert.equal(ordBakingTicket.skylightStatus, "synced");
    assert.equal(ordBakingTicket.dateBadgeMonth, "DEC");
    assert.equal(ordBakingTicket.dateBadgeDay, "05");

    const ordQuotedTicket = byId.get("ord:ord-quoted")!;
    assert.equal(ordQuotedTicket.stage, "quoted");
    assert.equal(ordQuotedTicket.skylightStatus, "fuzzy_match");

    const ordDoneTicket = byId.get("ord:ord-done")!;
    assert.equal(ordDoneTicket.stage, "picked-up");
    assert.equal(ordDoneTicket.squareProgressPercent, 100);
    assert.equal(ordDoneTicket.relativeDateLabel, "Completed");
    assert.equal(ordDoneTicket.hasLeftReview, false);
    assert.match(ordDoneTicket.reviewSmsHref ?? "", /^sms:\+18015550199\?&body=/);
  });
});

describe("buildWeekendBakeSheetTally", () => {
  it("resolves upcoming Fri-Sun window and aggregates Baking mixer counts", () => {
    // Tuesday Dec 1, 2026 -> upcoming weekend is Fri Dec 4 – Sun Dec 6, 2026
    const windowFromTue = resolveUpcomingWeekendWindow("2026-12-01");
    assert.equal(windowFromTue.fridayDate, "2026-12-04");
    assert.equal(windowFromTue.sundayDate, "2026-12-06");

    // Saturday Dec 5, 2026 -> keeps active weekend Fri Dec 4 – Sun Dec 6, 2026
    const windowFromSat = resolveUpcomingWeekendWindow("2026-12-05");
    assert.equal(windowFromSat.fridayDate, "2026-12-04");
    assert.equal(windowFromSat.sundayDate, "2026-12-06");

    const satOrder = makeOrder({
      event_date: "2026-12-05",
      id: "ord-sat",
      status: "confirmed",
    });
    const sunCookiesOrder = makeOrder({
      event_date: "2026-12-06",
      fulfillment_method: "delivery",
      id: "ord-sun",
      order_items: [
        {
          cookie_count: 36,
          cupcake_count: null,
          design_notes: "Winter snowflakes",
          flavor_notes: "Vanilla bean",
          id: "oi-cookies",
          kit_count: null,
          kitchen_notes: null,
          line_total: 180,
          macaron_count: null,
          product_label: "Sugar Cookies",
          product_type: "sugar-cookies",
          quantity: 3,
          servings: null,
          size_label: null,
          sort_order: 1,
          tiers: null,
          wedding_servings: null,
        },
      ],
      status: "in-production",
    });
    const nextMonthOrder = makeOrder({
      event_date: "2026-12-19",
      id: "ord-later",
      status: "confirmed",
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [satOrder, sunCookiesOrder, nextMonthOrder],
      todayKey: "2026-12-01",
    });

    const tally = buildWeekendBakeSheetTally(tickets, "2026-12-01");
    assert.equal(tally.totalOrders, 2);
    assert.equal(tally.pickupCount, 1);
    assert.equal(tally.deliveryCount, 1);
    assert.equal(tally.cakesCount, 1);
    assert.equal(tally.cakeServingsTotal, 24);
    assert.equal(tally.cupcakesCount, 24);
    assert.equal(tally.cupcakesDozen, 2);
    assert.equal(tally.cookiesCount, 36);
    assert.equal(tally.cookiesDozen, 3);
    assert.equal(tally.flavorBatches[0]?.flavor, "Vanilla bean");
    assert.equal(tally.flavorBatches[0]?.count, 2);
  });

  it("formats a clean Copy for Square summary when Square API is not configured", () => {
    const summary = buildCopyForSquareSummary({
      clientEmail: "hannah@example.com",
      clientName: "Hannah Brooks",
      clientPhone: "801-555-0199",
      depositDueAmount: 160,
      eventDate: "2026-12-05",
      eventType: "Birthday",
      fulfillmentMethod: "pickup",
      itemSummary: "8-inch Custom Cake (24 servings)",
      timeWindow: "10:30 AM",
      totalAmount: 320,
    });

    assert.match(summary, /Total: \$320/);
    assert.match(summary, /50% Deposit Due Now: \$160/);
    assert.match(summary, /Remaining Balance \(due 2026-12-04\): \$160/);
  });
});

describe("Picked Up cleanup and manual review linking", () => {
  it("hides Picked Up orders that were manually dismissed or are older than 30 days", () => {
    assert.equal(PICKED_UP_BOARD_WINDOW_DAYS, 30);

    // Recent pickup within 30 days stays visible
    assert.equal(
      shouldHidePickedUpOrderFromBoard({
        eventDate: "2026-11-10",
        metadata: {},
        todayKey: "2026-11-28",
      }),
      false,
    );

    // Explicitly dismissed pickup is hidden immediately
    assert.equal(
      shouldHidePickedUpOrderFromBoard({
        eventDate: "2026-11-27",
        metadata: { boardDismissedAt: "2026-11-28T16:00:00.000Z" },
        todayKey: "2026-11-28",
      }),
      true,
    );

    // Pickup older than 30 days auto-rolls off the Board
    assert.equal(
      shouldHidePickedUpOrderFromBoard({
        eventDate: "2026-10-15",
        metadata: {},
        todayKey: "2026-11-28",
      }),
      true,
    );

    const recentDone = makeOrder({
      event_date: "2026-11-20",
      id: "ord-recent-done",
      status: "completed",
    });
    const dismissedDone = makeOrder({
      event_date: "2026-11-25",
      id: "ord-dismissed-done",
      metadata: { boardDismissedAt: "2026-11-28T16:00:00.000Z" },
      status: "completed",
    });
    const agedDone = makeOrder({
      event_date: "2026-10-10",
      id: "ord-aged-done",
      status: "completed",
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [recentDone, dismissedDone, agedDone],
      reviewedOrderIds: new Set(["ord-recent-done"]),
      todayKey: "2026-11-28",
    });

    assert.equal(tickets.length, 1);
    assert.equal(tickets[0]?.orderId, "ord-recent-done");
    assert.equal(tickets[0]?.hasLeftReview, true);
  });

  it("parses and toggles manual Google review marks cleanly without duplicates", () => {
    const empty = parseManualReviewedClients(null);
    assert.deepEqual(empty.customerIds, []);
    assert.deepEqual(empty.orderIds, []);

    const added = applyManualReviewedToggle(empty, {
      customerId: "cust-1",
      nowIso: "2026-11-28T17:00:00.000Z",
      orderId: "ord-1",
      reviewed: true,
    });
    assert.deepEqual(added.customerIds, ["cust-1"]);
    assert.deepEqual(added.orderIds, ["ord-1"]);

    const deduped = applyManualReviewedToggle(added, {
      customerId: "cust-1",
      nowIso: "2026-11-28T17:01:00.000Z",
      orderId: "ord-1",
      reviewed: true,
    });
    assert.deepEqual(deduped.customerIds, ["cust-1"]);
    assert.deepEqual(deduped.orderIds, ["ord-1"]);

    const removed = applyManualReviewedToggle(deduped, {
      customerId: "cust-1",
      nowIso: "2026-11-28T17:02:00.000Z",
      orderId: "ord-1",
      reviewed: false,
    });
    assert.deepEqual(removed.customerIds, []);
    assert.deepEqual(removed.orderIds, []);
  });

  it("only marks Skylight synced when a Google Calendar event ID marker exists", () => {
    const localOnly = resolveSkylightStatus({
      calendarEntries: [
        {
          entry_type: "pickup",
          id: "cal-local",
          inquiry_id: null,
          notes: "Window: 10:30 AM",
          order_id: "ord-local",
          starts_at: "2026-12-12T17:30:00.000Z",
          title: "Pickup: Hannah Brooks",
        },
      ],
      inquiryId: null,
      orderId: "ord-local",
    });
    assert.equal(localOnly.status, "not_synced");
    assert.equal(localOnly.label, "Not on Skylight");

    const synced = resolveSkylightStatus({
      calendarEntries: [
        {
          entry_type: "pickup",
          id: "cal-synced",
          inquiry_id: null,
          notes: "Window: 10:30 AM\n[gcal:evt_abc123]",
          order_id: "ord-synced",
          starts_at: "2026-12-12T17:30:00.000Z",
          title: "Pickup: Hannah Brooks",
        },
      ],
      inquiryId: null,
      orderId: "ord-synced",
    });
    assert.equal(synced.status, "synced");
    assert.equal(synced.label, "On Skylight");
  });

  it("blocks Lock Baking until finalized price, time window, and delivery address are present", () => {
    assert.deepEqual(
      getLockBakingBlockers({
        finalizedPrice: 0,
        fulfillmentMethod: "pickup",
        timeWindow: null,
        venueAddress: null,
      }),
      ["Quote needed", "Add pickup time"],
    );

    assert.deepEqual(
      getLockBakingBlockers({
        finalizedPrice: 280,
        fulfillmentMethod: "delivery",
        timeWindow: "",
        venueAddress: "",
      }),
      ["Add delivery time", "Add delivery address"],
    );

    assert.deepEqual(
      getLockBakingBlockers({
        finalizedPrice: 280,
        fulfillmentMethod: "delivery",
        timeWindow: "2:00 PM",
        venueAddress: "123 Center St, Centerville, UT",
      }),
      [],
    );
  });

  it("keeps an inquiry visible on the Board when it only has a tasting order and applies tasting credits to main orders", () => {
    const weddingInquiry = makeInquiry({
      id: "inq-wedding-1",
      status: "reviewing",
    });
    const tastingOrder = makeOrder({
      credit_amount: 20,
      credit_toward_order_id: "ord-main-wedding",
      id: "ord-tasting-1",
      inquiry_id: "inq-wedding-1",
      order_kind: "tasting",
      status: "completed",
      total_amount: 20,
      payments: [{ amount: 20, payment_type: "full", status: "paid" }],
    });

    // While only a tasting order exists, weddingInquiry stays on the Board
    const ticketsBeforeMain = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [weddingInquiry],
      orders: [tastingOrder],
      todayKey: "2026-11-28",
    });
    assert.equal(ticketsBeforeMain.some((t) => t.id === "inq:inq-wedding-1"), true);
    assert.equal(ticketsBeforeMain.some((t) => t.id === "ord:ord-tasting-1" && t.orderKind === "tasting"), true);

    // Once a main order exists, weddingInquiry is hidden and the $20 tasting credit reduces balance due
    const mainWeddingOrder = makeOrder({
      balance_due_amount: 540,
      deposit_due_amount: 270,
      id: "ord-main-wedding",
      inquiry_id: "inq-wedding-1",
      order_kind: "main",
      payments: [{ amount: 270, payment_type: "deposit", status: "paid" }],
      status: "confirmed",
      total_amount: 540,
    });

    const ticketsWithMain = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [weddingInquiry],
      orders: [tastingOrder, mainWeddingOrder],
      todayKey: "2026-11-28",
    });

    assert.equal(ticketsWithMain.some((t) => t.id === "inq:inq-wedding-1"), false);
    const mainTicket = ticketsWithMain.find((t) => t.id === "ord:ord-main-wedding")!;
    assert.equal(mainTicket.appliedCreditsTotal, 20);
    assert.equal(mainTicket.balanceDueAmount, 250);
  });

  it("labels baking completion action as Delivered for delivery orders and Picked Up for pickup orders", () => {
    const pickupOrder = makeOrder({
      fulfillment_method: "pickup",
      id: "ord-pickup-baking",
      status: "confirmed",
    });
    const deliveryOrder = makeOrder({
      fulfillment_method: "delivery",
      id: "ord-delivery-baking",
      status: "confirmed",
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [pickupOrder, deliveryOrder],
      todayKey: "2026-11-28",
    });

    const pickupTicket = tickets.find((t) => t.orderId === "ord-pickup-baking")!;
    const deliveryTicket = tickets.find((t) => t.orderId === "ord-delivery-baking")!;
    assert.equal(pickupTicket.nextStageActionLabel, "Picked Up");
    assert.equal(deliveryTicket.nextStageActionLabel, "Delivered");
  });

  it("flags overdue unreturned rentals and keeps them visible on the Board even after 30 days", () => {
    const overdueRentalOrder = makeOrder({
      event_date: "2026-10-10",
      id: "ord-rental-overdue",
      rental_deposit_amount: 75,
      rental_item: "Gold Pedestal Cake Stand",
      rental_return_by: "2026-10-15",
      rental_returned: false,
      status: "completed",
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [overdueRentalOrder],
      todayKey: "2026-11-28",
    });

    assert.equal(tickets.length, 1);
    assert.equal(tickets[0]?.isRentalOverdue, true);
    assert.equal(tickets[0]?.rentalItem, "Gold Pedestal Cake Stand");
  });

  it("recomputes intake-review missing flags live instead of trusting a stale stored snapshot", () => {
    const editedInquiry = makeInquiry({
      delivery_window: "10:30 AM",
      fulfillment_method: "pickup",
      id: "inq-live-recompute",
      inquiry_items: [
        {
          cookie_count: null,
          cupcake_count: null,
          design_notes: "Ivory buttercream",
          flavor_notes: "Lemon elderflower",
          id: "ii-live-1",
          kit_count: null,
          macaron_count: null,
          product_label: "Custom Cake",
          product_type: "custom-cake",
          quantity: 1,
          servings: 24,
          size_label: "8-inch",
          sort_order: 1,
          tiers: null,
          wedding_servings: null,
        },
      ],
      metadata: {
        intakeReview: {
          attentionNotes: [],
          missingFlags: ["Flavor selection needed", "Pickup time window needed"],
          reviewedBy: "instant-rules",
          status: "needs_follow_up",
        },
      },
      status: "reviewing",
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [editedInquiry],
      orders: [],
      todayKey: "2026-11-28",
    });

    assert.equal(tickets[0]?.intakeReview.missingFlags.length, 0);
    assert.equal(tickets[0]?.intakeReview.status, "ready");
  });

  it("hides completed orders 30 days after completed_at rather than 30 days after event_date", () => {
    // Event date was 45 days ago, but marked completed 5 days ago -> stays visible
    assert.equal(
      shouldHidePickedUpOrderFromBoard({
        completedAt: "2026-11-23T18:00:00.000Z",
        eventDate: "2026-10-14",
        metadata: {},
        todayKey: "2026-11-28",
      }),
      false,
    );

    // Completed 35 days ago -> hidden even if event_date was later
    assert.equal(
      shouldHidePickedUpOrderFromBoard({
        completedAt: "2026-10-20T18:00:00.000Z",
        eventDate: "2026-11-15",
        metadata: {},
        todayKey: "2026-11-28",
      }),
      true,
    );
  });

  it("maps product_prices rows into quote presets and falls back when empty", () => {
    const fallback = mapProductPricesToPresets([]);
    assert.equal(fallback.length, STUDIO_RECIPE_PRESETS.length);

    const mapped = mapProductPricesToPresets([
      {
        id: "pp-2",
        is_active: true,
        label: "2 Dozen Cupcakes",
        maximum_amount: 110,
        minimum_amount: 92,
        notes: "Custom buttercream swirl",
        products: {
          display_order: 2,
          is_active: true,
          name: "Cupcakes",
          product_type: "cupcakes",
        },
        unit_label: "2 dozen",
      },
      {
        id: "pp-1",
        is_active: true,
        label: "6-Inch Signature Cake",
        maximum_amount: null,
        minimum_amount: 135,
        notes: "3-layer buttercream",
        products: {
          display_order: 1,
          is_active: true,
          name: "Custom Cake",
          product_type: "custom-cake",
        },
        unit_label: null,
      },
      {
        id: "pp-inactive",
        is_active: false,
        label: "Old Price",
        maximum_amount: null,
        minimum_amount: 50,
        notes: null,
        products: {
          display_order: 0,
          is_active: true,
          name: "Old",
          product_type: "custom-cake",
        },
        unit_label: null,
      },
    ]);

    assert.equal(mapped.length, 2);
    assert.equal(mapped[0]?.id, "pp-1");
    assert.equal(mapped[0]?.basePrice, 135);
    assert.equal(mapped[1]?.id, "pp-2");
    assert.equal(mapped[1]?.basePrice, 92);
  });

  it("excludes missing time windows from Needs Reply on baking and picked-up orders", () => {
    const missingWindowOnly = {
      attentionNotes: [],
      missingFlags: ["Pickup time window needed"],
      reviewedBy: "instant-rules" as const,
      status: "needs_follow_up" as const,
    };

    assert.equal(ticketNeedsReply({ intakeReview: missingWindowOnly, stage: "inquiries" }), true);
    assert.equal(ticketNeedsReply({ intakeReview: missingWindowOnly, stage: "quoted" }), true);
    assert.equal(ticketNeedsReply({ intakeReview: missingWindowOnly, stage: "baking" }), false);
    assert.equal(ticketNeedsReply({ intakeReview: missingWindowOnly, stage: "picked-up" }), false);

    // Other missing flags (e.g., flavor) still show up if genuinely missing
    assert.equal(
      ticketNeedsReply({
        intakeReview: {
          ...missingWindowOnly,
          missingFlags: ["Pickup time window needed", "Flavor selection needed"],
        },
        stage: "baking",
      }),
      true,
    );
  });

  it("surfaces Needs Square review flag on orders with active refund rows or squareSyncNeedsReview metadata", () => {
    const refundedOrder = makeOrder({
      id: "ord-tara-review",
      payments: [
        { amount: 265, payment_type: "deposit", status: "paid" },
        { amount: 265, payment_type: "balance", status: "paid" },
        { amount: -90, payment_type: "refund", status: "paid" },
      ],
      status: "confirmed",
      total_amount: 440,
    });
    const cleanOrder = makeOrder({
      id: "ord-clean-square",
      payments: [{ amount: 150, payment_type: "full", status: "paid" }],
      status: "confirmed",
      total_amount: 150,
    });

    const tickets = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [refundedOrder, cleanOrder],
      todayKey: "2026-11-28",
    });

    const taraTicket = tickets.find((t) => t.orderId === "ord-tara-review");
    const cleanTicket = tickets.find((t) => t.orderId === "ord-clean-square");
    assert.equal(taraTicket?.squareSyncNeedsReview, true);
    assert.ok(taraTicket?.squareSyncReviewReason);
    assert.equal(cleanTicket?.squareSyncNeedsReview, false);
  });
});

describe("Studio ticket sheet: customer request details", () => {
  const v4Notes = [
    "Preferred time: Morning (9 a.m. to 12 p.m.)",
    "Allergy or ingredient notes: One guest has a tree nut allergy",
    "",
    "Instead of kits, could I just get the icing for 12 kits?",
  ].join("\n");
  const wizardSummary =
    "SF-36376648 submitted from the Start Order wizard. Holiday gathering on 2026-12-23 via pickup. Budget: $150 to $300 (Some flexibility). Signals: clarity medium, priority standard, urgency standard.";

  it("reads everything the notification email carried onto the ticket", () => {
    const inquiry = makeInquiry({
      additional_notes: v4Notes,
      fulfillment_method: "pickup",
      how_did_you_hear: "Instagram",
      id: "inq-erika",
      inquiry_items: [
        {
          color_palette: "Red and green",
          cookie_count: null,
          cupcake_count: null,
          design_notes: "Snowflakes",
          flavor_notes: "Buttercream frosting",
          id: "ii-kit",
          kit_count: 12,
          macaron_count: null,
          product_label: "DIY Kits",
          product_type: "diy-kit",
          quantity: 12,
          servings: null,
          shape: null,
          size_label: null,
          sort_order: 1,
          tiers: null,
          topper_text: null,
          wedding_servings: null,
        },
      ],
      instagram_handle: "@erika.bakes",
      internal_summary: wizardSummary,
      metadata: {
        budgetFlexibilityLabel: "Some flexibility",
        budgetRangeLabel: "$150 to $300",
        deliveryZip: null,
        referenceCode: "SF-36376648",
      },
    });

    const [ticket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [inquiry],
      inquiryReferenceLinks: new Map([["inq-erika", ["https://pinterest.com/pin/1"]]]),
      orders: [],
      todayKey: "2026-12-04",
    });

    assert.ok(ticket);
    assert.equal(ticket.request.budgetLabel, "$150 to $300 · Some flexibility");
    assert.equal(ticket.request.requestedTimeWindow, "Morning (9 a.m. to 12 p.m.)");
    assert.equal(ticket.request.allergyNotes, "One guest has a tree nut allergy");
    assert.equal(
      ticket.request.customerNotes,
      "Instead of kits, could I just get the icing for 12 kits?",
    );
    assert.equal(ticket.request.instagramHandle, "@erika.bakes");
    assert.equal(ticket.request.howDidYouHear, "Instagram");
    assert.equal(ticket.request.guestCount, 24);
    assert.equal(ticket.request.colorPalette, "Ivory & champagne gold");
    assert.equal(ticket.request.submittedAt, "2026-11-27T18:00:00.000Z");
    assert.deepEqual(ticket.request.inspirationLinks, ["https://pinterest.com/pin/1"]);
    assert.equal(ticket.items[0]?.colorPalette, "Red and green");
    assert.equal(ticket.itemConciseSummary, "DIY Kits (12 kits)");

    // The customer already picked a time: don't ask them again.
    assert.equal(ticket.intakeReview.missingFlags.includes("Pickup time window needed"), false);
    // Locking Baking still waits for Melissa to confirm the time.
    assert.equal(ticket.lockBakingBlockers.includes("Add pickup time"), true);
    // The wizard's Studio-only summary is not a kitchen note.
    assert.equal(ticket.kitchenNotes, "");
  });

  it("does not ask for a delivery address the customer already typed", () => {
    const [ticket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [
        makeInquiry({
          additional_notes: "Delivery address or venue: Eldredge Manor, Centerville",
          fulfillment_method: "delivery",
        }),
      ],
      orders: [],
      todayKey: "2026-11-28",
    });
    assert.equal(ticket?.request.requestedVenue, "Eldredge Manor, Centerville");
    assert.equal(
      ticket?.intakeReview.missingFlags.includes("Delivery venue or address needed"),
      false,
    );
  });

  it("keeps customer notes out of item design notes", () => {
    const [ticket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [
        makeInquiry({
          inquiry_items: [
            {
              cookie_count: null,
              cupcake_count: null,
              design_notes: null,
              flavor_notes: "Vanilla",
              id: "ii-plain",
              kit_count: null,
              macaron_count: null,
              product_label: "Custom Cake",
              product_type: "custom-cake",
              quantity: 1,
              servings: 24,
              size_label: "8-inch",
              sort_order: 1,
              tiers: 1,
              wedding_servings: null,
            },
          ],
        }),
      ],
      orders: [],
      todayKey: "2026-11-28",
    });
    assert.equal(ticket?.designNotes, "");
    assert.equal(ticket?.request.customerNotes, "Gluten-free question for one guest");
  });

  it("reads request details for orders from the linked inquiry", () => {
    const order = makeOrder({
      id: "ord-linked",
      inquiries: {
        additional_notes: "Allergy or ingredient notes: No sesame\nPlease add a gold topper",
        budget_max: 400,
        budget_min: 300,
        dietary_notes: null,
        guest_count: 40,
        id: "inq-linked",
        metadata: { budgetRangeLabel: "$300 to $400", referenceCode: "SF-LINKED01" },
        submitted_at: "2026-11-01T17:00:00.000Z",
      },
      inquiry_id: "inq-linked",
      status: "confirmed",
    });
    const [ticket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [order],
      todayKey: "2026-11-28",
    });
    assert.equal(ticket?.request.allergyNotes, "No sesame");
    assert.equal(ticket?.request.customerNotes, "Please add a gold topper");
    assert.equal(ticket?.request.guestCount, 40);
    assert.equal(ticket?.request.budgetLabel, "$300 to $400");

    // internal_summary is the Square summary, not a kitchen note.
    const [unnotedTicket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [],
      orders: [
        makeOrder({
          id: "ord-no-notes",
          order_items: [],
          order_notes: [],
          production_notes: null,
          status: "confirmed",
        }),
      ],
      todayKey: "2026-11-28",
    });
    assert.equal(unnotedTicket?.kitchenNotes, "");
  });

  it("falls back to a numeric budget label and hides the wizard summary as an item fallback", () => {
    const [ticket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [
        makeInquiry({ inquiry_items: [], internal_summary: wizardSummary, metadata: null }),
      ],
      orders: [],
      todayKey: "2026-11-28",
    });
    assert.equal(ticket?.request.budgetLabel, "$150 to $300");
    assert.equal(ticket?.itemConciseSummary, "Custom bakery request");
  });

  it("builds the customer-safe item summary used on Square invoices", () => {
    assert.equal(
      buildCustomerItemSummary([
        {
          cookie_count: null,
          cupcake_count: null,
          kit_count: null,
          macaron_count: null,
          product_label: "Custom Cake",
          product_type: "custom-cake",
          quantity: 1,
          servings: 24,
          size_label: "8-inch",
          wedding_servings: null,
        },
        {
          cookie_count: null,
          cupcake_count: 24,
          kit_count: null,
          macaron_count: null,
          product_label: null,
          product_type: "cupcakes",
          quantity: 2,
          servings: null,
          size_label: null,
          wedding_servings: null,
        },
      ]),
      "8-inch Custom Cake (24 servings) + Cupcakes (24 cupcakes)",
    );
    assert.equal(buildCustomerItemSummary([]), "");
  });

  it("writes friendly dates in customer reply drafts", () => {
    assert.equal(formatFriendlyEventDate("2026-12-23"), "Wednesday, December 23");
    assert.equal(formatFriendlyEventDate("not-a-date"), "not-a-date");

    const [ticket] = buildStudioBoardTickets({
      calendarEntries: [],
      customerHistories: [],
      inquiries: [makeInquiry({ event_date: "2026-12-23", metadata: null })],
      orders: [],
      todayKey: "2026-11-28",
    });
    assert.match(ticket?.intakeReview.smsDraft ?? "", /for Wednesday, December 23!/);
    assert.doesNotMatch(ticket?.intakeReview.smsDraft ?? "", /2026-12-23/);
  });
});

describe("Board phone polish helpers", () => {
  it("undoes a one-tap move only when it can be cleanly reversed", () => {
    assert.equal(getStageMoveUndoTarget({ kind: "inquiry", stage: "inquiries" }, "quoted"), "inquiries");
    assert.equal(getStageMoveUndoTarget({ kind: "order", stage: "quoted" }, "baking"), "quoted");
    assert.equal(getStageMoveUndoTarget({ kind: "order", stage: "baking" }, "picked-up"), "baking");
    // Locking an inquiry onto Baking turns it into an order: no Undo.
    assert.equal(getStageMoveUndoTarget({ kind: "inquiry", stage: "quoted" }, "baking"), null);
    assert.equal(getStageMoveUndoTarget({ kind: "inquiry", stage: "inquiries" }, "baking"), null);
    assert.equal(getStageMoveUndoTarget({ kind: "order", stage: "picked-up" }, "baking"), null);
  });

  it("asks for a price before an inquiry can be marked Quoted", () => {
    assert.equal(ticketNeedsPrice({ lockBakingBlockers: ["Quote needed"], stage: "inquiries", totalAmount: 0 }), true);
    assert.equal(ticketNeedsPrice({ lockBakingBlockers: ["Quote needed"], stage: "inquiries", totalAmount: 210 }), true);
    assert.equal(ticketNeedsPrice({ lockBakingBlockers: [], stage: "inquiries", totalAmount: 210 }), false);
    assert.equal(ticketNeedsPrice({ lockBakingBlockers: ["Quote needed"], stage: "quoted", totalAmount: 0 }), false);
  });

  it("gives every stage a plain subtitle", () => {
    assert.deepEqual(
      STUDIO_BOARD_STAGES.map((stage) => [stage.label, stage.description]),
      [
        ["Inquiries", "New requests"],
        ["Quoted", "Waiting on deposit"],
        ["Baking", "Booked, deposit paid"],
        ["Picked Up", "Done, ask for review"],
      ],
    );
  });
});

describe("Today / Next up card", () => {
  const todayKey = "2026-12-04";
  const build = (inquiries: StudioBoardInquirySource[], orders: StudioBoardOrderSource[]) =>
    buildTodayGroups(buildStudioBoardTickets({ calendarEntries: [], customerHistories: [], inquiries, orders, todayKey }));

  it("groups tickets in priority order and opens each on the right tab", () => {
    const groups = build(
      [makeInquiry({ customer_name: "Ivy Inquiry", event_date: "2026-12-20", id: "inq-new" })],
      [
        makeOrder({ event_date: "2026-12-30", id: "ord-quoted", payment_status: "unpaid", payments: [], status: "quoted" }),
        // Deposit already paid: nothing to chase, so it is not listed.
        makeOrder({ event_date: "2026-12-29", id: "ord-quoted-paid", status: "quoted" }),
        makeOrder({ event_date: "2026-12-05", id: "ord-tomorrow", status: "confirmed" }),
        makeOrder({ event_date: "2026-12-04", id: "ord-today", status: "confirmed" }),
        makeOrder({ completed_at: "2026-12-04T18:00:00.000Z", event_date: "2026-12-04", id: "ord-done", status: "completed" }),
      ],
    );

    assert.deepEqual(groups.map((group) => group.key), ["today", "tomorrow", "deposit", "needs-info"]);
    assert.deepEqual(groups.map((group) => group.label), ["Today", "Tomorrow", "Waiting on deposit", "Needs a price or details"]);
    assert.deepEqual(groups[0].rows.map((row) => [row.ticketId, row.tab]), [["ord:ord-today", "overview"]]);
    assert.match(groups[0].rows[0].summary, /^(Pickup|Delivery)/);
    assert.deepEqual(groups[1].rows.map((row) => row.ticketId), ["ord:ord-tomorrow"]);
    assert.deepEqual(groups[2].rows.map((row) => row.ticketId), ["ord:ord-quoted"]);
    assert.deepEqual(groups[3].rows.map((row) => [row.name, row.actionLabel, row.tab]), [["Ivy Inquiry", "Set price", "square"]]);
  });

  it("lists a ticket once, leaves out empty groups and Picked Up orders", () => {
    // Due today AND still waiting on its deposit: only under Today.
    const groups = build([], [
      makeOrder({ event_date: "2026-12-04", id: "ord-today-quoted", status: "quoted" }),
      makeOrder({ completed_at: "2026-12-03T18:00:00.000Z", event_date: "2026-12-03", id: "ord-done", status: "completed" }),
    ]);

    assert.deepEqual(groups.map((group) => group.key), ["today"]);
    assert.equal(groups[0].rows.length, 1);
  });

  it("lists past-date Baking orders first as Overdue, with the balance still due", () => {
    const groups = build([], [
      makeOrder({ event_date: "2026-12-02", id: "ord-late", status: "confirmed" }),
      makeOrder({ event_date: "2026-12-04", id: "ord-today", status: "confirmed" }),
    ]);

    assert.deepEqual(groups.map((group) => group.key), ["overdue", "today"]);
    assert.equal(groups[0].label, "Overdue");
    assert.deepEqual(groups[0].rows.map((row) => row.ticketId), ["ord:ord-late"]);
    assert.match(groups[0].rows[0].summary, /^2d past date · .* · \$\d[\d,.]* due$/);
    assert.match(groups[1].rows[0].summary, / due$/);
  });

  it("leaves the balance off when nothing is owed and dates inquiry rows", () => {
    const groups = build(
      [makeInquiry({ customer_name: "Ivy Inquiry", event_date: "2026-12-19", id: "inq-new" })],
      [makeOrder({ balance_due_amount: 0, event_date: "2026-12-04", id: "ord-paid", payment_status: "paid", status: "confirmed", total_amount: 0 })],
    );

    assert.doesNotMatch(groups[0].rows[0].summary, /due/);
    assert.match(groups[1].rows[0].summary, /Sat, Dec 19$/);
  });

  it("shows at most 3 rows per group and counts the rest", () => {
    const orders = ["a", "b", "c", "d", "e"].map((id) => makeOrder({ event_date: "2026-12-04", id: `ord-${id}`, status: "confirmed" }));
    const [today] = build([], orders);

    assert.equal(today.rows.length, 3);
    assert.equal(today.hiddenCount, 2);
  });

  it("returns nothing when no ticket needs her", () => {
    assert.deepEqual(build([], []), []);
    assert.deepEqual(
      build([], [makeOrder({ event_date: "2026-12-20", id: "ord-later", status: "confirmed" })]),
      [],
    );
  });
});

describe("pickup pay offer", () => {
  const baking = { balanceDueAmount: 85, kind: "order" as const, orderId: "o1", stage: "baking" as const };

  it("offers the remaining balance on a Baking order", () => {
    assert.deepEqual(getPickupPayOffer(baking), { amount: 85, label: "Paid $85 at pickup" });
    assert.equal(getPickupPayOffer({ ...baking, balanceDueAmount: 42.5 })?.label, "Paid $42.50 at pickup");
  });

  it("offers nothing when paid, not baking, or not an order", () => {
    assert.equal(getPickupPayOffer({ ...baking, balanceDueAmount: 0 }), null);
    assert.equal(getPickupPayOffer({ ...baking, stage: "quoted" }), null);
    assert.equal(getPickupPayOffer({ ...baking, kind: "inquiry", orderId: null }), null);
  });

  it("only accepts Cash, Venmo or Card", () => {
    assert.ok(isPickupPayMethod("venmo"));
    assert.ok(!isPickupPayMethod("invoice"));
    assert.ok(!isPickupPayMethod(undefined));
  });
});

describe("buildFallbackIntakeReview allergy check", () => {
  const base = {
    clientEmail: "a@example.com", clientName: "Ana", clientPhone: "", dietaryNotes: null, eventDate: "2027-03-01",
    eventType: "Birthday", fulfillmentMethod: "pickup" as const, items: [], storedMetadata: null, timeWindow: "morning",
    todayKey: "2026-12-16", venueAddress: "", venueName: "",
  };
  const flagged = (note: string) =>
    buildFallbackIntakeReview({ ...base, additionalNotes: note }).attentionNotes.some((line) => line.startsWith("Dietary / allergen"));

  it("flags allergic and allergies, not just allergy", () => {
    assert.equal(flagged("My daughter is allergic to eggs"), true);
    assert.equal(flagged("A few food allergies at the party"), true);
    assert.equal(flagged("Chocolate cake for 20"), false);
  });
});
