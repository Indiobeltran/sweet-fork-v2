import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { applyRefundToOrderNet, calculateOrderPaymentSnapshot, getPaymentUiType, getStoredPaymentType, normalizeStoredPaymentAmount, resolveOrderTotalsFromGrandTotal, validateManualOrderPaymentAmounts } from "./order-payments.ts";

describe("calculateOrderPaymentSnapshot", () => {
  it("reports unpaid when no payments exist", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [],
    );

    assert.equal(snapshot.paymentStatus, "unpaid");
    assert.equal(snapshot.balanceDue, 400);
    assert.equal(snapshot.totalPaid, 0);
  });

  it("ignores pending and failed payments", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [
        { amount: 100, payment_type: "deposit", status: "pending" },
        { amount: 300, payment_type: "balance", status: "failed" },
      ],
    );

    assert.equal(snapshot.paymentStatus, "unpaid");
    assert.equal(snapshot.balanceDue, 400);
  });

  it("marks deposit-paid after a paid deposit", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [{ amount: 100, payment_type: "deposit", status: "paid" }],
    );

    assert.equal(snapshot.paymentStatus, "deposit-paid");
    assert.equal(snapshot.isPartialDeposit, false);
    assert.equal(snapshot.depositPaid, 100);
    assert.equal(snapshot.balanceDue, 300);
  });

  it("keeps paymentStatus unpaid with isPartialDeposit true when paid amount is below deposit_due_amount", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [{ amount: 1, payment_type: "deposit", status: "paid" }],
    );

    assert.equal(snapshot.paymentStatus, "unpaid");
    assert.equal(snapshot.isPartialDeposit, true);
    assert.equal(snapshot.depositPaid, 1);
    assert.equal(snapshot.totalPaid, 1);
    assert.equal(snapshot.balanceDue, 399);
  });

  it("marks isPartialDeposit true when a partial refund drops net paid below deposit_due_amount", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [
        { amount: 100, payment_type: "deposit", status: "paid" },
        { amount: 40, payment_type: "refund", status: "paid" },
      ],
    );

    assert.equal(snapshot.paymentStatus, "unpaid");
    assert.equal(snapshot.isPartialDeposit, true);
    assert.equal(snapshot.totalPaid, 60);
    assert.equal(snapshot.balanceDue, 340);
  });

  it("marks deposit-paid after a partial non-deposit payment when deposit_due_amount is 0", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 0, total_amount: 400 },
      [{ amount: 200, payment_type: "balance", status: "paid" }],
    );

    assert.equal(snapshot.paymentStatus, "deposit-paid");
    assert.equal(snapshot.isPartialDeposit, false);
    assert.equal(snapshot.finalPaid, 200);
    assert.equal(snapshot.balanceDue, 200);
  });

  it("marks paid once the total is covered", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [
        { amount: 100, payment_type: "deposit", status: "paid" },
        { amount: 300, payment_type: "balance", status: "paid" },
      ],
    );

    assert.equal(snapshot.paymentStatus, "paid");
    assert.equal(snapshot.balanceDue, 0);
    assert.equal(snapshot.totalPaid, 400);
  });

  it("clamps balance due at zero on overpayment", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 0, total_amount: 400 },
      [{ amount: 450, payment_type: "full", status: "paid" }],
    );

    assert.equal(snapshot.paymentStatus, "paid");
    assert.equal(snapshot.balanceDue, 0);
    assert.equal(snapshot.totalPaid, 450);
  });

  it("marks refunded when refunds cancel all payments", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [
        { amount: 100, payment_type: "deposit", status: "paid" },
        { amount: 100, payment_type: "refund", status: "paid" },
      ],
    );

    assert.equal(snapshot.paymentStatus, "refunded");
    assert.equal(snapshot.refundTotal, 100);
    assert.equal(snapshot.totalPaid, 0);
  });

  it("handles Tip separately from balance due and stores Refund as negative amounts", () => {
    assert.equal(getStoredPaymentType("tip"), "tip");
    assert.equal(getStoredPaymentType("refund"), "refund");
    assert.equal(getPaymentUiType("tip"), "tip");
    assert.equal(getPaymentUiType("refund"), "refund");
    assert.equal(normalizeStoredPaymentAmount("refund", 45), -45);
    assert.equal(normalizeStoredPaymentAmount("refund", -45), -45);
    assert.equal(normalizeStoredPaymentAmount("tip", 25), 25);

    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 200 },
      [
        { amount: 100, payment_type: "deposit", status: "paid" },
        { amount: 25, payment_type: "tip", status: "paid" },
        { amount: -40, payment_type: "refund", status: "paid" },
      ],
    );

    // Net paid toward order = 100 - 40 = 60 (tip of 25 does NOT pay down the order balance)
    assert.equal(snapshot.tipTotal, 25);
    assert.equal(snapshot.refundTotal, 40);
    assert.equal(snapshot.totalPaid, 60);
    assert.equal(snapshot.balanceDue, 140);
    assert.equal(snapshot.isPartialDeposit, true);
  });

  it("excludes non-refund rows with status=refunded so they never double-subtract", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 100, total_amount: 400 },
      [
        { amount: 300, payment_type: "balance", status: "paid" },
        { amount: 100, payment_type: "adjustment", status: "refunded" },
      ],
    );

    assert.equal(snapshot.paymentStatus, "deposit-paid");
    assert.equal(snapshot.refundTotal, 0);
    assert.equal(snapshot.totalPaid, 300);
    assert.equal(snapshot.balanceDue, 100);
  });

  it("matches Tara's exact payment shape (deposit 265, balance 265, refund -90, voided duplicate 90, subtotal 530 -> net 440, balance 0)", () => {
    const adjustedOrder = applyRefundToOrderNet(
      { discount_amount: 0, total_amount: 530 },
      90,
    );
    assert.equal(adjustedOrder.discount_amount, 90);
    assert.equal(adjustedOrder.total_amount, 440);

    const snapshot = calculateOrderPaymentSnapshot(
      {
        deposit_due_amount: 265,
        total_amount: adjustedOrder.total_amount,
      },
      [
        { amount: 265, payment_type: "deposit", status: "paid" },
        { amount: 265, payment_type: "balance", status: "paid" },
        { amount: -90, payment_type: "refund", status: "paid" },
        { amount: 90, payment_type: "balance", status: "voided" },
      ],
    );

    assert.equal(snapshot.refundTotal, 90);
    assert.equal(snapshot.tipTotal, 0);
    assert.equal(snapshot.totalPaid, 440);
    assert.equal(snapshot.netPrincipalPaid, 440);
    assert.equal(snapshot.balanceDue, 0);
    assert.equal(snapshot.paymentStatus, "paid");
  });

  it("matches Melanie's exact payment shape (75 + 75 + tip 20 -> balance 0, tip 20)", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      {
        deposit_due_amount: 75,
        total_amount: 150,
      },
      [
        { amount: 75, payment_type: "deposit", status: "paid" },
        { amount: 75, payment_type: "balance", status: "paid" },
        { amount: 20, payment_type: "tip", status: "paid" },
      ],
    );

    assert.equal(snapshot.totalPaid, 150);
    assert.equal(snapshot.tipTotal, 20);
    assert.equal(snapshot.refundTotal, 0);
    assert.equal(snapshot.balanceDue, 0);
    assert.equal(snapshot.paymentStatus, "paid");
  });

  it("treats Board quote input as grand total so saving unchanged Janiel Green and Tara totals is a no-op", () => {
    // Janiel Green shape: subtotal 150, delivery 10, total 160 -> saving unchanged 160 stays 150 / 160
    const janiel = resolveOrderTotalsFromGrandTotal({
      deliveryFee: 10,
      discountAmount: 0,
      grandTotal: 160,
      taxAmount: 0,
    });
    assert.equal(janiel.totalAmount, 160);
    assert.equal(janiel.subtotalAmount, 150);
    assert.equal(janiel.deliveryFee, 10);
    assert.equal(janiel.discountAmount, 0);

    // Tara after repair shape: subtotal 530, discount 90, total 440 -> saving unchanged 440 stays 530 / 440
    const tara = resolveOrderTotalsFromGrandTotal({
      deliveryFee: 0,
      discountAmount: 90,
      grandTotal: 440,
      taxAmount: 0,
    });
    assert.equal(tara.totalAmount, 440);
    assert.equal(tara.subtotalAmount, 530);
    assert.equal(tara.discountAmount, 90);
  });

  it("applies refunds as current total minus refund delta without recomputing from subtotal/delivery parts (Bethany shape)", () => {
    // Bethany shape: subtotal 200, delivery 40, total 280 (does not follow subtotal+delivery=total)
    // A $30 refund must yield total = 250 and discount = 30 (NOT 200 + 40 - 30 = 210)
    const bethanyAfterRefund = applyRefundToOrderNet(
      {
        discount_amount: 0,
        total_amount: 280,
      },
      30,
    );
    assert.equal(bethanyAfterRefund.discount_amount, 30);
    assert.equal(bethanyAfterRefund.total_amount, 250);
  });

  it("counts adjustment payments toward the total", () => {
    const snapshot = calculateOrderPaymentSnapshot(
      { deposit_due_amount: 0, total_amount: 400 },
      [{ amount: 400, payment_type: "adjustment", status: "paid" }],
    );

    assert.equal(snapshot.paymentStatus, "paid");
    assert.equal(snapshot.otherPaid, 400);
  });
});

