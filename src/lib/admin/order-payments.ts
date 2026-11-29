import type { Enums, Tables } from "@/types/supabase.generated";

type OrderRow = Tables<"orders">;
type PaymentRow = Tables<"payments">;

export type PaymentUiType = "deposit" | "final" | "tip" | "refund" | "other";

export type OrderPaymentSnapshot = {
  balanceDue: number;
  depositPaid: number;
  finalPaid: number;
  isPartialDeposit: boolean;
  otherPaid: number;
  paymentStatus: Enums<"payment_status">;
  refundTotal: number;
  tipTotal: number;
  totalPaid: number;
};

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
  order: Pick<OrderRow, "deposit_due_amount" | "total_amount">,
  payments: Array<Pick<PaymentRow, "amount" | "payment_type" | "status">>,
): OrderPaymentSnapshot {
  let depositPaid = 0;
  let finalPaid = 0;
  let otherPaid = 0;
  let refundTotal = 0;
  let tipTotal = 0;

  payments.forEach((payment) => {
    if (payment.status === "paid") {
      if (payment.payment_type === "deposit") {
        depositPaid += payment.amount;
        return;
      }

      if (payment.payment_type === "balance" || payment.payment_type === "full") {
        finalPaid += payment.amount;
        return;
      }

      if (payment.payment_type === "tip") {
        tipTotal += Math.abs(payment.amount);
        return;
      }

      if (payment.payment_type === "refund" || payment.amount < 0) {
        refundTotal += Math.abs(payment.amount);
        return;
      }

      otherPaid += payment.amount;
      return;
    }

    if (payment.status === "refunded") {
      refundTotal += Math.abs(payment.amount);
    }
  });

  // Tips are tracked separately and do not reduce order balance due
  const totalPaid = depositPaid + finalPaid + otherPaid - refundTotal;
  const balanceDue = Math.max(order.total_amount - totalPaid, 0);

  let paymentStatus: Enums<"payment_status"> = "unpaid";
  let isPartialDeposit = false;

  if (refundTotal > 0 && totalPaid <= 0) {
    paymentStatus = "refunded";
  } else if (order.total_amount > 0 && totalPaid >= order.total_amount) {
    paymentStatus = "paid";
  } else if (totalPaid > 0) {
    if (order.deposit_due_amount > 0 && totalPaid + 1e-6 < order.deposit_due_amount) {
      paymentStatus = "unpaid";
      isPartialDeposit = true;
    } else {
      paymentStatus = "deposit-paid";
    }
  }

  return {
    balanceDue,
    depositPaid,
    finalPaid,
    isPartialDeposit,
    otherPaid,
    paymentStatus,
    refundTotal,
    tipTotal,
    totalPaid: Math.max(totalPaid, 0),
  };
}
