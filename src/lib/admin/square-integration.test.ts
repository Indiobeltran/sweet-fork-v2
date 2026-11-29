import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildSquarePaymentRequests, isSquareConfigured, parseEventDateFromSquareInvoice, processSquareWebhookPayload, pushOrderDraftToSquare, syncRecentSquareInvoices, verifySquareWebhookSignature, type SquareOrderBundle, type SquarePersistenceAdapter } from "./square-integration.ts";

function createInMemorySquareAdapter(initialOrders: SquareOrderBundle[]): {
  adapter: SquarePersistenceAdapter;
  calendarEntries: Array<{ orderId: string; title: string }>;
  insertedPayments: Array<{
    amount: number;
    order_id: string;
    paid_at?: string | null;
    payment_type?: string | null;
    provider_intent_id?: string | null;
  }>;
  orders: Map<string, SquareOrderBundle>;
} {
  const orders = new Map(initialOrders.map((order) => [order.id, structuredClone(order)]));
  const calendarEntries: Array<{ orderId: string; title: string }> = [];
  const insertedPayments: Array<{
    amount: number;
    order_id: string;
    paid_at?: string | null;
    payment_type?: string | null;
    provider_intent_id?: string | null;
  }> = [];

  const adapter: SquarePersistenceAdapter = {
    async ensureOrderCalendarEntry(input) {
      if (!calendarEntries.some((entry) => entry.orderId === input.orderId)) {
        calendarEntries.push({
          orderId: input.orderId,
          title: `${input.fulfillmentMethod}: ${input.customerName}`,
        });
      }
    },

    async findOrderForSquareInvoice(lookup) {
      for (const order of orders.values()) {
        const meta =
          order.metadata && typeof order.metadata === "object" && !Array.isArray(order.metadata)
            ? (order.metadata as Record<string, unknown>)
            : {};
        if (
          (lookup.invoiceId && meta.squareInvoiceId === lookup.invoiceId) ||
          (lookup.invoiceNumber && meta.squareInvoiceNumber === lookup.invoiceNumber) ||
          (lookup.orderReferenceId && order.id === lookup.orderReferenceId)
        ) {
          return structuredClone(order);
        }
      }
      return null;
    },

    async insertPayment(payment) {
      const target = orders.get(payment.order_id);
      if (!target) {
        return;
      }
      const nextPayments = [...(target.payments ?? [])];
      if (
        payment.provider_intent_id &&
        nextPayments.some((p) => p.provider_intent_id === payment.provider_intent_id)
      ) {
        return;
      }
      insertedPayments.push({
        amount: payment.amount,
        order_id: payment.order_id,
        paid_at: payment.paid_at,
        payment_type: payment.payment_type,
        provider_intent_id: payment.provider_intent_id,
      });
      nextPayments.push({
        amount: payment.amount,
        id: payment.provider_intent_id ?? `pay-${nextPayments.length + 1}`,
        payment_type: payment.payment_type ?? "deposit",
        provider_intent_id: payment.provider_intent_id ?? null,
        reference_code: payment.reference_code ?? null,
        status: payment.status ?? "paid",
      });
      target.payments = nextPayments;
    },

    async listCandidateOrdersForSync() {
      return Array.from(orders.values()).map((order) => structuredClone(order));
    },

    async loadOrderById(orderId) {
      const found = orders.get(orderId);
      return found ? structuredClone(found) : null;
    },

    async touchCustomerLastOrderAt() {
      // no-op for in-memory test
    },

    async updateOrder(orderId, patch) {
      const target = orders.get(orderId);
      if (!target) {
        return;
      }
      Object.assign(target, patch);
    },
  };

  return { adapter, calendarEntries, insertedPayments, orders };
}

function makeSampleOrder(overrides: Partial<SquareOrderBundle> = {}): SquareOrderBundle {
  return {
    balance_due_amount: 320,
    confirmed_at: null,
    customer_id: "cust-1",
    customers: {
      email: "hannah@example.com",
      full_name: "Hannah Brooks",
      id: "cust-1",
      phone: "801-555-0199",
    },
    delivery_address: null,
    deposit_due_amount: 160,
    event_date: "2026-12-12",
    event_type: "Birthday",
    fulfillment_method: "pickup",
    fulfillment_window: "10:30 AM",
    id: "11111111-1111-4111-8111-111111111111",
    inquiry_id: "inq-1",
    internal_summary: "8-inch raspberry almond buttercream cake",
    metadata: {},
    order_items: [
      {
        cookie_count: null,
        cupcake_count: null,
        design_notes: "Vintage lambeth piping",
        flavor_notes: "Almond raspberry",
        id: "item-1",
        kit_count: null,
        line_total: 320,
        macaron_count: null,
        product_label: "Custom Cake",
        product_type: "custom-cake",
        quantity: 1,
        servings: 24,
        wedding_servings: null,
      },
    ],
    payment_status: "unpaid",
    payments: [],
    status: "quoted",
    total_amount: 320,
    venue_address: null,
    venue_name: null,
    ...overrides,
  };
}

