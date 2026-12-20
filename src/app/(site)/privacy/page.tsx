import { PublicPageHero } from "@/components/site/public-page-hero";
import { privacySections } from "@/lib/content/site-content";
import { buildMetadata } from "@/lib/seo";

export async function generateMetadata() {
  return buildMetadata({
    title: "Privacy",
    description:
      "Privacy overview for inquiry submissions, URL-only inspiration references, and order records at The Sweet Fork.",
    path: "/privacy",
  });
}

// Shown only where "Describe your order" is switched on for the deploy (deploy previews today), so the
// live privacy page does not describe a feature the live site does not offer.
// Checked against Google's Gemini API terms for paid services (aistudio.google.com/docs/terms, effective
// March 23, 2026) on 2026-12-19.
const describeNotePoints = [
  "On the Start Order page you can write or say a short note about your event instead of filling in each box. To sort that note into the form, it is sent to Google's Gemini service, which suggests answers. You check every answer before anything is sent to me.",
  "Only the note is sent, before you add your name, email, or phone number. I use Google's paid Gemini service, and under its terms Google does not use your note to improve its products. Google may keep it for a limited time to catch misuse or meet legal requirements, and may process it in any country where it has facilities.",
  "I use your note only for your inquiry. Prefer not to share it this way? Choose \"Fill out the form\" and nothing is sent to Google.",
];

export default function PrivacyPage() {
  return (
    <div>
      <PublicPageHero
        eyebrow="Privacy"
        title="How inquiry details and order information are used."
        description="This page covers the information customers share when requesting a custom order with me and how that information supports quoting, fulfillment, and order follow-up."
        quoteNote={null}
      />
      <section className="section-shell space-y-8 py-16 md:py-20">
        {privacySections.map((section) => (
          <article
            key={section.title}
            className="luxury-panel rounded-[1.8rem] p-6"
          >
            <h2 className="font-serif text-3xl tracking-[-0.03em] text-charcoal">
              {section.title}
            </h2>
            <div className="mt-4 space-y-3">
              {section.points.map((point) => (
                <p key={point} className="max-w-4xl text-base leading-8 text-charcoal/72">
                  {point}
                </p>
              ))}
            </div>
          </article>
        ))}
        {process.env.NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED === "true" ? (
          <article id="describe-note" className="luxury-panel scroll-mt-28 rounded-[1.8rem] p-6">
            <h2 className="font-serif text-3xl tracking-[-0.03em] text-charcoal">
              If you describe your order in your own words
            </h2>
            <div className="mt-4 space-y-3">
              {describeNotePoints.map((point) => (
                <p key={point} className="max-w-4xl text-base leading-8 text-charcoal/72">
                  {point}
                </p>
              ))}
            </div>
          </article>
        ) : null}
      </section>
    </div>
  );
}
