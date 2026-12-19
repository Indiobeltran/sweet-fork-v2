"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type StudioDockNavItem = {
  badge?: number;
  href: string;
  icon: ReactNode;
  isActive?: boolean;
  label: string;
};

type MobileBottomNavProps = {
  items: StudioDockNavItem[];
  onNavigate?: (href: string) => void;
  pendingHref?: string | null;
};

const NATIVE_PICKER_SELECTOR =
  'select, input[type="date"], input[type="time"], input[type="datetime-local"], input[type="month"], input[type="week"], input[type="file"]';

function isPickerTriggerElement(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && target.matches(NATIVE_PICKER_SELECTOR);
}

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function MobileBottomNav({
  items,
  onNavigate,
  pendingHref = null,
}: Readonly<MobileBottomNavProps>) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isSuppressedForNativePicker, setIsSuppressedForNativePicker] = useState(false);

  useEffect(() => {
    setIsSuppressedForNativePicker(false);
  }, [pathname, searchParams]);

  useEffect(() => {
    if (!isSuppressedForNativePicker) {
      return;
    }

    const fallbackInterval = setInterval(() => {
      if (!isPickerTriggerElement(document.activeElement)) {
        setIsSuppressedForNativePicker(false);
      }
    }, 1000);

    return () => clearInterval(fallbackInterval);
  }, [isSuppressedForNativePicker]);

  useEffect(() => {
    const isMobileViewport = () => window.matchMedia("(max-width: 767px)").matches;

    const syncSuppressedState = () => {
      if (!isMobileViewport()) {
        setIsSuppressedForNativePicker(false);
        return;
      }

      setIsSuppressedForNativePicker(isPickerTriggerElement(document.activeElement));
    };

    const handlePointerStart = (event: Event) => {
      if (!isMobileViewport()) {
        return;
      }

      const target = event.target;
      if (
        isPickerTriggerElement(target) ||
        (target instanceof Element && target.closest(NATIVE_PICKER_SELECTOR))
      ) {
        setIsSuppressedForNativePicker(true);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isMobileViewport()) {
        return;
      }

      const target = event.target;
      if (
        isPickerTriggerElement(target) ||
        (target instanceof Element && target.closest(NATIVE_PICKER_SELECTOR))
      ) {
        setIsSuppressedForNativePicker(true);
      }
    };

    const handleDeferredSync = () => {
      window.requestAnimationFrame(syncSuppressedState);
    };

    document.addEventListener("pointerdown", handlePointerStart, true);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleDeferredSync);
    document.addEventListener("change", handleDeferredSync, true);
    document.addEventListener("visibilitychange", handleDeferredSync);
    window.addEventListener("focus", handleDeferredSync);

    return () => {
      document.removeEventListener("pointerdown", handlePointerStart, true);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleDeferredSync);
      document.removeEventListener("change", handleDeferredSync, true);
      document.removeEventListener("visibilitychange", handleDeferredSync);
      window.removeEventListener("focus", handleDeferredSync);
    };
  }, []);

  const handleDockItemClick = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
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
    <div
      aria-hidden={isSuppressedForNativePicker ? "true" : undefined}
      data-suppressed={isSuppressedForNativePicker ? "true" : undefined}
      className="floating-dock-wrap"
    >
      <nav aria-label="Studio workspace navigation" className="floating-dock">
        {items.map((item) => {
          const isPending = pendingHref === item.href;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-busy={isPending ? "true" : undefined}
              aria-current={item.isActive ? "page" : undefined}
              aria-label={item.badge ? `${item.label}, ${item.badge} open` : undefined}
              className={cn("dock-item", isPending && "ring-2 ring-[var(--brand-gold)]/55")}
              onClick={(event) => handleDockItemClick(event, item.href)}
            >
              <span
                aria-hidden="true"
                className="flex h-[1.125rem] w-[1.125rem] shrink-0 items-center justify-center"
              >
                {item.icon}
              </span>
              {item.badge ? (
                <span aria-hidden="true" className="dock-badge">
                  {item.badge > 9 ? "9+" : item.badge}
                </span>
              ) : null}
              <span className="truncate">{isPending ? "Opening" : item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