describe("Square configuration and webhook signature verification", () => {
  it("reports unconfigured when SQUARE_ACCESS_TOKEN is absent", async () => {
    assert.equal(isSquareConfigured({ NODE_ENV: "test" }), false);
    assert.equal(
      isSquareConfigured({ NODE_ENV: "test", SQUARE_ACCESS_TOKEN: "sq0atp-example" }),
      true,
    );

    const { adapter } = createInMemorySquareAdapter([makeSampleOrder()]);
    const draftRes = await pushOrderDraftToSquare("11111111-1111-4111-8111-111111111111", {
      adapter,
      env: { NODE_ENV: "test" },
    });
    assert.equal(draftRes.ok, false);
    if (!draftRes.ok) {
      assert.equal(draftRes.reason, "not_configured");
    }

    const syncRes = await syncRecentSquareInvoices({
      adapter,
      env: { NODE_ENV: "test" },
    });
    assert.equal(syncRes.ok, false);
    if (!syncRes.ok) {
      assert.equal(syncRes.reason, "not_configured");
    }
  });

  it("verifies HMAC-SHA256 Square webhook signatures using notificationUrl + rawBody", () => {
    const signatureKey = "sq-webhook-secret-key";
    const notificationUrl = "https://thesweetfork.com/api/webhooks/square";
    const rawBody = JSON.stringify({ event_id: "evt-1", type: "invoice.payment_made" });
    const validSignature = createHmac("sha256", signatureKey)
      .update(notificationUrl + rawBody, "utf8")
      .digest("base64");

    assert.equal(
      verifySquareWebhookSignature({
        notificationUrl,
        rawBody,
        signatureHeader: validSignature,
        signatureKey,
      }),
      true,
    );

    assert.equal(
      verifySquareWebhookSignature({
        notificationUrl,
        rawBody: `${rawBody} `,
        signatureHeader: validSignature,
        signatureKey,
      }),
      false,
    );

    assert.equal(
      verifySquareWebhookSignature({
        notificationUrl,
        rawBody,
        signatureHeader: "bad-signature",
        signatureKey,
      }),
      false,
    );

    assert.equal(
      verifySquareWebhookSignature({
        notificationUrl,
        rawBody,
        signatureHeader: null,
        signatureKey,
      }),
      false,
    );
  });
});

