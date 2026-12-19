import { GoogleAnalyticsProvider } from "@/components/analytics/ga4-provider";
import { BackToTopButton } from "@/components/site/back-to-top-button";
import { PublicBookingNoticeBanner } from "@/components/site/public-booking-notice";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";
import { SiteRouteScrollRestoration } from "@/components/site/site-route-scroll-restoration";
import { getPublicSiteChromeData } from "@/lib/site/marketing";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const chrome = await getPublicSiteChromeData();
  const gaMeasurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();

  return (
    <div className="min-h-screen bg-ivory text-charcoal">
      <GoogleAnalyticsProvider measurementId={gaMeasurementId} />
      <a
        href="#site-main"
        className="sr-only absolute left-4 top-4 z-[60] rounded-full bg-charcoal px-4 py-2 text-sm font-medium text-ivory focus-visible:not-sr-only focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/50"
      >
        Skip to content
      </a>
      <SiteHeader
        brandName={chrome.site.name}
        primaryNavigation={chrome.primaryNavigation}
        secondaryNavigation={chrome.secondaryNavigation}
        tagline={chrome.site.tagline}
      />
      <SiteRouteScrollRestoration />
      {chrome.bookingNotice ? <PublicBookingNoticeBanner notice={chrome.bookingNotice} /> : null}
      <main id="site-main">{children}</main>
      <SiteFooter
        legalLinks={chrome.footerLegalLinks}
        navigation={[...chrome.primaryNavigation, ...chrome.secondaryNavigation].filter((item) => item.href !== "/")}
        site={chrome.site}
      />
      <BackToTopButton />
    </div>
  );
}
