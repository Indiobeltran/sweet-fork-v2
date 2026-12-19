import { ChevronRight, Sparkles } from "lucide-react";
import Link from "next/link";

// Entry point to the site assistant, shown on the Board and the Website screen.
export function ChangeMySiteLink() {
  return (
    <Link
      href="/admin/site-assistant"
      className="pass-card !rounded-[20px] mx-auto mb-4 flex min-h-16 max-w-2xl items-center gap-3 !p-4 text-[var(--ink-primary)]"
    >
      <Sparkles className="h-6 w-6 shrink-0 text-[var(--brand-gold-deep)]" aria-hidden="true" />
      <span className="flex-1">
        <span className="block text-base font-semibold">Change my site</span>
        <span className="block text-sm text-[var(--ink-secondary)]">Type what you want changed. You approve it first.</span>
      </span>
      <ChevronRight className="h-5 w-5 text-[var(--ink-muted)]" aria-hidden="true" />
    </Link>
  );
}
