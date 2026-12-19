import { InquiryCta } from "@/components/site/inquiry-cta";
import { PublicPageHero } from "@/components/site/public-page-hero";
import { getInquiryCtaBySlug } from "@/lib/site/cta";
import { getHowToOrderPageData } from "@/lib/site/marketing";
import { buildMetadata } from "@/lib/seo";

export async function generateMetadata() {
  return buildMetadata({
    title: "How to Order",
    description:
      "Learn how The Sweet Fork inquiry, quote, deposit, pickup, and delivery process works.",
    path: "/how-to-order",
  });
}

export default async function HowToOrderPage() {
  const defaultCta = getInquiryCtaBySlug();
  const page = await getHowToOrderPageData();

  return (
    <div>
      <PublicPageHero
        eyebrow={page.eyebrow}
        title={page.heading}
        description={page.body}
        accent={page.settings.accent}
        quoteNote={page.settings.quoteNote}
        cta={defaultCta}
      />
      <section className="section-shell space-y-4 py-16 md:py-20">
        {page.items.map((item) => (
          <article key={item.step} className="luxury-panel grid gap-4 rounded-[1.8rem] p-6 md:grid-cols-[auto_1fr_auto] md:items-start">
            <p className="font-serif text-5xl tracking-[-0.05em] text-gold">{item.step}</p>
            <div>
              <h2 className="text-xl font-medium text-charcoal">{item.title}</h2>
              <p className="mt-2 max-w-2xl text-sm leading-7 text-charcoal/68">{item.description}</p>
            </div>
            <p className="text-sm leading-7 text-charcoal/64">{item.detail}</p>
          </article>
        ))}
      </section>
      <InquiryCta
        title={page.settings.ctaTitle}
        description={page.settings.ctaDescription}
        showEyebrow={false}
        showSubtext={false}
        showUrgencyNote={false}
      />
    </div>
  );
}
