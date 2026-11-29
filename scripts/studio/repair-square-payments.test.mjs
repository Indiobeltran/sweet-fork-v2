import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assertCanApplyRepair,
  buildRepairPlan,
  parseRepairArgs,
  REPAIR_IDS,
} from "./repair-square-payments.mjs";

function createFakeSquareVerifier(paymentsById = {}, orderTenders = {}, searchResults = []) {
  return {
    configured: true,
    async getOrderTenders(orderId) {
      return orderTenders[orderId] ?? [];
    },
    async getPayment(paymentId) {
      return paymentsById[paymentId] ?? null;
    },
    async searchPaymentsByWindow({ amountDollars }) {
      return searchResults.filter((r) => Math.abs(r.principalDollars - amountDollars) <= 0.01);
    },
  };
}

describe("repair-square-payments CLI & planner", () => {
  it("defaults to dry-run and parses --apply / --json flags", () => {
    assert.deepEqual(parseRepairArgs([]), { apply: false, help: false, json: false });
    assert.deepEqual(parseRepairArgs(["--dry-run"]), { apply: false, help: false, json: false });
    assert.deepEqual(parseRepairArgs(["--apply", "--json"]), {
      apply: true,
      help: false,
      json: true,
    });
    assert.throws(() => parseRepairArgs(["--bogus"]));
  });

  it("aborts --apply when Square API is not configured, while allowing --dry-run", () => {
    assert.doesNotThrow(() => assertCanApplyRepair({ apply: false, squareConfigured: false }));
    assert.doesNotThrow(() => assertCanApplyRepair({ apply: true, squareConfigured: true }));
    assert.throws(
      () => assertCanApplyRepair({ apply: true, squareConfigured: false }),
      /square_api=false/i,
    );
  });

  it("scopes Erin Sep 26 strictly to order metadata.squareOrderId and skips pending rows / duplicate tender assignments for Janiel/Katie/Lily", async () => {
    const customers = [
      { full_name: "Erin Sep", id: "c-erin-sep" },
      { full_name: "Katie Client", id: "c-katie" },
      { full_name: "Lily Client", id: "c-lily" },
    ];
    const orders = [
      // Erin Sep 26 order has NO metadata.squareOrderId -> must NOT match random $36 payment
      {
        balance_due_amount: 0,
        customer_id: "c-erin-sep",
        discount_amount: 0,
        id: "ord-erin-no-sq",
        metadata: {},
        payment_status: "paid",
        status: "completed",
        total_amount: 72,
      },
      // Katie has a paid deposit ($100) AND a pending balance ($100) on the same Square order
      {
        balance_due_amount: 100,
        customer_id: "c-katie",
        discount_amount: 0,
        id: "ord-katie",
        metadata: { squareOrderId: "sq-ord-katie" },
        payment_status: "deposit-paid",
        status: "confirmed",
        total_amount: 200,
      },
      // Lily has 2 paid rows of $100 with only 1 tender on Square -> 2nd row must NOT reuse the same tender
      {
        balance_due_amount: 0,
        customer_id: "c-lily",
        discount_amount: 0,
        id: "ord-lily",
        metadata: { squareOrderId: "sq-ord-lily" },
        payment_status: "paid",
        status: "completed",
        total_amount: 200,
      },
    ];
    const payments = [
      {
        amount: 36,
        created_at: "2026-09-20T16:00:00.000Z",
        id: REPAIR_IDS.erinSep26Payments[0],
        order_id: "ord-erin-no-sq",
        paid_at: "2026-09-20T16:00:00.000Z",
        payment_type: "deposit",
        provider_intent_id: null,
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 100,
        id: "pay-katie-dep-paid",
        order_id: "ord-katie",
        payment_type: "deposit",
        provider_intent_id: "sq-ord-katie",
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 100,
        id: "pay-katie-bal-pending",
        order_id: "ord-katie",
        payment_type: "balance",
        provider_intent_id: "sq-ord-katie",
        provider_name: "square",
        reference_code: null,
        status: "pending",
      },
      {
        amount: 100,
        id: "pay-lily-1",
        order_id: "ord-lily",
        payment_type: "deposit",
        provider_intent_id: "sq-ord-lily",
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 100,
        id: "pay-lily-2",
        order_id: "ord-lily",
        payment_type: "balance",
        provider_intent_id: "sq-ord-lily",
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
    ];

    const squareVerifier = createFakeSquareVerifier(
      {},
      {
        "sq-ord-katie": [
          {
            createdAt: "2026-10-01T15:00:00.000Z",
            id: "KATIE_TENDER_00001",
            principalDollars: 100,
            tipDollars: 0,
            totalDollars: 100,
          },
        ],
        "sq-ord-lily": [
          {
            createdAt: "2026-10-05T15:00:00.000Z",
            id: "LILY_TENDER_ONLY_01",
            principalDollars: 100,
            tipDollars: 0,
            totalDollars: 100,
          },
        ],
      },
      [
        // Unrelated $36 payment on a different Square order must NOT match Erin Sep 26!
        {
          createdAt: "2026-09-20T16:10:00.000Z",
          id: "UNRELATED_ACCOUNT_PAY_36",
          orderId: "some-other-order-id",
          principalDollars: 36,
          tipDollars: 0,
        },
      ],
    );

    const plan = await buildRepairPlan({
      customers,
      orders,
      payments,
      schemaCapabilities: { hasRentalColumns: true, hasSignedRefundsAndTip: true },
      squareVerifier,
    });

    // Erin Sep 26 must NOT be assigned UNRELATED_ACCOUNT_PAY_36
    assert.equal(
      plan.actions.some((a) => a.id === REPAIR_IDS.erinSep26Payments[0]),
      false,
    );

    // Katie: paid deposit gets KATIE_TENDER_00001, pending balance is skipped!
    const katiePaid = plan.actions.find((a) => a.id === "pay-katie-dep-paid");
    assert.equal(katiePaid?.patch?.provider_intent_id, "sq-pay:KATIE_TENDER_00001");
    assert.equal(
      plan.actions.some((a) => a.id === "pay-katie-bal-pending"),
      false,
    );

    // Lily: only the first paid row gets LILY_TENDER_ONLY_01; the second is skipped (never duplicated)
    const lily1 = plan.actions.find((a) => a.id === "pay-lily-1");
    assert.equal(lily1?.patch?.provider_intent_id, "sq-pay:LILY_TENDER_ONLY_01");
    assert.equal(
      plan.actions.some((a) => a.id === "pay-lily-2"),
      false,
    );
  });

  it("plans all verified repairs for Tara, Melanie, shared legacy pairs, Bethany, Erin Sep 26, and Janiel/Katie/Lily, and is idempotent", async () => {
    const customers = [
      { full_name: "Tara Client", id: "c-tara" },
      { full_name: "Melanie Client", id: "c-mel" },
      { full_name: "Deja Client", id: "c-deja" },
      { full_name: "Erin Aug", id: "c-erin-aug" },
      { full_name: "Bethany Client", id: "c-beth" },
      { full_name: "Erin Sep", id: "c-erin-sep" },
      { full_name: "Janiel Client", id: "c-janiel" },
    ];

    const orders = [
      {
        balance_due_amount: 90,
        customer_id: "c-tara",
        discount_amount: 0,
        id: REPAIR_IDS.tara.orderId,
        metadata: {
          squareOrderId: "wrong-refund-txn-id",
          towerRental: { item: "Macaron tower stand", returnBy: "2026-11-21" },
        },
        payment_status: "deposit-paid",
        rental_deposit_amount: 0,
        rental_item: null,
        rental_return_by: null,
        rental_returned: false,
        status: "completed",
        total_amount: 530,
      },
      {
        balance_due_amount: 0,
        customer_id: "c-mel",
        discount_amount: 0,
        id: REPAIR_IDS.melanie.orderId,
        metadata: { squareOrderId: "sq-ord-melanie" },
        payment_status: "paid",
        status: "completed",
        total_amount: 150,
      },
      {
        balance_due_amount: 0,
        customer_id: "c-janiel",
        discount_amount: 0,
        id: "ord-janiel",
        metadata: { squareOrderId: "sq-ord-janiel" },
        payment_status: "paid",
        status: "completed",
        total_amount: 210,
      },
    ];

    const payments = [
      // Tara
      {
        amount: 265,
        id: REPAIR_IDS.tara.depositPaymentId,
        order_id: REPAIR_IDS.tara.orderId,
        paid_at: null,
        payment_type: "deposit",
        provider_intent_id: null,
        provider_name: "Square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 265,
        id: REPAIR_IDS.tara.balancePaymentId,
        order_id: REPAIR_IDS.tara.orderId,
        paid_at: null,
        payment_type: "balance",
        provider_intent_id: null,
        provider_name: "Square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 90,
        id: REPAIR_IDS.tara.duplicateVoidPaymentId,
        notes: "Synced from Square",
        order_id: REPAIR_IDS.tara.orderId,
        payment_type: "balance",
        provider_intent_id: "sq-dup-90",
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 90,
        id: REPAIR_IDS.tara.refundPaymentId,
        order_id: REPAIR_IDS.tara.orderId,
        payment_type: "refund",
        provider_intent_id: null,
        provider_name: "square",
        reference_code: null,
        status: "refunded",
      },
      // Melanie
      {
        amount: 75,
        id: REPAIR_IDS.melanie.depositPaymentId,
        order_id: REPAIR_IDS.melanie.orderId,
        payment_type: "deposit",
        provider_intent_id: "sq-ord-melanie",
        provider_name: "square",
        reference_code: REPAIR_IDS.melanie.depositSquareId,
        status: "paid",
      },
      {
        amount: 75,
        id: REPAIR_IDS.melanie.balancePaymentId,
        order_id: REPAIR_IDS.melanie.orderId,
        payment_type: "balance",
        provider_intent_id: "sq-ord-melanie",
        provider_name: "square",
        reference_code: REPAIR_IDS.melanie.balanceSquareId,
        status: "paid",
      },
      // Deja + Erin Aug 3 (null provider_name)
      {
        amount: 100,
        id: "d3b8e338-e584-4b2a-a795-a2daa36a933a",
        order_id: "ord-deja",
        payment_type: "deposit",
        provider_intent_id: "sq-ord-deja",
        provider_name: "Square",
        reference_code: "DEJA_PAY_00000001",
        status: "paid",
      },
      {
        amount: 100,
        id: "5053e7d6-5197-407d-9ea5-1e84dffb4c83",
        order_id: "ord-deja",
        payment_type: "balance",
        provider_intent_id: "sq-ord-deja",
        provider_name: "square",
        reference_code: "DEJA_PAY_00000002",
        status: "paid",
      },
      {
        amount: 80,
        id: "feb2fd87-8bd5-442b-8c3d-7e7fca47454e",
        order_id: "ord-erin-aug",
        payment_type: "deposit",
        provider_intent_id: "sq-ord-erin-aug",
        provider_name: null,
        reference_code: "ERIN_AUG_PAY_0001",
        status: "paid",
      },
      // Bethany short receipt codes
      {
        amount: 120,
        id: REPAIR_IDS.bethanyPayments[0],
        order_id: "ord-bethany",
        payment_type: "deposit",
        provider_intent_id: "shared-beth-key",
        provider_name: "Square",
        reference_code: "3niy",
        status: "paid",
      },
      {
        amount: 120,
        id: REPAIR_IDS.bethanyPayments[1],
        order_id: "ord-bethany",
        payment_type: "balance",
        provider_intent_id: "shared-beth-key",
        provider_name: "Square",
        reference_code: "PXKL",
        status: "paid",
      },
      // Erin Sep 26 (one matched unambiguously, one not found -> left null)
      {
        amount: 95,
        created_at: "2026-09-20T16:00:00.000Z",
        id: REPAIR_IDS.erinSep26Payments[0],
        order_id: "ord-erin-sep",
        paid_at: "2026-09-20T16:00:00.000Z",
        payment_type: "deposit",
        provider_intent_id: null,
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
      {
        amount: 145,
        created_at: "2026-09-25T16:00:00.000Z",
        id: REPAIR_IDS.erinSep26Payments[1],
        order_id: "ord-erin-sep",
        paid_at: "2026-09-25T16:00:00.000Z",
        payment_type: "balance",
        provider_intent_id: null,
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
      // Janiel with non-canonical order ID key
      {
        amount: 210,
        id: "pay-janiel-1",
        order_id: "ord-janiel",
        payment_type: "full",
        provider_intent_id: "sq-ord-janiel",
        provider_name: "square",
        reference_code: null,
        status: "paid",
      },
    ];

    const squareVerifier = createFakeSquareVerifier(
      {
        DEJA_PAY_00000001: { id: "DEJA_PAY_00000001", principalDollars: 100, tipDollars: 0, totalDollars: 100 },
        DEJA_PAY_00000002: { id: "DEJA_PAY_00000002", principalDollars: 100, tipDollars: 0, totalDollars: 100 },
        ERIN_AUG_PAY_0001: { id: "ERIN_AUG_PAY_0001", principalDollars: 80, tipDollars: 0, totalDollars: 80 },
        [REPAIR_IDS.melanie.balanceSquareId]: {
          createdAt: "2026-11-07T17:50:00.000Z",
          id: REPAIR_IDS.melanie.balanceSquareId,
          orderId: "sq-ord-melanie",
          principalDollars: 75,
          tipDollars: 20,
          totalDollars: 95,
        },
        [REPAIR_IDS.melanie.depositSquareId]: {
          createdAt: "2026-10-20T15:00:00.000Z",
          id: REPAIR_IDS.melanie.depositSquareId,
          orderId: "sq-ord-melanie",
          principalDollars: 75,
          tipDollars: 0,
          totalDollars: 75,
        },
        [REPAIR_IDS.tara.balanceSquareId]: {
          createdAt: "2026-11-12T17:00:00.000Z",
          id: REPAIR_IDS.tara.balanceSquareId,
          orderId: "sq-ord-tara-real",
          principalDollars: 265,
          tipDollars: 0,
          totalDollars: 265,
        },
        [REPAIR_IDS.tara.depositSquareId]: {
          createdAt: "2026-10-15T17:00:00.000Z",
          id: REPAIR_IDS.tara.depositSquareId,
          orderId: "sq-ord-tara-real",
          principalDollars: 265,
          tipDollars: 0,
          totalDollars: 265,
        },
      },
      {
        "sq-ord-janiel": [
          {
            createdAt: "2026-10-10T15:00:00.000Z",
            id: "JANIEL_PAY_VERIFIED_01",
            principalDollars: 210,
            tipDollars: 0,
            totalDollars: 210,
          },
        ],
      },
      [
        {
          createdAt: "2026-09-20T16:10:00.000Z",
          id: "ERIN_SEP_FOUND_0001",
          principalDollars: 95,
          tipDollars: 0,
        },
      ],
    );

    // 1) Pre-migration run should safely defer rental columns, negative refund, and tip insert
    const preMigrationPlan = await buildRepairPlan({
      customers,
      orders,
      payments,
      schemaCapabilities: { hasRentalColumns: false, hasSignedRefundsAndTip: false },
      squareVerifier,
    });
    assert.equal(
      preMigrationPlan.actions.some((a) => a.type === "insert" && a.record?.payment_type === "tip"),
      false,
    );
    assert.equal(
      preMigrationPlan.skipped.some((s) => /migration 20261128182000/i.test(s.reason)),
      true,
    );

    // 2) Post-migration run plans all repairs cleanly
    const plan = await buildRepairPlan({
      customers,
      orders,
      payments,
      schemaCapabilities: { hasRentalColumns: true, hasSignedRefundsAndTip: true },
      squareVerifier,
    });

    // Tara duplicate voided (never deleted)
    const taraVoid = plan.actions.find((a) => a.id === REPAIR_IDS.tara.duplicateVoidPaymentId);
    assert.equal(taraVoid?.patch?.status, "voided");
    assert.equal(taraVoid?.patch?.provider_intent_id, null);

    // Tara refund normalized to -90, paid
    const taraRefund = plan.actions.find((a) => a.id === REPAIR_IDS.tara.refundPaymentId);
    assert.equal(taraRefund?.patch?.amount, -90);
    assert.equal(taraRefund?.patch?.status, "paid");

    // Tara order net total 440, discount 90, balance 0, paid, real squareOrderId, towerRental moved
    const taraOrderAction = plan.actions.find((a) => a.id === REPAIR_IDS.tara.orderId);
    assert.equal(taraOrderAction?.patch?.discount_amount, 90);
    assert.equal(taraOrderAction?.patch?.total_amount, 440);
    assert.equal(taraOrderAction?.patch?.balance_due_amount, 0);
    assert.equal(taraOrderAction?.patch?.payment_status, "paid");
    assert.equal(taraOrderAction?.patch?.rental_item, "Macaron tower stand");
    assert.equal(taraOrderAction?.patch?.rental_return_by, "2026-11-21");
    assert.equal(Boolean(taraOrderAction?.patch?.rental_returned ?? orders[0].rental_returned), false);
    assert.equal(taraOrderAction?.patch?.metadata?.squareOrderId, "sq-ord-tara-real");

    // Melanie tip inserted
    const melanieTip = plan.actions.find((a) => a.type === "insert");
    assert.equal(melanieTip?.record?.amount, 20);
    assert.equal(melanieTip?.record?.payment_type, "tip");
    assert.equal(melanieTip?.record?.provider_intent_id, REPAIR_IDS.melanie.tipIntentId);

    // Bethany short receipt codes nulled
    const beth0 = plan.actions.find((a) => a.id === REPAIR_IDS.bethanyPayments[0]);
    assert.equal(beth0?.patch?.provider_intent_id, null);

    // Erin Aug 3 null provider_name normalized to 'square'
    const erinAug = plan.actions.find((a) => a.id === "feb2fd87-8bd5-442b-8c3d-7e7fca47454e");
    assert.equal(erinAug?.patch?.provider_name, "square");
    assert.equal(erinAug?.patch?.provider_intent_id, "sq-pay:ERIN_AUG_PAY_0001");

    // Janiel non-canonical key verified & fixed
    const janielAction = plan.actions.find((a) => a.id === "pay-janiel-1");
    assert.equal(janielAction?.patch?.provider_intent_id, "sq-pay:JANIEL_PAY_VERIFIED_01");

    // Apply actions in memory and verify re-running produces 0 actions (idempotent!)
    for (const action of plan.actions) {
      if (action.type === "update" && action.table === "payments") {
        const target = payments.find((p) => p.id === action.id);
        Object.assign(target, action.patch);
      } else if (action.type === "update" && action.table === "orders") {
        const target = orders.find((o) => o.id === action.id);
        Object.assign(target, action.patch);
      } else if (action.type === "insert" && action.table === "payments") {
        payments.push({ id: "inserted-melanie-tip", ...action.record });
      }
    }

    const secondRun = await buildRepairPlan({
      customers,
      orders,
      payments,
      schemaCapabilities: { hasRentalColumns: true, hasSignedRefundsAndTip: true },
      squareVerifier,
    });
    assert.equal(secondRun.actions.length, 0);
  });
});
