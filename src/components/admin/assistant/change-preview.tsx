import type { PreviewChange } from "@/lib/assistant/types";

// Before/after list shared by every assistant. Old text is struck through, new text is bold.
export function ChangePreview({ changes }: Readonly<{ changes: PreviewChange[] }>) {
  return (
    <ul className="space-y-3">
      {changes.map((change) => (
        <li key={`${change.page ?? ""}${change.label}`} className="rounded-[16px] border border-[var(--hairline)] bg-[var(--bg-inset)] p-4">
          <p className="text-sm font-medium text-[var(--ink-muted)]">
            {change.page ? `${change.page} · ` : ""}
            {change.label}
          </p>
          <p className="mt-2 text-base text-[var(--ink-muted)] line-through decoration-[var(--brand-rose-deep)]/60">
            <span className="sr-only">Before: </span>
            {change.before || "(empty)"}
          </p>
          <p className="mt-1 text-base font-semibold text-[var(--ink-primary)]">
            <span className="sr-only">After: </span>
            {change.after}
          </p>
        </li>
      ))}
    </ul>
  );
}
