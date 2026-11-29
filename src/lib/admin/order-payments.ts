import type { Enums, Tables } from "@/types/supabase.generated";

type OrderRow = Tables<"orders">;
type PaymentRow = Tables<"payments">;

export type PaymentUiType = "deposit" | "final" | "tip" | "refund" | "other";

export type OrderPaymentSnapshot = {
  balanceDue: number;
  depositPaid: number;
  finalPaid: number;
  isPartialDeposit: boolean;
  netPrincipalPaid: number;
  otherPaid: number;
  paymentStatus: Enums<"payment_status">;
  refundTotal: number;
  squareProgressPercent: number;
  tipTotal: number;
  totalPaid: number;
};

function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Derive subtotal from an entered grand total so saving a pre-filled grand total
 * on an order with delivery_fee, tax_amount, or discount_amount never double-counts.
 *
 * total    = enteredGrandTotal
 * subtotal = max(enteredGrandTotal - delivery_fee - tax_amount + discount_amount, 0)
 */
export function resolveOrderTotalsFromGrandTotal(params: {
  deliveryFee?: number | null;
  discountAmount?: number | null;
  grandTotal: number;
  taxAmount?: number | null;
}): {
  deliveryFee: number;
  discountAmount: number;
  subtotalAmount: number;
  taxAmount: number;
  totalAmount: number;
} {
  const totalAmount = Math.max(roundMoney(params.grandTotal), 0);
  const discountAmount = Math.max(roundMoney(Number(params.discountAmount ?? 0)), 0);
  const deliveryFee = Math.max(roundMoney(Number(params.deliveryFee ?? 0)), 0);
  const taxAmount = Math.max(roundMoney(Number(params.taxAmount ?? 0)), 0);
  const subtotalAmount = Math.max(
    roundMoney(totalAmount - deliveryFee - taxAmount + discountAmount),
    0,
  );
  return {
    deliveryFee,
    discountAmount,
    subtotalAmount,
    taxAmount,
    totalAmount,
  };
}

/**
 * Apply a refund delta directly against the order's current total_amount and discount_amount
 * (never recomputing total from subtotal + delivery + tax - discount, which would shift
 * legacy orders whose stored total does not follow that formula).
 */
export function applyRefundToOrderNet(
  order: {
    discount_amount?: number | null;
    total_amount: number;
  },
  refundDelta: number,
): {
  discount_amount: number;
  total_amount: number;
} {
  const delta = roundMoney(refundDelta);
  const currentDiscount = Number.isFinite(order.discount_amount) ? Number(order.discount_amount) : 0;
  const nextDiscount = Math.max(roundMoney(currentDiscount + delta), 0);
  const nextTotal = Math.max(roundMoney(order.total_amount - delta), 0);
  return {
    discount_amount: nextDiscount,
    total_amount: nextTotal,
  };
}

type ManualOrderPaymentAmountInput = {
  amountPaid: FormDataEntryValue | null;
  depositDueAmount: FormDataEntryValue | null;
  totalAmount: FormDataEntryValue | null;
};

type ManualOrderPaymentAmountResult =
  | {
      amountPaid: number;
      depositDueAmount: number;
      ok: true;
      totalAmount: number;
    }
  | {
      ok: false;
    };