describe("pushOrderDraftToSquare and DEPOSIT + BALANCE schedule", () => {
  it("builds 50% DEPOSIT + day-before-event BALANCE payment requests by default", () => {
    const built = buildSquarePaymentRequests({
      depositDueAmount: 0,
      eventDate: "2026-12-12",
      todayKey: "2026-11-28",
      totalAmount: 320,
    });

    assert.equal(built.depositAmountDollars, 160);
    assert.equal(built.paymentRequests.length, 2);
    assert.equal(built.paymentRequests[0].request_type, "DEPOSIT");
    assert.deepEqual(built.paymentRequests[0].fixed_amount_requested_money, {
      amount: 16000,
      currency: "USD",
    });
    assert.equal(built.paymentRequests[1].request_type, "BALANCE");
    assert.equal(built.paymentRequests[1].due_date, "2026-12-11");
  });

  it("creates Square customer, order, and DRAFT invoice then persists metadata on orders", async () => {
    const order = makeSampleOrder({ deposit_due_amount: 0, status: "draft" });
    const { adapter, orders } = createInMemorySquareAdapter([order]);
    const calls: Array<{ body: unknown; path: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const path = new URL(url).pathname;
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ body, path });

      if (path === "/v2/customers/search") {
        return new Response(JSON.stringify({ customers: [] }), { status: 200 });
      }
      if (path === "/v2/customers") {
        return new Response(JSON.stringify({ customer: { id: "sq-cust-99" } }), { status: 200 });
      }
      if (path === "/v2/orders") {
        return new Response(JSON.stringify({ order: { id: "sq-ord-77" } }), { status: 200 });
      }
      if (path === "/v2/invoices") {
        return new Response(
          JSON.stringify({
            invoice: {
              id: "sq-inv-55",
              invoice_number: "000142",
              status: "DRAFT",
            },
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    };

    const result = await pushOrderDraftToSquare(order.id, {
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T18:00:00.000Z"),
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.invoiceNumber, "000142");
      assert.equal(result.status, "DRAFT");
      assert.match(result.invoiceUrl, /squareupsandbox\.com\/dashboard\/invoices\/sq-inv-55/);
    }

    const updated = orders.get(order.id)!;
    assert.equal(updated.status, "quoted");
    assert.equal(updated.deposit_due_amount, 160);
    const meta = updated.metadata as Record<string, unknown>;
    assert.equal(meta.squareInvoiceNumber, "000142");
    assert.equal(meta.squareInvoiceStatus, "DRAFT");
    assert.equal(calls.length, 4);
  });
});

describe("processSquareWebhookPayload transitions", () => {
  it("promotes quoted order to confirmed (Baking) on deposit payment, deduplicates replays, and marks paid on balance", async () => {
    const order = makeSampleOrder({
      deposit_due_amount: 160,
      metadata: {
        squareInvoiceId: "sq-inv-55",
        squareInvoiceNumber: "000142",
        squareInvoiceStatus: "UNPAID",
      },
      status: "quoted",
      total_amount: 320,
    });
    const { adapter, calendarEntries, insertedPayments, orders } = createInMemorySquareAdapter([order]);

    const depositPayload = {
      data: {
        object: {
          invoice: {
            id: "sq-inv-55",
            invoice_number: "000142",
            payment_requests: [
              {
                request_type: "DEPOSIT",
                total_completed_amount_money: { amount: 16000, currency: "USD" },
                uid: "req-dep-1",
              },
              {
                request_type: "BALANCE",
                total_completed_amount_money: { amount: 0, currency: "USD" },
                uid: "req-bal-1",
              },
            ],
            public_url: "https://squareup.com/pay-invoice/sq-inv-55",
            status: "PARTIALLY_PAID",
            updated_at: "2026-11-29T15:12:00.000Z",
          },
        },
      },
      event_id: "evt-deposit-1",
      type: "invoice.payment_made",
    };

    const firstDeposit = await processSquareWebhookPayload(depositPayload, {
      adapter,
      now: new Date("2026-11-29T18:00:00.000Z"),
    });

    assert.equal(firstDeposit.ok, true);
    assert.equal(firstDeposit.handled, true);
    assert.equal(firstDeposit.paymentInserted, true);
    assert.equal(firstDeposit.paymentStatus, "deposit-paid");
    assert.equal(firstDeposit.promotedToBaking, true);
    assert.equal(calendarEntries.length, 1);
    // paid_at uses Square's actual timestamp, not sync time
    assert.equal(insertedPayments[0]?.paid_at, "2026-11-29T15:12:00.000Z");

    const afterDeposit = orders.get(order.id)!;
    assert.equal(afterDeposit.status, "confirmed");
    assert.equal(afterDeposit.payment_status, "deposit-paid");
    assert.equal(afterDeposit.balance_due_amount, 160);
    assert.equal(afterDeposit.payments?.length, 1);

    // Replay the exact same webhook — must be idempotent!
    const replayDeposit = await processSquareWebhookPayload(depositPayload, {
      adapter,
      now: new Date("2026-11-29T18:01:00.000Z"),
    });
    assert.equal(replayDeposit.paymentInserted, false);
    assert.equal(orders.get(order.id)!.payments?.length, 1);

    // Final balance payment arrives
    const balancePayload = {
      data: {
        object: {
          invoice: {
            id: "sq-inv-55",
            invoice_number: "000142",
            payment_requests: [
              {
                request_type: "DEPOSIT",
                total_completed_amount_money: { amount: 16000, currency: "USD" },
                uid: "req-dep-1",
              },
              {
                request_type: "BALANCE",
                total_completed_amount_money: { amount: 16000, currency: "USD" },
                uid: "req-bal-1",
              },
            ],
            status: "PAID",
            updated_at: "2026-12-11T17:45:00.000Z",
          },
        },
      },
      event_id: "evt-balance-2",
      type: "invoice.payment_made",
    };

    const balanceOutcome = await processSquareWebhookPayload(balancePayload, {
      adapter,
      now: new Date("2026-12-11T19:00:00.000Z"),
    });

    assert.equal(balanceOutcome.paymentInserted, true);
    assert.equal(balanceOutcome.paymentStatus, "paid");
    assert.equal(insertedPayments[1]?.paid_at, "2026-12-11T17:45:00.000Z");

    const afterBalance = orders.get(order.id)!;
    assert.equal(afterBalance.payment_status, "paid");
    assert.equal(afterBalance.balance_due_amount, 0);
    assert.equal(afterBalance.payments?.length, 2);
    assert.equal((afterBalance.metadata as Record<string, unknown>).squareInvoiceStatus, "PAID");
  });

  it("handles invoice.CANCELED without falsely promoting or inserting payments", async () => {
    const order = makeSampleOrder({
      metadata: {
        squareInvoiceId: "sq-inv-cancel",
        squareInvoiceNumber: "000199",
        squareInvoiceStatus: "UNPAID",
      },
      status: "quoted",
    });
    const { adapter, orders } = createInMemorySquareAdapter([order]);

    const res = await processSquareWebhookPayload(
      {
        data: {
          object: {
            invoice: {
              id: "sq-inv-cancel",
              invoice_number: "000199",
              status: "CANCELED",
            },
          },
        },
        event_id: "evt-cancel-1",
        type: "invoice.CANCELED",
      },
      { adapter },
    );

    assert.equal(res.handled, true);
    assert.equal(res.paymentInserted, false);
    assert.equal(res.promotedToBaking, false);
    assert.equal(orders.get(order.id)!.status, "quoted");
    assert.equal(
      (orders.get(order.id)!.metadata as Record<string, unknown>).squareInvoiceStatus,
      "CANCELED",
    );
  });

  it("syncs individual Square tenders by payment ID using actual paid_at and never re-adds refunded money", async () => {
    const refundedOrder = makeSampleOrder({
      balance_due_amount: 320,
      id: "22222222-2222-4222-8222-222222222222",
      metadata: {
        squareInvoiceId: "sq-inv-refund",
        squareInvoiceNumber: "000301",
        squareOrderId: "sq-ord-refund",
      },
      payment_status: "refunded",
      payments: [
        {
          amount: 160,
          id: "sq-pay:tnd-1",
          payment_type: "deposit",
          provider_intent_id: "sq-pay:tnd-1",
          reference_code: "000301",
          status: "paid",
        },
        {
          amount: 160,
          id: "ref-1",
          payment_type: "refund",
          provider_intent_id: null,
          reference_code: "refund",
          status: "paid",
        },
      ],
      status: "confirmed",
      total_amount: 320,
    });

    const activeOrder = makeSampleOrder({
      balance_due_amount: 320,
      id: "33333333-3333-4333-8333-333333333333",
      metadata: {
        squareInvoiceId: "sq-inv-tenders",
        squareInvoiceNumber: "000302",
        squareOrderId: "sq-ord-tenders",
      },
      payment_status: "unpaid",
      payments: [],
      status: "quoted",
      total_amount: 320,
    });

    const { adapter, insertedPayments, orders } = createInMemorySquareAdapter([
      refundedOrder,
      activeOrder,
    ]);

    const mockFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v2/invoices/search") {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: "sq-inv-refund",
                invoice_number: "000301",
                order_id: "sq-ord-refund",
                payment_requests: [
                  {
                    request_type: "DEPOSIT",
                    total_completed_amount_money: { amount: 16000, currency: "USD" },
                    uid: "req-refund-dep",
                  },
                ],
                status: "PARTIALLY_PAID",
              },
              {
                id: "sq-inv-tenders",
                invoice_number: "000302",
                order_id: "sq-ord-tenders",
                payment_requests: [
                  {
                    request_type: "DEPOSIT",
                    total_completed_amount_money: { amount: 16000, currency: "USD" },
                    uid: "req-tenders-dep",
                  },
                ],
                status: "PARTIALLY_PAID",
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (path === "/v2/orders/sq-ord-tenders") {
        return new Response(
          JSON.stringify({
            order: {
              id: "sq-ord-tenders",
              tenders: [
                {
                  amount_money: { amount: 16000, currency: "USD" },
                  created_at: "2026-11-25T14:22:00.000Z",
                  id: "tnd-live-900",
                  payment_id: "pay-live-900",
                  type: "CARD",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    };

    const firstSync = await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T20:00:00.000Z"),
    });

    assert.equal(firstSync.ok, true);
    assert.deepEqual(firstSync.flaggedOrderIds, [refundedOrder.id]);
    assert.deepEqual(firstSync.updatedOrderIds, [activeOrder.id]);

    // Refunded order must NOT have any new payment added and must be flagged for review
    const updatedRefunded = orders.get(refundedOrder.id)!;
    assert.equal(updatedRefunded.payments?.length, 2);
    assert.equal((updatedRefunded.metadata as Record<string, unknown>).squareSyncNeedsReview, true);

    // Active order records exact Square payment ID with Square's paid timestamp
    const updatedActive = orders.get(activeOrder.id)!;
    assert.equal(updatedActive.payments?.length, 1);
    assert.equal(updatedActive.payments?.[0]?.provider_intent_id, "sq-pay:pay-live-900");
    assert.equal(insertedPayments.length, 1);
    assert.equal(insertedPayments[0]?.paid_at, "2026-11-25T14:22:00.000Z");

    // Re-running sync must NOT duplicate pay-live-900 even on repeated syncs
    await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T21:00:00.000Z"),
    });
    assert.equal(orders.get(activeOrder.id)!.payments?.length, 1);
    assert.equal(insertedPayments.length, 1);
  });

  it("collects unmatched manual Square invoices (e.g. #12/01/2026) and reports them accurately in sync summary", async () => {
    assert.equal(parseEventDateFromSquareInvoice(null, "#12/01/2026"), "2026-12-01");
    assert.equal(parseEventDateFromSquareInvoice("2026-12-20", "#12/01/2026"), "2026-12-20");

    const { adapter } = createInMemorySquareAdapter([]);
    const savedUnmatched: unknown[] = [];
    adapter.saveUnmatchedInvoices = async (invoices) => {
      savedUnmatched.push(...invoices);
    };

    const mockFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v2/invoices/search") {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: "sq-inv-manual-1",
                invoice_number: "#12/01/2026",
                order_id: "sq-ord-manual-1",
                payment_requests: [
                  {
                    computed_amount_money: { amount: 18500, currency: "USD" },
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 18500, currency: "USD" },
                  },
                ],
                primary_recipient: {
                  email_address: "melissa-client@example.com",
                  family_name: "Jones",
                  given_name: "Emily",
                },
                status: "PAID",
                title: "Custom Birthday Cake",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    };

    const res = await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
    });

    assert.equal(res.ok, true);
    assert.equal(res.unmatchedInvoices?.length, 1);
    assert.equal(res.unmatchedInvoices?.[0]?.invoiceNumber, "#12/01/2026");
    assert.equal(res.unmatchedInvoices?.[0]?.eventDate, "2026-12-01");
    assert.equal(res.unmatchedInvoices?.[0]?.customerName, "Emily Jones");
    assert.equal(savedUnmatched.length, 1);
    assert.match(res.message, /1 unmatched Square invoice needs an order/i);
    assert.doesNotMatch(res.message, /all Studio orders are up to date/i);
  });

  it("splits Square tenders with tips into principal (sq-pay:<id>) and tip (sq-tip:<id>) without duplicating on replay", async () => {
    const newOrder = makeSampleOrder({
      balance_due_amount: 150,
      deposit_due_amount: 75,
      id: "ord-with-tip",
      metadata: {
        squareInvoiceId: "sq-inv-tip-1",
        squareInvoiceNumber: "000501",
        squareOrderId: "sq-ord-tip-1",
      },
      payment_status: "unpaid",
      payments: [
        {
          amount: 75,
          id: "pay-dep-existing",
          payment_type: "deposit",
          provider_intent_id: "sq-pay:tender-dep-1",
          reference_code: "tender-dep-1",
          status: "paid",
        },
      ],
      status: "confirmed",
      total_amount: 150,
    });

    const { adapter, insertedPayments, orders } = createInMemorySquareAdapter([newOrder]);

    const mockFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v2/invoices/search") {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: "sq-inv-tip-1",
                invoice_number: "000501",
                order_id: "sq-ord-tip-1",
                payment_requests: [
                  {
                    computed_amount_money: { amount: 7500, currency: "USD" },
                    request_type: "DEPOSIT",
                    total_completed_amount_money: { amount: 7500, currency: "USD" },
                    uid: "req-tip-dep",
                  },
                  {
                    computed_amount_money: { amount: 7500, currency: "USD" },
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 7500, currency: "USD" },
                    uid: "req-tip-bal",
                  },
                ],
                status: "PAID",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (path === "/v2/orders/sq-ord-tip-1") {
        return new Response(
          JSON.stringify({
            order: {
              id: "sq-ord-tip-1",
              tenders: [
                {
                  amount_money: { amount: 7500, currency: "USD" },
                  created_at: "2026-11-01T15:00:00.000Z",
                  id: "tender-dep-1",
                  payment_id: "tender-dep-1",
                  type: "CARD",
                },
                {
                  amount_money: { amount: 9500, currency: "USD" }, // includes $20 tip!
                  created_at: "2026-11-07T17:50:00.000Z",
                  id: "tender-bal-2",
                  payment_id: "tender-bal-2",
                  tip_money: { amount: 2000, currency: "USD" },
                  type: "CARD",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    };

    const first = await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T20:00:00.000Z"),
    });

    assert.equal(first.ok, true);
    assert.equal(insertedPayments.length, 2);
    const principalInsert = insertedPayments.find((p) => p.provider_intent_id === "sq-pay:tender-bal-2");
    const tipInsert = insertedPayments.find((p) => p.provider_intent_id === "sq-tip:tender-bal-2");
    assert.ok(principalInsert);
    assert.equal(principalInsert.amount, 75);
    assert.equal(principalInsert.payment_type, "balance");
    assert.ok(tipInsert);
    assert.equal(tipInsert.amount, 20);
    assert.equal(tipInsert.payment_type, "tip");
    assert.equal(orders.get(newOrder.id)?.balance_due_amount, 0);
    assert.equal(orders.get(newOrder.id)?.payment_status, "paid");

    // Re-running sync must insert 0 additional rows
    await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T21:00:00.000Z"),
    });
    assert.equal(insertedPayments.length, 2);
  });

  it("LIVE-DATA SNAPSHOT SIMULATION: first sync inserts ZERO duplicate rows across legacy keys, Tara refund, Melanie tip, sq-req fallback, and excludes known paid unlinked orders", async () => {
    // 1) Legacy shared-order-ID order (Deja / Hendy / Marissa / Tiffany / Tricia shape):
    //    provider_intent_id holds Square ORDER ID; per-payment tender ID lives in reference_code
    const legacyDejaOrder = makeSampleOrder({
      balance_due_amount: 0,
      customers: {
        email: "deja@example.com",
        full_name: "Deja Example",
        id: "cust-deja",
        phone: null,
      },
      deposit_due_amount: 100,
      event_date: "2026-11-15",
      id: "ord-deja-legacy",
      metadata: {
        squareInvoiceId: "sq-inv-deja",
        squareInvoiceNumber: "000601",
        squareOrderId: "sq-ord-deja",
      },
      payment_status: "paid",
      payments: [
        {
          amount: 100,
          id: "d3b8e338-e584-4b2a-a795-a2daa36a933a",
          payment_type: "deposit",
          provider_intent_id: "sq-ord-deja",
          reference_code: "TENDER_DEJA_DEP_0001",
          status: "paid",
        },
        {
          amount: 100,
          id: "5053e7d6-5197-407d-9ea5-1e84dffb4c83",
          payment_type: "balance",
          provider_intent_id: "sq-ord-deja",
          reference_code: "TENDER_DEJA_BAL_0002",
          status: "paid",
        },
      ],
      status: "completed",
      total_amount: 200,
    });

    // 2) Tara shape: deposit 265, balance 265, refund -90, voided duplicate 90, net 440
    const taraOrder = makeSampleOrder({
      balance_due_amount: 0,
      customers: {
        email: "tara@example.com",
        full_name: "Tara Example",
        id: "cust-tara",
        phone: null,
      },
      deposit_due_amount: 265,
      event_date: "2026-11-18",
      id: "6c6b74bd-7e17-40ce-be69-a9963c6a63f2",
      metadata: {
        squareInvoiceId: "sq-inv-tara",
        squareInvoiceNumber: "000602",
        squareOrderId: "sq-ord-tara",
      },
      payment_status: "paid",
      payments: [
        {
          amount: 265,
          id: "45cb5009-a957-4dcc-89f4-98b711523339",
          payment_type: "deposit",
          provider_intent_id: "sq-pay:Os1VC0cpfMICMnnvV4EANAn6j4OZY",
          reference_code: "Os1VC0cpfMICMnnvV4EANAn6j4OZY",
          status: "paid",
        },
        {
          amount: 265,
          id: "73231e65-65dc-4733-a6d5-6db5a4f17334",
          payment_type: "balance",
          provider_intent_id: "sq-pay:yKvXiyCC8sKqq4dYVajC9lKFt0eZY",
          reference_code: "yKvXiyCC8sKqq4dYVajC9lKFt0eZY",
          status: "paid",
        },
        {
          amount: -90,
          id: "76f11d79-9722-40d6-9bd6-13e40d7b1306",
          payment_type: "refund",
          provider_intent_id: null,
          reference_code: null,
          status: "paid",
        },
        {
          amount: 90,
          id: "53d0b39c-09d9-4a44-adb8-4f0ed9ad5f3f",
          payment_type: "balance",
          provider_intent_id: null,
          reference_code: null,
          status: "voided",
        },
      ],
      status: "completed",
      total_amount: 440,
    });

    // 3) Melanie shape: 75 + 75 + tip 20 (Square balance tender is $95 = $75 + $20 tip)
    const melanieOrder = makeSampleOrder({
      balance_due_amount: 0,
      customers: {
        email: "melanie@example.com",
        full_name: "Melanie Example",
        id: "cust-melanie",
        phone: null,
      },
      deposit_due_amount: 75,
      event_date: "2026-11-08",
      id: "2a54bb8d-61b9-47d3-a2b5-99ccef962cc5",
      metadata: {
        squareInvoiceId: "sq-inv-melanie",
        squareInvoiceNumber: "000603",
        squareOrderId: "sq-ord-melanie",
      },
      payment_status: "paid",
      payments: [
        {
          amount: 75,
          id: "9a967ae5-ab7a-4f6d-9e2b-d0dc7cd988d3",
          payment_type: "deposit",
          provider_intent_id: "sq-pay:a84MUTarTXFBrkboE9g9NNrdicbZY",
          reference_code: "a84MUTarTXFBrkboE9g9NNrdicbZY",
          status: "paid",
        },
        {
          amount: 75,
          id: "87c17803-1c3b-459b-bbec-d56e4a8eaf55",
          payment_type: "balance",
          provider_intent_id: "sq-pay:cvh6rrIpWIL2bp2UVawUALh331bZY",
          reference_code: "cvh6rrIpWIL2bp2UVawUALh331bZY",
          status: "paid",
        },
        {
          amount: 20,
          id: "melanie-tip-row",
          paid_at: "2026-11-07T17:50:00.000Z",
          payment_type: "tip",
          provider_intent_id: "sq-tip:cvh6rrIpWIL2bp2UVawUALh331bZY",
          reference_code: "cvh6rrIpWIL2bp2UVawUALh331bZY",
          status: "paid",
        },
      ],
      status: "completed",
      total_amount: 150,
    });

    // 4) Legacy sq-req fallback shape: paid order where Square Order API returns no tenders
    const fallbackPaidOrder = makeSampleOrder({
      balance_due_amount: 0,
      customers: {
        email: "hendy@example.com",
        full_name: "Hendy Example",
        id: "cust-hendy",
        phone: null,
      },
      deposit_due_amount: 120,
      event_date: "2026-11-20",
      id: "ord-hendy-fallback",
      metadata: {
        squareInvoiceId: "sq-inv-hendy",
        squareInvoiceNumber: "000604",
        squareOrderId: "sq-ord-hendy",
      },
      payment_status: "paid",
      payments: [
        {
          amount: 240,
          id: "hendy-pay-1",
          payment_type: "full",
          provider_intent_id: "sq-ord-hendy",
          reference_code: null,
          status: "paid",
        },
      ],
      status: "completed",
      total_amount: 240,
    });

    // 5) Known paid order with NO Square invoice link (e.g. Viki / Missy / Marissa July)
    const vikiPaidUnlinkedOrder = makeSampleOrder({
      balance_due_amount: 0,
      customers: {
        email: "viki@example.com",
        full_name: "Viki Paidclient",
        id: "cust-viki",
        phone: null,
      },
      deposit_due_amount: 0,
      event_date: "2026-11-10",
      id: "ord-viki-paid",
      metadata: {},
      payment_status: "paid",
      payments: [
        {
          amount: 180,
          id: "viki-pay-1",
          payment_type: "full",
          provider_intent_id: null,
          reference_code: "3niy",
          status: "paid",
        },
      ],
      status: "completed",
      total_amount: 180,
    });

    const { adapter, insertedPayments } = createInMemorySquareAdapter([
      legacyDejaOrder,
      taraOrder,
      melanieOrder,
      fallbackPaidOrder,
      vikiPaidUnlinkedOrder,
    ]);

    const mockFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v2/invoices/search") {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: "sq-inv-deja",
                invoice_number: "000601",
                order_id: "sq-ord-deja",
                payment_requests: [
                  {
                    request_type: "DEPOSIT",
                    total_completed_amount_money: { amount: 10000, currency: "USD" },
                    uid: "uid-deja-1",
                  },
                  {
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 10000, currency: "USD" },
                    uid: "uid-deja-2",
                  },
                ],
                status: "PAID",
              },
              {
                id: "sq-inv-tara",
                invoice_number: "000602",
                order_id: "sq-ord-tara",
                payment_requests: [
                  {
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 53000, currency: "USD" },
                    uid: "uid-tara-1",
                  },
                ],
                status: "PAID",
              },
              {
                id: "sq-inv-melanie",
                invoice_number: "000603",
                order_id: "sq-ord-melanie",
                payment_requests: [
                  {
                    request_type: "DEPOSIT",
                    total_completed_amount_money: { amount: 7500, currency: "USD" },
                    uid: "uid-mel-1",
                  },
                  {
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 7500, currency: "USD" },
                    uid: "uid-mel-2",
                  },
                ],
                status: "PAID",
              },
              {
                id: "sq-inv-hendy",
                invoice_number: "000604",
                order_id: "sq-ord-hendy",
                payment_requests: [
                  {
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 24000, currency: "USD" },
                    uid: "uid-hendy-1",
                  },
                ],
                status: "PAID",
              },
              // Unlinked invoice matching already-paid Viki -> must NOT show in unmatchedInvoices
              {
                created_at: "2026-11-05T12:00:00.000Z",
                id: "sq-inv-viki-unlinked",
                invoice_number: "#11/10/2026",
                order_id: "sq-ord-viki",
                payment_requests: [
                  {
                    computed_amount_money: { amount: 18000, currency: "USD" },
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 18000, currency: "USD" },
                    uid: "uid-viki-1",
                  },
                ],
                primary_recipient: {
                  email_address: "viki@example.com",
                  family_name: "Paidclient",
                  given_name: "Viki",
                },
                status: "PAID",
                title: "Birthday Cake",
              },
              // Old paid invoice (>45 days ago) -> must NOT show in unmatchedInvoices
              {
                created_at: "2026-07-05T12:00:00.000Z",
                id: "sq-inv-marissa-july",
                invoice_number: "#07/12/2026",
                order_id: "sq-ord-marissa-july",
                payment_requests: [
                  {
                    computed_amount_money: { amount: 22000, currency: "USD" },
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 22000, currency: "USD" },
                    uid: "uid-marissa-july",
                  },
                ],
                primary_recipient: {
                  email_address: "marissa-july@example.com",
                  family_name: "Client",
                  given_name: "Marissa",
                },
                status: "PAID",
                title: "July Cake",
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (path === "/v2/orders/sq-ord-deja") {
        return new Response(
          JSON.stringify({
            order: {
              id: "sq-ord-deja",
              tenders: [
                {
                  amount_money: { amount: 10000, currency: "USD" },
                  created_at: "2026-11-01T15:00:00.000Z",
                  id: "TENDER_DEJA_DEP_0001",
                  payment_id: "TENDER_DEJA_DEP_0001",
                  type: "CARD",
                },
                {
                  amount_money: { amount: 10000, currency: "USD" },
                  created_at: "2026-11-10T15:00:00.000Z",
                  id: "TENDER_DEJA_BAL_0002",
                  payment_id: "TENDER_DEJA_BAL_0002",
                  type: "CARD",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }

      if (path === "/v2/orders/sq-ord-melanie") {
        return new Response(
          JSON.stringify({
            order: {
              id: "sq-ord-melanie",
              tenders: [
                {
                  amount_money: { amount: 7500, currency: "USD" },
                  created_at: "2026-10-20T15:00:00.000Z",
                  id: "a84MUTarTXFBrkboE9g9NNrdicbZY",
                  payment_id: "a84MUTarTXFBrkboE9g9NNrdicbZY",
                  type: "CARD",
                },
                {
                  amount_money: { amount: 9500, currency: "USD" },
                  created_at: "2026-11-07T17:50:00.000Z",
                  id: "cvh6rrIpWIL2bp2UVawUALh331bZY",
                  payment_id: "cvh6rrIpWIL2bp2UVawUALh331bZY",
                  tip_money: { amount: 2000, currency: "USD" },
                  type: "CARD",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }

      if (path === "/v2/orders/sq-ord-hendy") {
        // Force fallback to sq-req path
        return new Response(JSON.stringify({ order: { id: "sq-ord-hendy", tenders: [] } }), {
          status: 200,
        });
      }

      return new Response(JSON.stringify({}), { status: 404 });
    };

    const result = await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T20:00:00.000Z"),
    });

    assert.equal(result.ok, true);
    // ZERO new duplicate rows inserted across ALL orders!
    assert.equal(insertedPayments.length, 0);
    // Tara is flagged for review, never auto-adjusted
    assert.deepEqual(result.flaggedOrderIds, [taraOrder.id]);
    // Known paid unlinked order (Viki) & old paid invoice (Marissa July) do NOT show up as "Needs an order"
    assert.equal(result.unmatchedInvoices?.length, 0);
  });

  it("back-fills a missing Square tip (sq-tip:<id>) on a fully paid order without touching principal", async () => {
    const fullyPaidOrderMissingTip = makeSampleOrder({
      balance_due_amount: 0,
      deposit_due_amount: 75,
      id: "ord-paid-missing-tip",
      metadata: {
        squareInvoiceId: "sq-inv-tip-backfill",
        squareInvoiceNumber: "000701",
        squareOrderId: "sq-ord-tip-backfill",
      },
      payment_status: "paid",
      payments: [
        {
          amount: 75,
          id: "dep-1",
          payment_type: "deposit",
          provider_intent_id: "sq-pay:tnd-bf-1",
          reference_code: "tnd-bf-1",
          status: "paid",
        },
        {
          amount: 75,
          id: "bal-1",
          payment_type: "balance",
          provider_intent_id: "sq-pay:tnd-bf-2",
          reference_code: "tnd-bf-2",
          status: "paid",
        },
      ],
      status: "completed",
      total_amount: 150,
    });

    const { adapter, insertedPayments } = createInMemorySquareAdapter([fullyPaidOrderMissingTip]);

    const mockFetch: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v2/invoices/search") {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: "sq-inv-tip-backfill",
                invoice_number: "000701",
                order_id: "sq-ord-tip-backfill",
                payment_requests: [
                  {
                    request_type: "DEPOSIT",
                    total_completed_amount_money: { amount: 7500, currency: "USD" },
                    uid: "u1",
                  },
                  {
                    request_type: "BALANCE",
                    total_completed_amount_money: { amount: 7500, currency: "USD" },
                    uid: "u2",
                  },
                ],
                status: "PAID",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (path === "/v2/orders/sq-ord-tip-backfill") {
        return new Response(
          JSON.stringify({
            order: {
              id: "sq-ord-tip-backfill",
              tenders: [
                {
                  amount_money: { amount: 7500, currency: "USD" },
                  created_at: "2026-10-20T15:00:00.000Z",
                  id: "tnd-bf-1",
                  payment_id: "tnd-bf-1",
                  type: "CARD",
                },
                {
                  amount_money: { amount: 9500, currency: "USD" },
                  created_at: "2026-11-07T17:50:00.000Z",
                  id: "tnd-bf-2",
                  payment_id: "tnd-bf-2",
                  tip_money: { amount: 2000, currency: "USD" },
                  type: "CARD",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    };

    const res = await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T20:00:00.000Z"),
    });

    assert.equal(res.ok, true);
    // Only the missing $20 tip row is inserted — zero duplicate principal rows!
    assert.equal(insertedPayments.length, 1);
    assert.equal(insertedPayments[0]?.provider_intent_id, "sq-tip:tnd-bf-2");
    assert.equal(insertedPayments[0]?.payment_type, "tip");
    assert.equal(insertedPayments[0]?.amount, 20);

    // Second sync inserts nothing
    await syncRecentSquareInvoices({
      adapter,
      env: {
        NODE_ENV: "test",
        SQUARE_ACCESS_TOKEN: "sq0atp-test",
        SQUARE_ENVIRONMENT: "sandbox",
        SQUARE_LOCATION_ID: "loc-centerville",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-11-28T21:00:00.000Z"),
    });
    assert.equal(insertedPayments.length, 1);
  });
});
