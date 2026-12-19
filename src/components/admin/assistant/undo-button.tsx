"use client";

import { Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { ApplyResult } from "@/lib/assistant/types";

// One-tap undo for a change in a history list.
export function UndoButton({ id, undo }: Readonly<{ id: string; undo: (input: { id: string }) => Promise<ApplyResult> }>) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const [done, setDone] = useState(false);

  if (done && message) {
    return (
      <p role="status" className="text-base font-medium text-[var(--ink-secondary)]">
        {message}
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
    <button
      type="button"
      className="btn-soft min-h-12 gap-2 px-5 text-base"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await undo({ id });
          setMessage(result.message);
          setDone(result.ok);
          if (result.ok) router.refresh();
        })
      }
    >
      <Undo2 className="h-4 w-4" aria-hidden="true" />
      {isPending ? "Undoing…" : "Undo"}
    </button>
      {message ? (
        <p role="status" className="text-base font-medium text-[var(--brand-rose-deep)]">
          {message}
        </p>
      ) : null}
    </div>
  );
}
