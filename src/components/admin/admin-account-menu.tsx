"use client";

import Link from "next/link";
import { ChevronDown, ExternalLink, LogOut, MessageSquareHeart } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { signOutAdmin } from "@/app/admin/actions";
import { getFeedbackHref } from "@/lib/admin/navigation";
import { cn, toTitleCase } from "@/lib/utils";

type AdminAccountMenuProps = {
  admin: {
    email: string;
    fullName: string;
    role: string;
  };
};

function getAdminInitials(value: string) {
  const tokens = value
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return "SF";
  }

  return tokens
    .slice(0, 2)
    .map((token) => token.charAt(0))
    .join("")
    .toUpperCase();
}

export function AdminAccountMenu({ admin }: Readonly<AdminAccountMenuProps>) {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const identity = admin.fullName || admin.email;
  const roleLabel = toTitleCase(admin.role);
  const initials = getAdminInitials(identity);

  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isOpen]);

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={isOpen ? "Close account menu" : "Open account menu"}
        onClick={() => setIsOpen((currentValue) => !currentValue)}
        className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[var(--bg-card)] p-1 text-left transition active:scale-[0.97] sm:pr-2.5"
      >
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ink-primary)] text-[11px] font-semibold tracking-[0.04em] text-[var(--bg-canvas)]">
          {initials}
        </span>

        <span className="hidden max-w-[6.5rem] truncate text-[13px] font-medium text-[var(--ink-primary)] lg:block">
          {admin.fullName || "Account"}
        </span>

        <ChevronDown
          aria-hidden="true"
          strokeWidth={1.75}
          className={cn(
            "hidden h-3.5 w-3.5 text-[var(--ink-muted)] transition sm:block",
            isOpen && "rotate-180",
          )}
        />
      </button>

      {isOpen ? (
        <>
          <button
            type="button"
            aria-label="Close account menu"
            className="fixed inset-0 z-[60] cursor-default bg-transparent"
            onClick={() => setIsOpen(false)}
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-label="Account menu"
            className="pass-card absolute right-0 top-[calc(100%+0.55rem)] z-[70] w-[17.5rem] max-w-[calc(100vw-1.5rem)] !rounded-[20px] !p-4 shadow-[var(--shadow-elevated)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold text-[var(--ink-primary)]">
                  {identity}
                </p>
                <p className="mt-0.5 truncate text-[13px] text-[var(--ink-secondary)]">
                  {admin.email}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[var(--brand-gold-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--brand-gold-deep)]">
                {roleLabel}
              </span>
            </div>

            <div className="mt-4 grid gap-2 border-t border-[var(--hairline)] pt-3.5">
              <Link
                href={getFeedbackHref(pathname)}
                onClick={() => setIsOpen(false)}
                className="btn-soft w-full justify-between !px-3.5"
              >
                <span>Send feedback</span>
                <MessageSquareHeart aria-hidden="true" className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.75} />
              </Link>

              <Link
                href="/"
                onClick={() => setIsOpen(false)}
                className="btn-soft w-full justify-between !px-3.5"
              >
                <span>View public website</span>
                <ExternalLink aria-hidden="true" className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.75} />
              </Link>

              <form action={signOutAdmin}>
                <button type="submit" className="btn-soft w-full justify-between !px-3.5 text-[var(--brand-rose-deep)]">
                  <span>Sign out</span>
                  <LogOut aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </form>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
