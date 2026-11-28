import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildSquarePaymentRequests, isSquareConfigured, processSquareWebhookPayload, pushOrderDraftToSquare, syncRecentSquareInvoices, verifySquareWebhookSignature, type SquareOrderBundle, type SquarePersistenceAdapter } from "./square-integration.ts";

function createInMemorySquareAdapter(initialOrders: SquareOrderBundle[]): {
  adapter: SquarePersistenceAdapter;
  calendarEntries: Array<{ orderId: string; title: string }>;
  orders: Map<string, SquareOrderBundle>;
} {
  const orders = new Map(initialOrders.map((order) => [order.id, structuredClone(order)]));
  const calendarEntries: Array<{ orderId: string; title: string }> = [];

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

  return { adapter, calendarEntries, orders };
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
    const { adapter, calendarEntries, orders } = createInMemorySquareAdapter([order]);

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
              },
              {
                request_type: "BALANCE",
                total_completed_amount_money: { amount: 0, currency: "USD" },
              },
            ],
            public_url: "https://squareup.com/pay-invoice/sq-inv-55",
            status: "PARTIALLY_PAID",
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
              },
              {
                request_type: "BALANCE",
                total_completed_amount_money: { amount: 16000, currency: "USD" },
              },
            ],
            status: "PAID",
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
});
