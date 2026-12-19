"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";

import { InquiryCtaLink } from "@/components/site/inquiry-cta-link";
import { defaultInquiryCta } from "@/lib/site/cta";
import { cn } from "@/lib/utils";

type SiteHeaderProps = {
  brandName: string;
  primaryNavigation: Array<{
    href: string;
    label: string;
  }>;
  secondaryNavigation: Array<{
    href: string;
    label: string;
  }>;
  tagline: string;
};

function NavLink({
  href,
  label,
  pathname,
  compact = false,
  onClick,
}: {
  href: string;
  label: string;
  pathname: string;
  compact?: boolean;
  onClick?: () => void;
}) {
  const isActive = pathname === href;

  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "rounded-full transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50",
        compact
          ? isActive
            ? "bg-charcoal text-ivory px-3 py-2 text-[13px] shadow-soft"
            : "px-3 py-2 text-[13px] text-charcoal/68 hover:bg-charcoal/5 hover:text-charcoal"
          : isActive
            ? "bg-charcoal text-ivory px-4 py-2.5 text-sm shadow-soft"
            : "px-4 py-2.5 text-sm text-charcoal/74 hover:bg-charcoal/5 hover:text-charcoal",
      )}
      onClick={onClick}
    >
      {label}
    </Link>
  );
}

export function SiteHeader({
  brandName,
  primaryNavigation,
  secondaryNavigation,
  tagline,
}: Readonly<SiteHeaderProps>) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [compact, setCompact] = useState(false);
  const pathname = usePathname();
  const hideInquiryCta =
    process.env.NEXT_PUBLIC_INQUIRY_WIZARD_V4 === "true" &&
    pathname === "/start-order";
  // On the v4 inquiry wizard the desktop utility row slides away after scrolling, so the form
  // keeps more of the screen. It uses a transform, so page content never shifts.
  const compactOnScroll = hideInquiryCta;

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;

    if (open) {
      document.body.style.overflow = "hidden";
    }

    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [open]);

  useEffect(() => {
    const handleScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 10);
      if (!compactOnScroll) {
        setCompact(false);
        return;
      }
      // Hysteresis keeps the header from flickering near the threshold.
      setCompact((current) => (current ? y > 20 : y > 120));
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [compactOnScroll]);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 border-b border-[#786446]/14 bg-ivory transition-[box-shadow,transform] duration-200",
        compact && "lg:-translate-y-11",
        scrolled
          ? "shadow-[0_8px_24px_rgba(40,32,20,0.08)]"
          : "shadow-[0_1px_0_rgba(255,255,255,0.72)]",
      )}
    >
      <div className="hidden border-b border-charcoal/6 lg:block">
        <div className="section-shell flex h-11 items-center justify-between gap-6">
          <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/52">{tagline}</p>
          <nav className="flex items-center gap-1">
            {secondaryNavigation.map((item) => (
              <NavLink
                key={item.href}
                href={item.href}
                label={item.label}
                pathname={pathname}
                compact
              />
            ))}
          </nav>
        </div>
      </div>

      <div className="section-shell flex h-[4.7rem] items-center justify-between gap-4">
        <Link
          href="/"
          className="inline-flex min-w-0 items-center gap-3 rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
        >
          <Image
            src="/brand/logo-dark.png"
            alt={brandName}
            width={1024}
            height={582}
            priority
            sizes="(max-width: 640px) 130px, 148px"
            className="h-auto w-[130px] shrink-0 sm:w-[148px]"
          />
        </Link>

        <nav className="hidden items-center rounded-full border border-charcoal/7 bg-white/76 p-1 shadow-[0_12px_36px_rgba(44,36,27,0.055)] lg:flex">
          {primaryNavigation
            .filter((item) => item.href !== "/")
            .map((item) => (
              <NavLink key={item.href} href={item.href} label={item.label} pathname={pathname} />
            ))}
        </nav>

        <div className="hidden items-center gap-3 lg:flex">
          {hideInquiryCta ? (
            <span aria-hidden="true" className="block w-[148px]" />
          ) : (
            <InquiryCtaLink
              href={defaultInquiryCta.href}
              ctaLocation="header_desktop"
              aria-current={pathname === defaultInquiryCta.href ? "page" : undefined}
              className="inline-flex h-12 items-center justify-center rounded-full bg-charcoal px-5 text-sm font-semibold tracking-[0.02em] text-ivory shadow-[0_16px_34px_rgba(44,36,27,0.16)] transition duration-200 hover:-translate-y-0.5 hover:bg-charcoal/92"
            >
              {defaultInquiryCta.label}
            </InquiryCtaLink>
          )}
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          {!hideInquiryCta ? (
            <InquiryCtaLink
              href={defaultInquiryCta.href}
              ctaLocation="header_mobile"
              aria-current={pathname === defaultInquiryCta.href ? "page" : undefined}
              className="inline-flex h-10 items-center justify-center rounded-full border border-charcoal/16 bg-white px-4 text-sm font-medium text-charcoal transition hover:border-charcoal/28 hover:bg-white/95"
            >
              Request a Quote
            </InquiryCtaLink>
          ) : null}
          <button
            type="button"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-charcoal/16 bg-white text-charcoal transition hover:border-charcoal/28 hover:bg-white/95"
            onClick={() => setOpen((current) => !current)}
            aria-expanded={open}
            aria-controls="mobile-site-navigation"
            aria-label={open ? "Close navigation" : "Open navigation"}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      <div
        id="mobile-site-navigation"
        aria-hidden={!open}
        inert={!open ? true : undefined}
        className={cn(
          "grid max-h-[calc(100svh-4.7rem)] overflow-hidden border-t border-charcoal/8 bg-ivory shadow-[0_18px_50px_rgba(44,36,27,0.08)] transition-[grid-template-rows] duration-300 lg:hidden",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <div className="section-shell pb-6 pt-5">
            <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/52">{tagline}</p>

            <div className="mt-6">
              <p className="eyebrow-label">Shop by category</p>
              <nav className="mt-3 grid gap-2">
                {primaryNavigation.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={pathname === item.href ? "page" : undefined}
                    className={cn(
                      "rounded-[1.35rem] px-4 py-3 text-sm font-medium transition",
                      pathname === item.href
                        ? "bg-charcoal text-ivory shadow-soft"
                        : "bg-white/88 text-charcoal hover:bg-white",
                    )}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            </div>

            <div className="mt-6">
              <p className="eyebrow-label">Explore</p>
              <nav className="mt-3 grid gap-2">
                {secondaryNavigation.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={pathname === item.href ? "page" : undefined}
                    className={cn(
                      "rounded-[1.2rem] px-4 py-3 text-sm transition",
                      pathname === item.href
                        ? "bg-charcoal text-ivory shadow-soft"
                        : "text-charcoal/74 hover:bg-white/88 hover:text-charcoal",
                    )}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            </div>

            {!hideInquiryCta ? (
              <InquiryCtaLink
                href={defaultInquiryCta.href}
                ctaLocation="header_mobile_menu"
                className="mt-6 inline-flex min-h-14 w-full items-center justify-center rounded-full bg-charcoal px-5 py-4 text-center text-sm font-semibold tracking-[0.02em] text-ivory shadow-soft transition duration-200 active:scale-[0.985]"
                onClick={() => setOpen(false)}
              >
                {defaultInquiryCta.label}
              </InquiryCtaLink>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
