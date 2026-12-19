"use client";

import { CalendarDays, Columns3, Image as ImageIcon, MessageCircleQuestion, Users } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { AdminAppBar, type StudioThemeMode } from "@/components/admin/admin-app-bar";
import { MobileBottomNav } from "@/components/admin/mobile-bottom-nav";
import {
  ADMIN_DECISIONS_HREF,
  ADMIN_HOME_HREF,
  ADMIN_PRIMARY_NAV_ITEMS,
  getAdminPageMeta,
  type AdminPrimaryNavKey,
} from "@/lib/admin/navigation";

const STUDIO_THEME_STORAGE_KEY = "sf-studio-theme";

type AdminShellChromeProps = {
  accountMenu: ReactNode;
  children: ReactNode;
  openDecisionCount?: number;
  quickAction?: ReactNode;
};

const PRIMARY_ICON_BY_KEY: Record<AdminPrimaryNavKey, typeof Columns3> = {
  board: Columns3,
  calendar: CalendarDays,
  website: ImageIcon,
  studio: Users,
};

function applyThemeToStudioRoot(nextTheme: StudioThemeMode) {
  const root =
    document.getElementById("sf-studio-root") ?? document.querySelector(".studio-root");

  if (root) {
    root.setAttribute("data-studio-theme", nextTheme);
  }
}

export function AdminShellChrome({
  accountMenu,
  children,
  openDecisionCount = 0,
  quickAction,
}: Readonly<AdminShellChromeProps>) {
  const pathname = usePathname() ?? ADMIN_HOME_HREF;
  const searchParams = useSearchParams();
  const pageMeta = getAdminPageMeta(pathname);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [studioTheme, setStudioTheme] = useState<StudioThemeMode>("light");

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STUDIO_THEME_STORAGE_KEY);
      if (stored === "dark" || stored === "light") {
        setStudioTheme(stored);
        applyThemeToStudioRoot(stored);
      }
    } catch {
      // Ignore storage access errors in private browsing contexts.
    }
  }, []);

  useEffect(() => {
    setPendingHref(null);
  }, [pathname, searchParams]);

  useEffect(() => {
    if (!pendingHref) {
      return;
    }

    const timeoutId = window.setTimeout(() => setPendingHref(null), 8000);
    return () => window.clearTimeout(timeoutId);
  }, [pendingHref]);

  const handleNavigationIntent = useCallback(
    (href: string) => {
      if (href !== pathname) {
        setPendingHref(href);
      }
    },
    [pathname],
  );

  const handleToggleTheme = useCallback(() => {
    const nextTheme: StudioThemeMode = studioTheme === "dark" ? "light" : "dark";

    const commitTheme = () => {
      setStudioTheme(nextTheme);
      applyThemeToStudioRoot(nextTheme);
      try {
        window.localStorage.setItem(STUDIO_THEME_STORAGE_KEY, nextTheme);
      } catch {
        // Ignore storage write errors.
      }
    };

    if (
      typeof document !== "undefined" &&
      "startViewTransition" in document &&
      typeof document.startViewTransition === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      document.startViewTransition(() => {
        commitTheme();
      });
      return;
    }

    commitTheme();
  }, [studioTheme]);

  const isRoutePending = pendingHref !== null;

  useEffect(() => {
    if (!isRoutePending) {
      return;
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPendingHref(null);
      }
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isRoutePending]);

  return (
    <div className="min-h-[100dvh] overflow-x-clip pb-[calc(env(safe-area-inset-bottom,0px)+5.75rem)]">
      <a
        href="#admin-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-full focus:border focus:border-[var(--hairline)] focus:bg-[var(--bg-card)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--ink-primary)]"
      >
        Skip to content
      </a>

      {isRoutePending ? (
        <div
          aria-live="polite"
          aria-label="Loading admin page"
          className="fixed inset-x-0 top-0 z-[80] h-0.5 overflow-hidden bg-[var(--brand-gold-soft)]"
        >
          <div className="h-full w-1/2 animate-pulse rounded-r-full bg-[var(--brand-gold)]" />
        </div>
      ) : null}

      <AdminAppBar
        accountMenu={accountMenu}
        backHref={pageMeta.backHref}
        onNavigate={handleNavigationIntent}
        onToggleTheme={handleToggleTheme}
        quickAction={quickAction}
        theme={studioTheme}
        title={pageMeta.title}
      />

      <main id="admin-main" className="section-shell pt-4 sm:pt-6">
        {children}
      </main>

      <MobileBottomNav
        items={[
          ...ADMIN_PRIMARY_NAV_ITEMS.map((item) => {
            const Icon = PRIMARY_ICON_BY_KEY[item.key];
            const isPending = pendingHref === item.href;

            return {
              href: item.href,
              icon: <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.75} />,
              isActive: pageMeta.activePrimaryKey === item.key && pageMeta.key !== "decisions",
              label: isPending ? "Opening" : item.label,
            };
          }),
          {
            badge: openDecisionCount,
            href: ADMIN_DECISIONS_HREF,
            icon: <MessageCircleQuestion className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.75} />,
            isActive: pageMeta.key === "decisions",
            label: pendingHref === ADMIN_DECISIONS_HREF ? "Opening" : "Decisions",
          },
        ]}
        onNavigate={handleNavigationIntent}
        pendingHref={pendingHref}
      />
    </div>
  );
}
