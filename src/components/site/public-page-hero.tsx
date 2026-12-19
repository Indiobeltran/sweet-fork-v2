import { Badge } from "@/components/ui/badge";
import { SitePrimaryCta } from "@/components/site/site-primary-cta";

type PublicPageHeroProps = {
  eyebrow: string;
  title: string;
  description: string;
  accent?: string;
  accentEyebrow?: string;
  quoteNote?: string | null;
  cta?: {
    href: string;
    label: string;
    subtext?: string;
  };
};

export function PublicPageHero({
  eyebrow,
  title,
  description,
  accent = "Every order is baked from scratch and quoted for your date.",
  accentEyebrow = "Made to order",
  quoteNote = "Every order is quoted around the date, guest count, design, and pickup or delivery.",
  cta,
}: PublicPageHeroProps) {
  return (
    <section className="relative overflow-hidden border-b border-charcoal/8 bg-paper">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/35 to-transparent" />
      <div className="mx-auto grid max-w-7xl gap-8 px-5 py-10 sm:px-8 sm:py-12 md:py-18 lg:grid-cols-[1.08fr_0.92fr] lg:items-end lg:gap-16 lg:py-20">
        <div className="space-y-6 section-reveal">
          <Badge>{eyebrow}</Badge>
          <div className="space-y-5">
            <h1 className="max-w-4xl text-balance font-serif text-4xl leading-[0.98] tracking-[-0.035em] text-charcoal sm:text-5xl lg:text-7xl lg:tracking-[-0.05em]">
              {title}
            </h1>
            <p className="max-w-2xl text-base leading-8 text-charcoal/76 sm:text-lg">{description}</p>
          </div>
          {cta ? (
            <SitePrimaryCta href={cta.href} label={cta.label} subtext={cta.subtext} inquiryLocation="page_hero" />
          ) : null}
        </div>
        <div className="luxury-panel section-reveal p-7 sm:p-8">
          <p className="eyebrow-label">{accentEyebrow}</p>
          <p className="mt-4 font-serif text-3xl leading-tight tracking-[-0.04em] text-charcoal sm:text-[2.4rem]">
            {accent}
          </p>
          <div className="mt-8 h-px w-full bg-gradient-to-r from-gold/35 via-charcoal/10 to-transparent" />
          {quoteNote ? (
            <p className="mt-6 text-sm leading-7 text-charcoal/70">
              {quoteNote}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
