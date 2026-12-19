"use client";

import { useRef, useState, useTransition } from "react";

import { fillOrderFromMessageAction } from "@/app/admin/(protected)/orders/new/fill-from-message-action";
import type { OrderPrefill } from "@/lib/admin/order-from-message";

/**
 * Sits inside the Quick add <form>. Its textarea has no name, so the pasted text is never submitted;
 * it only writes suggested values into the form's own fields for Melissa to check.
 */
export function FillFromMessage() {
  const rootRef = useRef<HTMLDetailsElement>(null);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const fill = () => {
    setStatus(null);
    startTransition(async () => {
      const result = await fillOrderFromMessageAction({ message });
      if (!result.ok) {
        setStatus({ tone: "warn", text: result.message });
        return;
      }

      const form = rootRef.current?.closest("form");
      const filled: string[] = [];
      for (const [name, value] of Object.entries(result.prefill) as Array<[keyof OrderPrefill, string]>) {
        const field = form?.elements.namedItem(name);
        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
          field.value = value;
          filled.push(name);
        }
      }
      setStatus({
        tone: "ok",
        text: `Filled ${filled.length} ${filled.length === 1 ? "field" : "fields"}. Check them below. Nothing is saved until you tap Quick add order.`,
      });
    });
  };

  return (
    <details ref={rootRef} className="rounded-[16px] border border-[var(--hairline)] bg-[var(--bg-inset)] p-3 lg:col-span-2">
      <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-[var(--ink-primary)]">
        ✨ Fill from a message
      </summary>
      <div className="mt-2 grid gap-3">
        <label htmlFor="fill-from-message" className="text-sm text-[var(--ink-secondary)]">
          Paste the customer&apos;s text or DM. I&apos;ll fill in what they said. Prices are only filled if they wrote one.
        </label>
        <textarea
          id="fill-from-message"
          className="field-input"
          rows={4}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Hi! Could I get a 6-inch lemon cake for pickup Saturday?"
        />
        <button
          type="button"
          className="btn-island justify-center"
          disabled={isPending || message.trim().length < 10}
          onClick={fill}
        >
          {isPending ? "Reading it… about 10 seconds" : "Fill the form"}
        </button>
        {status ? (
          <p role="status" className={status.tone === "ok" ? "text-sm text-[var(--ink-secondary)]" : "text-sm font-medium text-[var(--brand-rose-deep)]"}>
            {status.text}
          </p>
        ) : null}
      </div>
    </details>
  );
}
