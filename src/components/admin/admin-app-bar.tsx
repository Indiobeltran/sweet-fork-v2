"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronLeft, Moon, Plus, Sun } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import type { MouseEvent, ReactNode } from "react";

import { ADMIN_HOME_HREF } from "@/lib/admin/navigation";

export type StudioThemeMode = "light" | "dark";

type AdminAppBarProps = {
  accountMenu: ReactNode;
  backHref?: string;
  brandHref?: string;
  onNavigate?: (href: string) => void;
  onToggleTheme?: () => void;
  quickAction?: ReactNode;
  secondaryContent?: ReactNode;
  theme?: StudioThemeMode;
  title: string;
};

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function AdminAppBar({
  accountMenu,
  backHref,
  brandHref = ADMIN_HOME_HREF,
  onNavigate,
  onToggleTheme,
  quickAction,
  secondaryContent,
  theme = "light",
  title,
}: Readonly<AdminAppBarProps>) {
  const pathname = usePathname();
  const router = useRouter();

  const handleTransitionLink = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!isPlainLeftClick(event)) {
      return;
    }

    if (pathname === href) {
      event.preventDefault();
      return;
    }

    onNavigate?.(href);

    if (
      typeof document !== "undefined" &&
      "startViewTransition" in document &&
      typeof document.startViewTransition === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      event.preventDefault();
      document.startViewTransition(() => {
        router.push(href);
      });
    }
  };

  return (
    <header className="studio-top-chrome">
      <div className="section-shell">
        <div className="flex min-h-[3.5rem] items-center justify-between gap-2 py-2 sm:min-h-[3.875rem] sm:gap-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <Link
              href={brandHref}
              aria-label="Sweet Fork Studio — Go to Board"
              onClick={(event) => handleTransitionLink(event, brandHref)}
              className="inline-flex shrink-0 items-center gap-2.5 rounded-[13px] p-0.5 transition active:scale-[0.97]"
            >
              <span className="studio-squircle">
                <Image
                  src="/brand/mark-gold.png"
                  alt=""
                  width={160}
                  height={134}
                  sizes="24px"
                  className="h-[21px] w-auto object-contain"
                  priority
                />
              </span>

              <span className="hidden items-center md:inline-flex">
                <Image
                  src="/brand/logo-dark.png"
                  alt="The Sweet Fork"
                  width={1024}
                  height={582}
                  sizes="92px"
                  className="studio-wordmark-light h-auto w-[88px] object-contain"
                  priority
                />
                <Image
                  src="/brand/logo-light.png"
                  alt="The Sweet Fork"
                  width={1024}
                  height={582}
                  sizes="92px"
                  className="studio-wordmark-dark h-auto w-[88px] object-contain"
                  priority
                />
              </span>
            </Link>

            {backHref ? (
              <Link
                href={backHref}
                aria-label="Back"
                onClick={(event) => handleTransitionLink(event, backHref)}
                className="btn-soft !h-11 !w-11 !min-h-0 shrink-0 !p-0"
              >
                <ChevronLeft aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
              </Link>
            ) : (
              <span
                aria-hidden="true"
                className="hidden h-5 w-px shrink-0 bg-[var(--hairline)] sm:block"
              />
            )}

            <h1
              id="admin-view-heading"
              tabIndex={-1}
              className="truncate text-[1.0625rem] font-semibold tracking-[-0.02em] text-[var(--ink-primary)] outline-none sm:text-[1.1875rem]"
            >
              {title}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {onToggleTheme ? (
              <button
                type="button"
                aria-label={
                  theme === "dark"
                    ? "Switch to Porcelain Light mode"
                    : "Switch to Velvet Espresso dark mode"
                }
                aria-pressed={theme === "dark"}
                title={theme === "dark" ? "Porcelain Light" : "Velvet Espresso"}
                onClick={onToggleTheme}
                className="btn-soft !h-11 !w-11 !min-h-0 !p-0"
              >
                {theme === "dark" ? (
                  <Sun aria-hidden="true" className="h-[1.05rem] w-[1.05rem]" strokeWidth={1.75} />
                ) : (
                  <Moon aria-hidden="true" className="h-[1.05rem] w-[1.05rem]" strokeWidth={1.75} />
                )}
              </button>
            ) : null}

            {quickAction !== undefined ? (
              <div className="shrink-0">{quickAction}</div>
            ) : pathname === "/admin/orders/new" ? null : (
              <Link
                href="/admin/orders/new"
                onClick={(event) => handleTransitionLink(event, "/admin/orders/new")}
                className="btn-island"
              >
                <span className="btn-island-circle" aria-hidden="true">
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.25} />
                </span>
                <span>New Order</span>
              </Link>
            )}

            {accountMenu}
          </div>
        </div>

        {secondaryContent ? (
          <div className="border-t border-[var(--hairline)] py-2">{secondaryContent}</div>
        ) : null}
      </div>
    </header>
  );
}
