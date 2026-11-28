import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildInquiryIntakeReview, buildMailtoHref, buildSmsHref, normalizeSmsPhone } from "./intake-review.ts";
import type { InquiryEstimate } from "@/types/domain";
import type { InquiryFormValues } from "@/lib/validations/inquiry";

const referenceDate = new Date("2026-08-01T18:00:00.000Z");

function createBaseEstimate(overrides: Partial<InquiryEstimate> = {}): InquiryEstimate {
  return {
    minimum: 180,
    maximum: 260,
    summary: [],
    lineItems: [
      {
        productType: "custom-cake",
        label: "Custom cake",
        minimum: 180,
        maximum: 260,
      },
    ],
    ...overrides,
  };
}

function createBaseInquiry(overrides: Partial<InquiryFormValues> = {}): InquiryFormValues {
  return {
    eventType: "Birthday",
    eventDate: "2026-08-25",
    guestCount: 24,
    fulfillmentMethod: "pickup",
    deliveryZip: undefined,
    budgetRange: "150-300",
    budgetFlexibility: "moderate",
    colorPalette: "Soft sage and antique gold",
    inspirationLinks: ["https://pinterest.com/pin/12345"],
    inspirationText: "Vintage piped buttercream cake",
    customerName: "Hannah Brooks",
    customerEmail: "hannah@example.com",
    customerPhone: "(801) 555-0192",
    instagramHandle: "@hannahb",
    preferredContact: "text",
    howDidYouHear: "Instagram",
    additionalNotes: "Pickup around 10:30 AM works great!",
    orderItems: [
      {
        productType: "custom-cake",
        quantity: 1,
        servings: 24,
        tiers: 2,
        sizeLabel: "6in + 8in",
        flavorNotes: "Vanilla bean cake with raspberry preserve",
        designNotes: "Vintage piped borders with sage ribbon",
        icingStyle: "buttercream",
      },
    ],
    ...overrides,
  };
}

describe("buildInquiryIntakeReview", () => {
  it("marks a well-specified inquiry with ample lead time as ready", () => {
    const review = buildInquiryIntakeReview(
      createBaseInquiry(),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(review.status, "ready");
    assert.deepEqual(review.missingFlags, []);
    assert.deepEqual(review.attentionNotes, []);
    assert.equal(review.reviewedBy, "instant-rules");
    assert.equal(review.generatedAt, referenceDate.toISOString());
    assert.match(review.smsDraft, /Hi Hannah!/);
    assert.match(review.emailSubject, /Birthday inquiry with The Sweet Fork/i);
    assert.match(review.emailBody, /Warmly,\nMelissa\nThe Sweet Fork/);
  });

  it("flags missing flavor notes, tier/size, and design cues on custom and wedding cakes", () => {
    const review = buildInquiryIntakeReview(
      createBaseInquiry({
        colorPalette: undefined,
        inspirationLinks: [],
        inspirationText: undefined,
        orderItems: [
          {
            productType: "custom-cake",
            quantity: 1,
            servings: 30,
          },
          {
            productType: "cupcakes",
            quantity: 2,
            cupcakeCount: 24,
          },
        ],
      }),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(review.status, "needs_follow_up");
    assert.ok(review.missingFlags.some((flag) => /flavor & filling preference/i.test(flag)));
    assert.ok(review.missingFlags.some((flag) => /tier count or cake size/i.test(flag)));
    assert.ok(review.missingFlags.some((flag) => /design or color direction/i.test(flag)));
    assert.ok(review.missingFlags.some((flag) => /flavor assortment for cupcakes/i.test(flag)));
    assert.match(review.smsDraft, /could you share/i);
  });

  it("flags missing delivery ZIP and venue/setup window when fulfillmentMethod is delivery", () => {
    const missingVenueReview = buildInquiryIntakeReview(
      createBaseInquiry({
        fulfillmentMethod: "delivery",
        deliveryZip: undefined,
        additionalNotes: "Looking forward to celebrating!",
        inspirationText: "Simple buttercream finish",
      }),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(missingVenueReview.status, "needs_follow_up");
    assert.ok(missingVenueReview.missingFlags.includes("Delivery ZIP code"));
    assert.ok(
      missingVenueReview.missingFlags.some((flag) => /delivery venue or address/i.test(flag)),
    );

    const withVenueReview = buildInquiryIntakeReview(
      createBaseInquiry({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
        additionalNotes: "Deliver to Eldredge Manor in Bountiful at 4:00 PM.",
      }),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(withVenueReview.missingFlags.length, 0);
  });

  it("detects short-lead <14d cake and <28d wedding timelines", () => {
    const shortCake = buildInquiryIntakeReview(
      createBaseInquiry({
        eventDate: "2026-08-10", // 9 days after 2026-08-01
      }),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(shortCake.status, "needs_follow_up");
    assert.ok(shortCake.attentionNotes.some((note) => /<14d/i.test(note)));

    const shortWedding = buildInquiryIntakeReview(
      createBaseInquiry({
        eventType: "Wedding",
        eventDate: "2026-08-20", // 19 days after 2026-08-01 (<28d)
        orderItems: [
          {
            productType: "wedding-cake",
            quantity: 1,
            weddingServings: 120,
            tiers: 3,
            flavorNotes: "Lemon elderflower",
            designNotes: "Pressed florals",
          },
        ],
      }),
      createBaseEstimate({ minimum: 520, maximum: 780 }),
      referenceDate,
    );

    assert.equal(shortWedding.status, "needs_follow_up");
    assert.ok(shortWedding.attentionNotes.some((note) => /<28d/i.test(note)));
  });

  it("detects sculpted/fondant complexity, celiac/allergen shared-kitchen policy, and firm budget mismatch", () => {
    const review = buildInquiryIntakeReview(
      createBaseInquiry({
        budgetRange: "under-150",
        budgetFlexibility: "firm",
        additionalNotes:
          "Can we do a 3D sculpted dinosaur topper? Also one guest has celiac / gluten allergy.",
      }),
      createBaseEstimate({ minimum: 240, maximum: 320 }),
      referenceDate,
    );

    assert.equal(review.status, "needs_follow_up");
    assert.ok(review.attentionNotes.some((note) => /sculpted, fondant, or intricate/i.test(note)));
    assert.ok(review.attentionNotes.some((note) => /allergen\/dietary mention/i.test(note)));
    assert.ok(review.attentionNotes.some((note) => /firm budget/i.test(note)));
    assert.match(review.smsDraft, /not suitable for celiac disease or severe allergies/i);
    assert.match(review.emailBody, /scaled-down option/i);
  });
});

describe("SMS and mailto link builders", () => {
  it("normalizes US phone numbers and builds iOS-ready sms: links", () => {
    assert.equal(normalizeSmsPhone("(801) 555-1234"), "+18015551234");
    assert.equal(normalizeSmsPhone("1-801-555-1234"), "+18015551234");
    assert.equal(
      buildSmsHref("801-555-1234", "Hi Hannah! Quick cake question."),
      "sms:+18015551234&body=Hi%20Hannah!%20Quick%20cake%20question.",
    );
  });

  it("builds properly encoded mailto: links", () => {
    const href = buildMailtoHref(
      "hannah@example.com",
      "Your Birthday inquiry",
      "Hi Hannah,\n\nThanks for reaching out!",
    );

    assert.equal(
      href,
      "mailto:hannah@example.com?subject=Your%20Birthday%20inquiry&body=Hi%20Hannah%2C%0A%0AThanks%20for%20reaching%20out!",
    );
  });
});
