"use client";

import { Check, Flag } from "lucide-react";
import { useState, useTransition } from "react";

import { reportCorrectionAction } from "@/app/admin/(protected)/decisions/actions";
import { cn } from "@/lib/utils";

const QUICK_REASONS = ["Wrong date", "Wrong price or payment", "Wrong status", "Wrong details"];

type CorrectionButtonProps = {
  inquiryId?: string | null;
  orderId?: string | null;
};

// Records a correction for Forky to review. It never changes the inquiry or order.
export function CorrectionButton({ inquiryId = null, orderId = null }: Readonly<CorrectionButtonProps>) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [isPending, startTransition] = useTransition();
  const panelId = `correction-${orderId ?? inquiryId}`;

  if (sent) {
    return (
      <p role="status" className="flex min-h-12 items-center gap-2 rounded-[14px] bg-[var(--brand-sage-soft)] px-4 text-base font-semibold text-[var(--brand-sage)]">
        <Check className="h-5 w-5" aria-hidden="true" />
        Thanks, Forky will check this.
      </p>
    );
  }

  return (
    <div className="w-full sm:w-auto">
      <button
        type="button"
        aria-controls={panelId}
        aria-expanded={open}
        className="btn-soft min-h-12 w-full gap-2 px-5 text-base sm:w-auto"
        onClick={() => setOpen((value) => !value)}
      >
        <Flag className="h-4 w-4" aria-hidden="true" />
        Something&apos;s wrong here
      </button>

      {open ? (
        <form
          id={panelId}
          className="mt-3 space-y-3 rounded-[18px] border border-[var(--hairline)] bg-[var(--bg-card)] p-4"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            startTransition(async () => {
              const result = await reportCorrectionAction({
                inquiryId,
                note: note.trim() || null,
                orderId,
                reason,
              });

              if (!result.ok) {
                setError(result.message);
                return;
              }

              setSent(true);
            });
          }}
        >
          <fieldset>
            <legend className="text-base font-semibold text-[var(--ink-primary)]">What looks wrong?</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {QUICK_REASONS.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={reason === item}
                  onClick={() => setReason(reason === item ? null : item)}
                  className={cn(
                    "min-h-12 rounded-[14px] border px-4 text-left text-base font-medium",
                    reason === item
                      ? "border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-card)]"
                      : "border-[var(--hairline)] text-[var(--ink-primary)]",
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor={`${panelId}-note`} className="text-sm font-medium text-[var(--ink-secondary)]">
              Note for Forky (optional)
            </label>
            <textarea
              id={`${panelId}-note`}
              className="field-input mt-1 min-h-20 w-full text-base"
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>

          {error ? (
            <p role="alert" className="text-base font-medium text-[var(--brand-rose-deep)]">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            className="btn-island min-h-12 w-full justify-center text-base"
            disabled={isPending || (!reason && note.trim().length === 0)}
          >
            Send to Forky
          </button>
        </form>
      ) : null}
    </div>
  );
}