function parseMoneyInput(value: FormDataEntryValue | null) {
  if (typeof value !== "string") {
    return null;
  }

  const cleaned = value.replace(/[$,\s]/g, "");

  if (!cleaned) {
    return null;
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function validateManualOrderPaymentAmounts({
  amountPaid,
  depositDueAmount,
  totalAmount,
}: ManualOrderPaymentAmountInput): ManualOrderPaymentAmountResult {
  const parsedTotalAmount = parseMoneyInput(totalAmount);
  const parsedAmountPaid = parseMoneyInput(amountPaid) ?? 0;
  const parsedDepositDueAmount = parseMoneyInput(depositDueAmount) ?? 0;

  if (
    parsedTotalAmount === null ||
    parsedTotalAmount <= 0 ||
    parsedAmountPaid < 0 ||
    parsedDepositDueAmount < 0 ||
    parsedAmountPaid > parsedTotalAmount
  ) {
    return { ok: false };
  }

  return {
    amountPaid: parsedAmountPaid,
    depositDueAmount: parsedDepositDueAmount,
    ok: true,
    totalAmount: parsedTotalAmount,
  };
}

export function getPaymentUiType(value: Enums<"payment_type">): PaymentUiType {
  switch (value) {
    case "deposit":
      return "deposit";
    case "balance":
    case "full":
      return "final";
    case "tip":
      return "tip";
    case "refund":
      return "refund";
    case "adjustment":
    default:
      return "other";
  }
}

export function getPaymentUiLabel(value: PaymentUiType) {
  switch (value) {
    case "deposit":
      return "Deposit";
    case "final":
      return "Final";
    case "tip":
      return "Tip";
    case "refund":
      return "Refund";
    default:
      return "Other";
  }
}

export function getStoredPaymentType(value: string): Enums<"payment_type"> | null {
  switch (value) {
    case "deposit":
      return "deposit";
    case "final":
      return "balance";
    case "tip":
      return "tip";
    case "refund":
      return "refund";
    case "other":
      return "adjustment";
    default:
      return null;
  }
}

export function normalizeStoredPaymentAmount(
  paymentType: Enums<"payment_type">,
  rawAmount: number,
): number | null {
  if (!Number.isFinite(rawAmount) || rawAmount === 0) {
    return null;
  }
  const absAmount = Math.round((Math.abs(rawAmount) + Number.EPSILON) * 100) / 100;
  if (absAmount <= 0) {
    return null;
  }
  return paymentType === "refund" ? -absAmount : absAmount;
}

export function calculateOrderPaymentSnapshot(
  order: Pick<OrderRow, "deposit_due_amount" | "total_amount"> & {
    applied_credits?: number | null;
  },
  payments: Array<Pick<PaymentRow, "amount" | "payment_type" | "status">>,
): OrderPaymentSnapshot {
  let depositPaid = 0;
  let finalPaid = 0;
  let otherPaid = 0;
  let refundTotal = 0;
  let tipTotal = 0;

  payments.forEach((payment) => {
    // Voided, failed, and pending rows are always excluded
    if (
      payment.status === "voided" ||
      payment.status === "failed" ||
      payment.status === "pending"
    ) {
      return;
    }

    // Legacy "refunded" status on non-refund rows is excluded (not negative) so it never double-subtracts
    if (payment.status === "refunded") {
      if (payment.payment_type === "refund") {
        refundTotal += Math.abs(payment.amount);
      }
      return;
    }

    if (payment.status === "paid") {
      if (payment.payment_type === "tip") {
        // Tips are tracked separately and excluded from order principal / balance due
        tipTotal += Math.abs(payment.amount);
        return;
      }

      if (payment.payment_type === "refund" || payment.amount < 0) {
        refundTotal += Math.abs(payment.amount);
        return;
      }

      if (payment.payment_type === "deposit") {
        depositPaid += payment.amount;
        return;
      }

      if (payment.payment_type === "balance" || payment.payment_type === "full") {
        finalPaid += payment.amount;
        return;
      }

      otherPaid += payment.amount;
    }
  });

  depositPaid = roundMoney(depositPaid);
  finalPaid = roundMoney(finalPaid);
  otherPaid = roundMoney(otherPaid);
  refundTotal = roundMoney(refundTotal);
  tipTotal = roundMoney(tipTotal);

  const appliedCredits = Math.max(0, roundMoney(Number(order.applied_credits ?? 0)));
  // Tips are excluded from principal; refunds reduce net principal paid
  const netPrincipalPaid = roundMoney(depositPaid + finalPaid + otherPaid - refundTotal);
  const totalPaid = Math.max(netPrincipalPaid, 0);
  const effectiveTotal = Math.max(roundMoney(order.total_amount - appliedCredits), 0);
  const balanceDue = Math.max(roundMoney(effectiveTotal - netPrincipalPaid), 0);

  let paymentStatus: Enums<"payment_status"> = "unpaid";
  let isPartialDeposit = false;

  if (refundTotal > 0 && netPrincipalPaid <= 0) {
    paymentStatus = "refunded";
  } else if (effectiveTotal > 0 && netPrincipalPaid + 1e-6 >= effectiveTotal) {
    paymentStatus = "paid";
  } else if (effectiveTotal === 0 && totalPaid > 0) {
    paymentStatus = "paid";
  } else if (netPrincipalPaid > 0) {
    if (order.deposit_due_amount > 0 && netPrincipalPaid + 1e-6 < order.deposit_due_amount) {
      paymentStatus = "unpaid";
      isPartialDeposit = true;
    } else {
      paymentStatus = "deposit-paid";
    }
  }

  const squareProgressPercent =
    paymentStatus === "paid"
      ? 100
      : effectiveTotal > 0
        ? Math.min(99, Math.max(0, Math.round((totalPaid / effectiveTotal) * 100)))
        : paymentStatus === "deposit-paid"
          ? 50
          : 0;

  return {
    balanceDue,
    depositPaid,
    finalPaid,
    isPartialDeposit,
    netPrincipalPaid,
    otherPaid,
    paymentStatus,
    refundTotal,
    squareProgressPercent,
    tipTotal,
    totalPaid,
  };
}