describe("payment type mapping", () => {
  it("round-trips UI types through stored types", () => {
    assert.equal(getPaymentUiType(getStoredPaymentType("deposit")!), "deposit");
    assert.equal(getPaymentUiType(getStoredPaymentType("final")!), "final");
    assert.equal(getPaymentUiType(getStoredPaymentType("other")!), "other");
  });

  it("rejects unknown stored payment types", () => {
    assert.equal(getStoredPaymentType("bogus"), null);
    assert.equal(getStoredPaymentType(""), null);
  });

  it("maps full and balance payments to the final UI type and tip/refund to dedicated types", () => {
    assert.equal(getPaymentUiType("full"), "final");
    assert.equal(getPaymentUiType("balance"), "final");
    assert.equal(getPaymentUiType("tip"), "tip");
    assert.equal(getPaymentUiType("refund"), "refund");
  });
});

describe("validateManualOrderPaymentAmounts", () => {
  it("rejects a negative manual-order total", () => {
    assert.equal(
      validateManualOrderPaymentAmounts({
        amountPaid: "0",
        depositDueAmount: "0",
        totalAmount: "-10",
      }).ok,
      false,
    );
  });

  it("rejects a zero manual-order total", () => {
    assert.equal(
      validateManualOrderPaymentAmounts({
        amountPaid: "0",
        depositDueAmount: "0",
        totalAmount: "0",
      }).ok,
      false,
    );
  });

  it("rejects a negative amount paid", () => {
    assert.equal(
      validateManualOrderPaymentAmounts({
        amountPaid: "-1",
        depositDueAmount: "0",
        totalAmount: "120",
      }).ok,
      false,
    );
  });

  it("accepts a partial payment below the order total", () => {
    const result = validateManualOrderPaymentAmounts({
      amountPaid: "40",
      depositDueAmount: "0",
      totalAmount: "120",
    });

    assert.equal(result.ok, true);
    assert.equal(result.amountPaid, 40);
    assert.equal(result.totalAmount, 120);
  });
});
