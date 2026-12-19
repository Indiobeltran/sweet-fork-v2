"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { trackAnalyticsEvent } from "@/lib/analytics/client";
import type { SiteShellData } from "@/lib/site/marketing";

type SiteFooterProps = {
  legalLinks: Array<{
    href: string;
    label: string;
  }>;
  navigation: Array<{
    href: string;
    label: string;
  }>;
  site: SiteShellData;
};

export function SiteFooter({ legalLinks, navigation, site }: Readonly<SiteFooterProps>) {
  const pathname = usePathname();
  const isInquiryWizardRoute =
    process.env.NEXT_PUBLIC_INQUIRY_WIZARD_V4 === "true" && pathname === "/start-order";

  if (isInquiryWizardRoute) {
    // The v4 inquiry wizard keeps customers focused on finishing their request: a slim legal strip
    // replaces the full footer, and on mobile it reserves room for the fixed Back/Continue bar so
    // nothing sits hidden underneath it.
    return (
      <footer className="border-t border-charcoal/8 bg-ivory pb-[calc(var(--v4-action-bar-height,calc(5.75rem+env(safe-area-inset-bottom)))+0.75rem)] pt-4 text-charcoal lg:pb-6 lg:pt-5">
        <div className="section-shell flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[13px] text-charcoal/68">
          <p>
            {site.name} · {site.location}
          </p>
          <nav aria-label="Legal" className="flex items-center gap-4">
            {legalLinks.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-full underline-offset-4 transition hover:text-charcoal hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    );
  }

  return (
    <footer className="border-t border-gold/12 bg-[linear-gradient(180deg,rgb(var(--color-charcoal)),rgba(44,36,27,0.96))] text-ivory">
      <div className="section-shell grid gap-10 py-14 md:grid-cols-[1.1fr_0.9fr] md:items-end">
        <div className="space-y-5">
          <Image
            src="/brand/logo-light.png"
            alt={site.name}
            width={1024}
            height={582}
            sizes="188px"
            className="h-auto w-[188px]"
          />
          <p className="max-w-xl text-sm leading-8 text-ivory/80">{site.description}</p>
          <div className="grid gap-2 text-sm text-ivory/84">
            <p className="font-semibold text-ivory">Quick question? Text or email me.</p>
            <p>{site.location}</p>
            <a
              href={`tel:${site.phone}`}
              onClick={() =>
                trackAnalyticsEvent("contact_method_clicked", {
                  contact_method: "phone",
                })
              }
              className="w-fit rounded-full transition hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
            >
              {site.phone}
            </a>
            <a
              href={`mailto:${site.email}`}
              onClick={() =>
                trackAnalyticsEvent("contact_method_clicked", {
                  contact_method: "email",
                })
              }
              className="w-fit rounded-full transition hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
            >
              {site.email}
            </a>
            <a
              href={site.instagramUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() =>
                trackAnalyticsEvent("contact_method_clicked", {
                  contact_method: "instagram",
                })
              }
              className="w-fit rounded-full transition hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
            >
              @{site.instagramHandle}
            </a>
          </div>
        </div>

        <div className="space-y-5 md:justify-self-end md:text-right">
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-1 md:justify-end">
            {[...navigation, ...legalLinks].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="inline-flex min-h-11 items-center rounded-full text-sm text-ivory/84 underline-offset-4 transition hover:text-ivory hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <p className="text-sm leading-7 text-ivory/66">
            Custom cakes and desserts for pickup in Centerville and local delivery across Northern Utah.
          </p>
        </div>
      </div>
    </footer>
  );
}
