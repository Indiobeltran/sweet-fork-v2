"use client";

import { CheckCircle2, RotateCcw } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import {
  markOrderCompletedQuickAction,
  markOrderPaidQuickAction,
  undoMarkOrderCompletedQuickAction,
  undoMarkOrderPaidQuickAction,
} from "@/app/admin/(protected)/orders/actions";
import { getBusinessDateKey } from "@/lib/business-time";
import type { Enums } from "@/types/supabase.generated";

// Exact cents: this label states the amount that will be recorded.
const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-US", { currency: "USD", maximumFractionDigits: 2, style: "currency" }).format(value);

type UndoPayload =
  | {
      orderId: string;
      paymentId: string;
      type: "payment";
    }
  | {
      completedAt: string | null;
      orderId: string;
      previousStatus: Enums<"order_status">;
      type: "status";
    };

type NoticeState = {
  message: string;
  undo?: UndoPayload;
};

type OrderQuickActionsProps = {
  balanceDue: number;
  orderId: string;
  status: Enums<"order_status">;
};

export function OrderQuickActions({
  balanceDue,
  orderId,
  status,
}: Readonly<OrderQuickActionsProps>) {
  const [showPaidPicker, setShowPaidPicker] = useState(false);
  const [paidMethod, setPaidMethod] = useState<Enums<"payment_method">>("card");
  const [paidDate, setPaidDate] = useState(() => getBusinessDateKey());
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [isPending, startTransition] = useTransition();
  const canMarkCompleted = status !== "completed" && status !== "cancelled";
  const canMarkPaid = balanceDue > 0;

  useEffect(() => {
    if (!notice) {
      return;
    }

    const timeoutId = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timeoutId);
  }, [notice]);

  function runAction(action: "paid" | "completed") {
    startTransition(async () => {
      const result =
        action === "paid"
          ? await markOrderPaidQuickAction({
              method: paidMethod,
              orderId,
              paidDate,
            })
          : await markOrderCompletedQuickAction({ orderId });

      const message =
        result.ok && action === "completed" && balanceDue > 0
          ? `${result.message} Still ${formatCurrency(balanceDue)} due.`
          : result.message;
      setNotice(result.ok ? { message, undo: result.undo } : { message });
      setShowPaidPicker(false);
    });
  }

  function undoAction(undo: UndoPayload) {
    startTransition(async () => {
      const result =
        undo.type === "payment"
          ? await undoMarkOrderPaidQuickAction({
              orderId: undo.orderId,
              paymentId: undo.paymentId,
            })
          : await undoMarkOrderCompletedQuickAction({
              completedAt: undo.completedAt,
              orderId: undo.orderId,
              previousStatus: undo.previousStatus,
            });

      setNotice({ message: result.message });
    });
  }

  if (!canMarkPaid && !canMarkCompleted && !notice) {
    return null;
  }

  return (
    <div className="space-y-2">
      {canMarkPaid || canMarkCompleted ? (
        <div className="grid grid-cols-2 gap-2">
          {canMarkPaid ? (
            <button
              type="button"
              disabled={isPending}
              aria-expanded={showPaidPicker}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-charcoal/15 bg-ivory/80 px-3 text-sm font-medium text-charcoal transition hover:border-charcoal/40 hover:bg-white disabled:opacity-50"
              onClick={() => setShowPaidPicker((current) => !current)}
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-700" />
              Mark paid
            </button>
          ) : null}
          {canMarkCompleted ? (
            <button
              type="button"
              disabled={isPending}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-charcoal/15 bg-ivory/80 px-3 text-sm font-medium text-charcoal transition hover:border-charcoal/40 hover:bg-white disabled:opacity-50"
              onClick={() => runAction("completed")}
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-charcoal/64" />
              Mark completed
            </button>
          ) : null}
        </div>
      ) : null}

      {showPaidPicker ? (
        <div className="rounded-[1.25rem] border border-charcoal/10 bg-ivory p-2.5">
          <div className="space-y-2.5 p-1">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-charcoal/60">
              Record payment
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-charcoal/70" htmlFor={`paid-method-${orderId}`}>
                Method
              </label>
              <select
                id={`paid-method-${orderId}`}
                value={paidMethod}
                onChange={(e) => setPaidMethod(e.target.value as Enums<"payment_method">)}
                className="w-full rounded-xl border border-charcoal/15 bg-white px-2.5 py-2.5 text-base text-charcoal"
              >
                <option value="card">Square card</option>
                <option value="cash">Cash</option>
                <option value="venmo">Venmo</option>
                <option value="check">Check</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-charcoal/70" htmlFor={`paid-date-${orderId}`}>
                Paid date
              </label>
              <input
                id={`paid-date-${orderId}`}
                type="date"
                value={paidDate}
                onChange={(e) => setPaidDate(e.target.value)}
                className="w-full rounded-xl border border-charcoal/15 bg-white px-2.5 py-2.5 text-base text-charcoal"
              />
            </div>
            <p className="text-sm text-charcoal/70">Records the full balance.</p>
            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setShowPaidPicker(false)}
                className="min-h-11 rounded-full px-4 text-sm font-medium text-charcoal/70 hover:bg-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => runAction("paid")}
                className="min-h-11 rounded-full bg-charcoal px-4 text-sm font-semibold text-ivory disabled:opacity-50"
              >
                {isPending ? "Saving…" : `Confirm ${formatCurrency(balanceDue)} paid`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="fixed inset-x-3 bottom-24 z-50 mx-auto flex max-w-sm items-center justify-between gap-3 rounded-[1.1rem] border border-charcoal/10 bg-charcoal px-4 py-3 text-sm text-ivory shadow-[0_18px_45px_rgba(53,37,29,0.22)]"
        >
          <span>{notice.message}</span>
          {notice.undo ? (
            <button
              type="button"
              disabled={isPending}
              className="inline-flex min-h-11 items-center gap-1 rounded-full bg-white/12 px-4 text-sm font-semibold text-ivory transition hover:bg-white/18"
              onClick={() => notice.undo && undoAction(notice.undo)}
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
