import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { dirname, resolve as resolvePath } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { InquiryEstimate } from "@/types/domain";
import type { InquiryFormValues } from "@/lib/validations/inquiry";
import type { WizardV4Logistics } from "@/components/inquiry/wizard-v4-helpers";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export {};",
      };
    }

    if (specifier.startsWith("@/")) {
      const base = resolvePath(process.cwd(), "src", specifier.slice(2));
      const candidate = existsSync(`${base}.ts`)
        ? `${base}.ts`
        : existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : existsSync(resolvePath(base, "index.ts"))
            ? resolvePath(base, "index.ts")
            : base;

      return {
        shortCircuit: true,
        url: pathToFileURL(candidate).href,
      };
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://") &&
      !/\.[a-z0-9]+$/i.test(specifier)
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const base = resolvePath(parentDir, specifier);
      const candidate = existsSync(`${base}.ts`)
        ? `${base}.ts`
        : existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : null;

      if (candidate) {
        return {
          shortCircuit: true,
          url: pathToFileURL(candidate).href,
        };
      }
    }

    return nextResolve(specifier, context);
  },
});

const {
  createInquiryAnalyticsSession,
  emitGenerateLeadAfterPersistence,
  getAnalyticsRuntimeState,
  getBudgetBucket,
  getGoogleAnalyticsInitScript,
  getInquiryAnalyticsStepByIdV4,
  getInquiryAnalyticsStepV4,
  getLeadTimeBucket,
  inquiryAnalyticsSteps,
  inquiryAnalyticsStepsV4,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/analytics/events.ts");
const {
  INQUIRY_STEP_ORDER_V4,
  eventTypeSuggestions,
  getStepIdByIndexV4,
  getStepIndexByIdV4,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/inquiries/config.ts");
const {
  buildInquiryIntakeReview,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/inquiries/intake-review.ts");
const {
  serializeNetlifyFormsPayload,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/inquiries/netlify-bridge.ts");
const {
  inquiryContactSchema,
  inquiryItemSchema,
  normalizeInquiryFormValues,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/validations/inquiry.ts");
const {
  MAX_ADDITIONAL_NOTES_LENGTH,
  MAX_ALLERGY_NOTES_LENGTH,
  MAX_FLAVOR_NOTES_LENGTH,
  MAX_VENUE_ADDRESS_LENGTH,
  buildWizardV4Payload,
  composeAdditionalNotes,
  createEmptyWizardV4Logistics,
  createInitialWizardV4Values,
  formatV4CakeDetails,
  formatV4StillNeeded,
  getV4StillNeededLabels,
  getAdditionalNotesRemainingLength,
  getLeadTimeNotice,
  getStepCompletedAnalyticsParamsV4,
  getStepErrorMessageV4,
  getV4BudgetGuidance,
  getV4ErrorDisplayMessage,
  getV4DessertCardDetails,
  getV4FlavorChipsForProduct,
  isPreviewDryRunSubmissionResponse,
  parseAdditionalNotesToLogistics,
  parseFlavorNotes,
  serializeFlavorNotes,
  submitWizardV4InquiryRequest,
  validateWizardV4Step,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("./wizard-v4-helpers.ts");
const {
  parseCustomerAdditionalNotes,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/inquiries/wizard-readback.ts");

const referenceDate = new Date("2026-08-01T18:00:00.000Z");

function createBaseEstimate(
  overrides: Partial<InquiryEstimate> = {},
): InquiryEstimate {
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

function createCompleteIntakeInquiry(
  overrides: Partial<InquiryFormValues> = {},
): InquiryFormValues {
  return {
    ...createInitialWizardV4Values(),
    eventType: "Birthday",
    eventDate: "2026-09-10",
    guestCount: 24,
    fulfillmentMethod: "pickup",
    deliveryZip: undefined,
    budgetRange: "150-300",
    budgetFlexibility: "moderate",
    colorPalette: "Pastels - blush and sage",
    inspirationLinks: ["https://pinterest.com/pin/12345"],
    inspirationText: "Soft textured buttercream",
    customerName: "Hannah Brooks",
    customerEmail: "hannah@example.com",
    customerPhone: "(801) 555-0192",
    instagramHandle: undefined,
    preferredContact: "text",
    howDidYouHear: "Instagram",
    additionalNotes: undefined,
    orderItems: [
      {
        productType: "custom-cake",
        quantity: 1,
        servings: 24,
        tiers: 2,
        sizeLabel: "6in + 8in",
        flavorNotes: "Vanilla, Chocolate",
        designNotes: "Soft piped border with satin ribbon",
        icingStyle: "buttercream",
      },
    ],
    ...overrides,
  };
}

function runAnalyticsFlagProbe(flagValue: string | undefined) {
  const env = { ...process.env };
  if (flagValue === undefined) {
    delete env.NEXT_PUBLIC_INQUIRY_WIZARD_V4;
  } else {
    env.NEXT_PUBLIC_INQUIRY_WIZARD_V4 = flagValue;
  }

  const output = execFileSync(
    process.execPath,
    [
      "--no-warnings",
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `
      import {
        INQUIRY_FORM_VERSION,
        buildAnalyticsEventPayload,
        createInquiryAnalyticsSession,
        emitGenerateLeadAfterPersistence,
      } from "./src/lib/analytics/events.ts";
      import { isInquiryWizardV4Enabled } from "./src/lib/inquiries/wizard-flag.ts";

      const session = createInquiryAnalyticsSession();
      const emitted = [];
      const accepted = emitGenerateLeadAfterPersistence({
        confirmation: {
          inquiryId: "inq-probe-1",
          persisted: true,
          referenceCode: "SF-PROBE1",
        },
        emit: (eventName, params) => {
          emitted.push({ eventName, params });
          return true;
        },
        params: { page_path: "/start-order", selected_product_count: 1 },
        session,
      });

      const v4Payload = buildAnalyticsEventPayload("generate_lead", {
        form_version: "inquiry_wizard_v4",
        page_path: "/start-order",
      });
      const v3Payload = buildAnalyticsEventPayload("generate_lead", {
        form_version: "inquiry_wizard_v3",
        page_path: "/start-order",
      });

      console.log(JSON.stringify({
        flagEnabled: isInquiryWizardV4Enabled(),
        formVersion: INQUIRY_FORM_VERSION,
        accepted,
        emitted,
        v4FormVersionKept: v4Payload?.params.form_version ?? null,
        v3FormVersionKept: v3Payload?.params.form_version ?? null,
      }));
      `,
    ],
    {
      cwd: process.cwd(),
      env,
      encoding: "utf8",
    },
  );

  return JSON.parse(output.trim()) as {
    flagEnabled: boolean;
    formVersion: string;
    accepted: boolean;
    emitted: Array<{ eventName: string; params: Record<string, unknown> }>;
    v4FormVersionKept: string | null;
    v3FormVersionKept: string | null;
  };
}

describe("v4 action bar: still needed", () => {
  it("lists what each step still needs, in the order Continue checks it", () => {
    const values = createInitialWizardV4Values();
    assert.deepEqual(
      getV4StillNeededLabels(validateWizardV4Step("select_desserts", values), values),
      ["Dessert choice"],
    );

    const eventLabels = getV4StillNeededLabels(validateWizardV4Step("event_details", values), values);
    assert.ok(eventLabels.includes("Occasion"));
    assert.ok(eventLabels.includes("Event date"));
  });

  it("names the item count that is missing", () => {
    const values = {
      ...createInitialWizardV4Values(),
      orderItems: [{ productType: "cupcakes" as const, quantity: 1 }],
    };
    assert.deepEqual(
      getV4StillNeededLabels(validateWizardV4Step("customize_items", values), values),
      ["How many cupcakes"],
    );
  });

  it("asks for a fix, not the field, when an answer is filled in but not valid", () => {
    const values = {
      ...createInitialWizardV4Values(),
      customerEmail: "jordan@example",
    };
    assert.deepEqual(getV4StillNeededLabels({ customerEmail: "Invalid email" }, values), [
      "A valid email",
    ]);
    assert.deepEqual(getV4StillNeededLabels({ customerEmail: "Required" }, createInitialWizardV4Values()), [
      "Email",
    ]);
  });

  it("is empty once a step is complete", () => {
    const values = {
      ...createInitialWizardV4Values(),
      orderItems: [{ productType: "custom-cake" as const, quantity: 1 }],
    };
    assert.deepEqual(
      getV4StillNeededLabels(validateWizardV4Step("select_desserts", values), values),
      [],
    );
  });

  it("lists contact details in the order the form asks for them", () => {
    const values = createInitialWizardV4Values();
    assert.deepEqual(
      getV4StillNeededLabels(
        { customerEmail: "Required", customerName: "Required", customerPhone: "Required" },
        values,
      ),
      ["Your name", "Mobile phone", "Email"],
    );
  });

  it("keeps the line short with a count of the rest", () => {
    assert.equal(formatV4StillNeeded([]), "");
    assert.equal(formatV4StillNeeded(["Occasion", "Event date"]), "Occasion, Event date");
    assert.equal(
      formatV4StillNeeded(["Your name", "Mobile phone", "Email"]),
      "Your name, Mobile phone +1 more",
    );
  });
});

describe("v4 review: cake details", () => {
  it("shows tiers, shape and icing with their customer labels", () => {
    assert.equal(
      formatV4CakeDetails({ icingStyle: "textured", shape: "round", tiers: 2 }),
      "2 tiers · Round · Textured finish",
    );
    assert.equal(formatV4CakeDetails({ tiers: 1 }), "1 tier");
    assert.equal(formatV4CakeDetails({}), null);
  });
});

describe("Studio readback of v4 additional notes", () => {
  it("reads every structured line the wizard writes back out for Studio", () => {
    const composed = composeAdditionalNotes(
      {
        allergyNotes: "Tree nut allergy",
        timeWindow: "afternoon",
        venueAddress: "Eldredge Manor, Centerville",
      },
      "delivery",
      "Instead of kits, could I just get the icing?",
    );
    const parsed = parseCustomerAdditionalNotes(composed.value);

    assert.equal(parsed.preferredTime, "Afternoon (3 to 6 p.m.)");
    assert.equal(parsed.venueAddress, "Eldredge Manor, Centerville");
    assert.equal(parsed.allergyNotes, "Tree nut allergy");
    assert.equal(parsed.freeText, "Instead of kits, could I just get the icing?");
  });
});

describe("Phase 1B composeAdditionalNotes and parseAdditionalNotesToLogistics", () => {
  it("returns undefined when logistics and free text are both empty", () => {
    const composed = composeAdditionalNotes(
      createEmptyWizardV4Logistics(),
      "pickup",
      "   ",
    );
    assert.deepEqual(composed, {
      value: undefined,
      freeTextTruncated: false,
      structuredOverflow: false,
    });
    assert.deepEqual(parseAdditionalNotesToLogistics(undefined), {
      logistics: createEmptyWizardV4Logistics(),
      freeText: "",
    });
  });

  it("round-trips structured delivery logistics and multiline free text cleanly", () => {
    const logistics: WizardV4Logistics = {
      timeWindow: "midday",
      venueAddress: "123 Main Street, Bountiful",
      allergyNotes: "Nut allergy in the family, no artificial coloring",
    };
    const freeText = "Gate code is 1234.\nPlease call when 10 minutes away.";

    const composed = composeAdditionalNotes(logistics, "delivery", freeText);
    assert.equal(composed.freeTextTruncated, false);
    assert.equal(composed.structuredOverflow, false);
    assert.equal(
      composed.value,
      "Preferred time: Midday (12 to 3 p.m.)\n" +
        "Delivery address or venue: 123 Main Street, Bountiful\n" +
        "Allergy or ingredient notes: Nut allergy in the family, no artificial coloring\n\n" +
        "Gate code is 1234.\nPlease call when 10 minutes away.",
    );

    const parsed = parseAdditionalNotesToLogistics(composed.value);
    assert.deepEqual(parsed, {
      logistics,
      freeText,
    });
  });

  it("omits a blank allergy note and trims a filled one onto a single line", () => {
    const blank = composeAdditionalNotes({ allergyNotes: "   " }, "pickup");
    assert.equal(blank.value, undefined);

    const filled = composeAdditionalNotes(
      { allergyNotes: "  Sesame allergy\nplease  " },
      "pickup",
    );
    assert.equal(filled.value, "Allergy or ingredient notes: Sesame allergy please");
  });

  it("reads legacy Dietary needs lines into the allergy note", () => {
    const parsed = parseAdditionalNotesToLogistics(
      "Dietary needs: Gluten-free, Vegan, Other: no food dye\n\nThanks!",
    );
    assert.equal(parsed.logistics.allergyNotes, "Gluten-free, Vegan, no food dye");
    assert.equal(parsed.freeText, "Thanks!");
  });

  it("leaves unrecognized lines intact inside freeText while extracting valid Phase 1B lines", () => {
    const raw = [
      "Preferred time: Midnight (invalid label)",
      "Preferred time: Evening (after 6 p.m.)",
      "Allergy or ingredient notes: Sesame allergy",
      "Allergy or ingredient notes: a second line stays in the note",
      "",
      "Please pack cupcakes in two separate boxes.",
    ].join("\n");

    const parsed = parseAdditionalNotesToLogistics(raw);
    assert.equal(parsed.logistics.timeWindow, "evening");
    assert.equal(parsed.logistics.allergyNotes, "Sesame allergy");
    assert.equal(
      parsed.freeText,
      [
        "Preferred time: Midnight (invalid label)",
        "Allergy or ingredient notes: a second line stays in the note",
        "",
        "Please pack cupcakes in two separate boxes.",
      ].join("\n"),
    );
  });

  it("handles max-length edge case (200-char address + 200-char allergy note + 2000-char free text)", () => {
    const address200 = "A".repeat(MAX_VENUE_ADDRESS_LENGTH);
    const allergy200 = "B".repeat(MAX_ALLERGY_NOTES_LENGTH);
    const free2000 = "C".repeat(MAX_ADDITIONAL_NOTES_LENGTH);

    const logistics: WizardV4Logistics = {
      timeWindow: "afternoon",
      venueAddress: `${address200}OVERFLOW_IGNORED`,
      allergyNotes: `${allergy200}OVERFLOW_IGNORED`,
    };

    const remainingInfo = getAdditionalNotesRemainingLength(logistics, "delivery");
    assert.equal(remainingInfo.structuredOverflow, false);
    assert.ok(remainingInfo.maxFreeTextLength > 0);
    assert.equal(
      remainingInfo.structuredBlock.length + 2 + remainingInfo.maxFreeTextLength,
      MAX_ADDITIONAL_NOTES_LENGTH,
    );

    const composed = composeAdditionalNotes(logistics, "delivery", free2000);
    assert.equal(composed.freeTextTruncated, true);
    assert.equal(composed.structuredOverflow, false);
    assert.ok(composed.value);
    assert.equal(composed.value.length, MAX_ADDITIONAL_NOTES_LENGTH);
    assert.equal(
      composed.value.startsWith(`${remainingInfo.structuredBlock}\n\n`),
      true,
    );

    const parsed = parseAdditionalNotesToLogistics(composed.value);
    assert.equal(parsed.logistics.venueAddress, address200);
    assert.equal(parsed.logistics.allergyNotes, allergy200);
    assert.equal(parsed.freeText.length, remainingInfo.maxFreeTextLength);
  });
});

describe("Phase 1B intake-review heuristic checks (Spec 6.6)", () => {
  it("triggers zero false positives for preferred time alone", () => {
    const review = buildInquiryIntakeReview(
      createCompleteIntakeInquiry({
        additionalNotes: "Preferred time: Midday (12 to 3 p.m.)",
      }),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(review.status, "ready");
    assert.deepEqual(review.missingFlags, []);
    assert.deepEqual(review.attentionNotes, []);
  });

  it("satisfies delivery venue check without false triggers for delivery address line", () => {
    const review = buildInquiryIntakeReview(
      createCompleteIntakeInquiry({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
        additionalNotes: "Delivery address or venue: 123 Main Street, Bountiful",
      }),
      createBaseEstimate(),
      referenceDate,
    );

    assert.equal(review.status, "ready");
    assert.deepEqual(review.missingFlags, []);
    assert.deepEqual(review.attentionNotes, []);
  });

  it("triggers expected allergen disclosure (and no complexity false trigger) for allergy and legacy dietary lines", () => {
    for (const additionalNotes of [
      "Allergy or ingredient notes: Nut allergy in the family, no artificial coloring",
      "Dietary needs: Nut-free, Dairy-free, Other: no artificial coloring",
    ]) {
      const review = buildInquiryIntakeReview(
        createCompleteIntakeInquiry({ additionalNotes }),
        createBaseEstimate(),
        referenceDate,
      );

      assert.equal(review.status, "needs_follow_up");
      assert.deepEqual(review.missingFlags, []);
      assert.equal(review.attentionNotes.length, 1);
      assert.match(review.attentionNotes[0], /Allergen\/dietary mention/i);
      assert.match(review.smsDraft, /home kitchen/i);
      assert.match(review.emailBody, /home kitchen/i);
    }
  });

  it("behaves cleanly when all 3 lines are combined alone or with a free-text note, including 200-char address and 200-char allergy note", () => {
    const threeLines = [
      "Preferred time: Midday (12 to 3 p.m.)",
      "Delivery address or venue: 123 Main Street, Bountiful",
      "Allergy or ingredient notes: Nut allergy in the family, no artificial coloring",
    ].join("\n");

    for (const notes of [
      threeLines,
      `${threeLines}\n\nPlease set up near the patio doors.`,
      [
        "Preferred time: Midday (12 to 3 p.m.)",
        `Delivery address or venue: 123 Main Street ${"North ".repeat(28)}Bountiful`.slice(
          0,
          "Delivery address or venue: ".length + MAX_VENUE_ADDRESS_LENGTH,
        ),
        `Allergy or ingredient notes: ${"no red dye ".repeat(25)}`.slice(
          0,
          "Allergy or ingredient notes: ".length + MAX_ALLERGY_NOTES_LENGTH,
        ),
      ].join("\n"),
    ]) {
      const review = buildInquiryIntakeReview(
        createCompleteIntakeInquiry({
          fulfillmentMethod: "delivery",
          deliveryZip: "84010",
          additionalNotes: notes,
        }),
        createBaseEstimate(),
        referenceDate,
      );

      assert.deepEqual(review.missingFlags, []);
      assert.equal(review.attentionNotes.length, 1);
      assert.match(review.attentionNotes[0], /Allergen\/dietary mention/i);
      assert.equal(review.status, "needs_follow_up");
    }
  });

  it("triggers zero false positives for occasion chips, Instagram in howDidYouHear, and serialized flavor chips", () => {
    const occasions = [...eventTypeSuggestions, "Graduation"];
    for (const occasion of occasions) {
      const review = buildInquiryIntakeReview(
        createCompleteIntakeInquiry({
          eventType: occasion,
          howDidYouHear: "Instagram",
          additionalNotes: "Preferred time: Afternoon (3 to 6 p.m.)",
          orderItems: [
            {
              productType: "custom-cake",
              quantity: 1,
              servings: 24,
              tiers: 2,
              sizeLabel: "6in + 8in",
              flavorNotes:
                "Classic sugar, Almond sugar. Vanilla bean buttercream",
              designNotes: "Soft ivory texture",
              icingStyle: "buttercream",
            },
          ],
        }),
        createBaseEstimate(),
        referenceDate,
      );

      assert.equal(
        review.status,
        "ready",
        `Unexpected follow-up status for occasion "${occasion}": ${JSON.stringify(review.attentionNotes)}`,
      );
      assert.deepEqual(review.missingFlags, []);
      assert.deepEqual(review.attentionNotes, []);
    }

    for (const productType of [
      "custom-cake",
      "wedding-cake",
      "cupcakes",
      "sugar-cookies",
      "macarons",
    ] as const) {
      const chips = getV4FlavorChipsForProduct(productType);
      assert.ok(chips.length > 0, `Expected flavor chips for ${productType}`);
      const serialized = serializeFlavorNotes(chips, "Light buttercream finish");
      const review = buildInquiryIntakeReview(
        createCompleteIntakeInquiry({
          orderItems: [
            {
              productType: "custom-cake",
              quantity: 1,
              servings: 24,
              tiers: 2,
              flavorNotes: serialized,
              designNotes: "Simple classic border",
              icingStyle: "buttercream",
            },
          ],
        }),
        createBaseEstimate(),
        referenceDate,
      );
      assert.equal(
        review.status,
        "ready",
        `Unexpected intake trigger on flavor chips for ${productType}: ${serialized}`,
      );
      assert.deepEqual(review.attentionNotes, []);
    }
  });
});

describe("Flavor chip serialization and dessert card metadata", () => {
  it("round-trips flavor chips and custom text and enforces the 600-char cap", () => {
    const cookieChips = getV4FlavorChipsForProduct("sugar-cookies");
    assert.deepEqual(cookieChips, ["Classic sugar", "Almond sugar"]);
    assert.deepEqual(getV4FlavorChipsForProduct("diy-kit"), []);

    const combined = serializeFlavorNotes(
      ["Classic sugar", "Almond sugar", "Classic sugar"],
      "Vanilla bean buttercream",
    );
    assert.equal(combined, "Classic sugar, Almond sugar. Vanilla bean buttercream");
    assert.deepEqual(parseFlavorNotes(combined, cookieChips), {
      selectedChips: ["Classic sugar", "Almond sugar"],
      customText: "Vanilla bean buttercream",
    });

    const chipsOnly = serializeFlavorNotes(["Classic sugar"], "   ");
    assert.equal(chipsOnly, "Classic sugar");
    assert.deepEqual(parseFlavorNotes(chipsOnly, cookieChips), {
      selectedChips: ["Classic sugar"],
      customText: "",
    });

    const customOnly = serializeFlavorNotes([], "Lemon zest sugar cookie");
    assert.equal(customOnly, "Lemon zest sugar cookie");
    assert.deepEqual(parseFlavorNotes(customOnly, cookieChips), {
      selectedChips: [],
      customText: "Lemon zest sugar cookie",
    });

    assert.equal(serializeFlavorNotes([], "   "), undefined);

    const legacyWithPeriod = "White cake with berries. Extra raspberry filling";
    assert.deepEqual(parseFlavorNotes(legacyWithPeriod, cookieChips), {
      selectedChips: [],
      customText: legacyWithPeriod,
    });

    const capped = serializeFlavorNotes(
      ["Classic sugar"],
      "x".repeat(MAX_FLAVOR_NOTES_LENGTH + 100),
    );
    assert.ok(capped);
    assert.equal(capped.length, MAX_FLAVOR_NOTES_LENGTH);
  });

  it("derives v4 dessert card details from pricingMatrix and prefers live catalog name, price, and rule", () => {
    const cakeCard = getV4DessertCardDetails("custom-cake");
    assert.equal(cakeCard.title, "Custom Cakes");
    assert.equal(cakeCard.priceLine, "From $80");
    assert.equal(cakeCard.startingAmount, 80);
    assert.deepEqual(cakeCard.detailLines, ["Single tier, about 10 to 20 servings"]);

    const liveCakeCard = getV4DessertCardDetails("custom-cake", {
      name: "Custom Cakes",
      startingAt: 85,
      pricingRule: "Single-tier celebration cakes for roughly 10 to 20 servings.",
    });
    assert.equal(liveCakeCard.priceLine, "From $85");
    assert.deepEqual(liveCakeCard.detailLines, [
      "Single-tier celebration cakes for roughly 10 to 20 servings",
    ]);

    const weddingCard = getV4DessertCardDetails("wedding-cake");
    assert.equal(weddingCard.title, "Wedding Cakes");
    assert.equal(weddingCard.priceLine, "From $300");
    assert.equal(weddingCard.startingAmount, 300);
    assert.deepEqual(weddingCard.detailLines, [
      "Tasting boxes available",
      "Book 4 to 6 weeks ahead",
    ]);

    const cupcakesCard = getV4DessertCardDetails("cupcakes", { startingAt: 42 });
    assert.equal(cupcakesCard.priceLine, "From $42 per dozen");
    assert.deepEqual(cupcakesCard.detailLines, ["1 dozen minimum"]);

    const cookiesCard = getV4DessertCardDetails("sugar-cookies");
    assert.equal(cookiesCard.priceLine, "From $48 per dozen");
    assert.equal(cookiesCard.detailLines[0], "1 dozen minimum");

    const diyCard = getV4DessertCardDetails("diy-kit", { name: "DIY Kits" });
    assert.equal(diyCard.title, "DIY Kits");
    assert.equal(diyCard.priceLine, "From $25 per kit");
    assert.equal(
      [cakeCard, weddingCard, cupcakesCard, cookiesCard, diyCard].some((card) =>
        card.detailLines.some((line) => /notice|consultation/i.test(line)),
      ),
      false,
    );
  });
});

describe("Analytics v4 parity and flag-gated version contract", () => {
  it("reports inquiry_wizard_v4 when NEXT_PUBLIC_INQUIRY_WIZARD_V4=true and inquiry_wizard_v3 when false or unset", () => {
    const whenOn = runAnalyticsFlagProbe("true");
    assert.equal(whenOn.flagEnabled, true);
    assert.equal(whenOn.formVersion, "inquiry_wizard_v4");
    assert.equal(whenOn.accepted, true);
    assert.equal(whenOn.emitted.length, 1);
    assert.equal(whenOn.emitted[0].eventName, "generate_lead");
    assert.equal(whenOn.emitted[0].params.form_version, "inquiry_wizard_v4");
    assert.equal(whenOn.v4FormVersionKept, "inquiry_wizard_v4");
    assert.equal(whenOn.v3FormVersionKept, null);

    const whenFalse = runAnalyticsFlagProbe("false");
    assert.equal(whenFalse.flagEnabled, false);
    assert.equal(whenFalse.formVersion, "inquiry_wizard_v3");
    assert.equal(whenFalse.emitted[0].params.form_version, "inquiry_wizard_v3");
    assert.equal(whenFalse.v3FormVersionKept, "inquiry_wizard_v3");
    assert.equal(whenFalse.v4FormVersionKept, null);

    const whenUnset = runAnalyticsFlagProbe(undefined);
    assert.equal(whenUnset.flagEnabled, false);
    assert.equal(whenUnset.formVersion, "inquiry_wizard_v3");
    assert.equal(whenUnset.emitted[0].params.form_version, "inquiry_wizard_v3");
  });

  it("maps v4 steps in exact 1..5 order and emits exact per-step completed analytics params", () => {
    assert.deepEqual(
      inquiryAnalyticsStepsV4.map((step) => [
        step.stepNumber,
        step.id,
        step.name,
      ]),
      [
        [1, "select_desserts", "Select Desserts"],
        [2, "event_details", "Event Details"],
        [3, "customize_items", "Customize Items"],
        [4, "style_inspiration", "Style & Inspiration"],
        [5, "review_submit", "Review & Submit"],
      ],
    );

    INQUIRY_STEP_ORDER_V4.forEach((stepId, index) => {
      assert.equal(getStepIndexByIdV4(stepId), index);
      assert.equal(getStepIdByIndexV4(index), stepId);
      assert.equal(getInquiryAnalyticsStepV4(index).id, stepId);
      assert.equal(getInquiryAnalyticsStepByIdV4(stepId).stepNumber, index + 1);
    });

    const values = createCompleteIntakeInquiry({
      budgetRange: "300-600",
      fulfillmentMethod: "delivery",
      eventDate: "2026-09-10",
      orderItems: [
        { productType: "custom-cake", quantity: 1, servings: 24 },
        { productType: "cupcakes", quantity: 1, cupcakeCount: 24 },
      ],
      inspirationLinks: ["https://pinterest.com/sweetfork/board"],
    });

    assert.deepEqual(
      getStepCompletedAnalyticsParamsV4("select_desserts", values),
      { selected_product_count: 2 },
    );

    const eventParams = getStepCompletedAnalyticsParamsV4("event_details", values);
    assert.deepEqual(eventParams, {
      budget_bucket: getBudgetBucket("300-600"),
      delivery_method: "delivery",
      lead_time_bucket: getLeadTimeBucket("2026-09-10"),
    });
    assert.equal("selected_product_count" in eventParams, false);

    assert.deepEqual(
      getStepCompletedAnalyticsParamsV4("customize_items", values),
      { selected_product_count: 2 },
    );
    assert.deepEqual(
      getStepCompletedAnalyticsParamsV4("style_inspiration", values),
      {
        selected_product_count: 2,
        has_inspiration_links: true,
      },
    );
    assert.deepEqual(
      getStepCompletedAnalyticsParamsV4("review_submit", values),
      { selected_product_count: 2 },
    );
  });
});

describe("Wizard v4 customer-facing error copy", () => {
  it("remaps validator messages at display time without changing them", () => {
    const values = createInitialWizardV4Values();

    assert.equal(
      getV4ErrorDisplayMessage("orderItems", "Select at least one product to continue.", values),
      "Pick at least one dessert to continue.",
    );
    assert.equal(
      getV4ErrorDisplayMessage("customerEmail", "Enter a valid email address.", {
        ...values,
        customerEmail: "jordan@example",
      }),
      "Check the email for a typo. It should look like name@example.com.",
    );
    assert.equal(
      getV4ErrorDisplayMessage("customerPhone", "Enter a valid phone number with area code.", {
        ...values,
        customerPhone: "555",
      }),
      "Enter a phone number with area code, like (801) 555-0123.",
    );
    assert.equal(
      getV4ErrorDisplayMessage("deliveryZip", "Delivery requests need a ZIP code.", values),
      "Add the ZIP code for delivery.",
    );
    // Unknown keys keep the validator's own message.
    assert.equal(
      getV4ErrorDisplayMessage("eventDate", "Choose your event date.", values),
      "Choose your event date.",
    );
  });

  it("asks how many when a count is empty, and keeps the minimum message for a low count", () => {
    const empty = {
      ...createInitialWizardV4Values(),
      orderItems: [{ productType: "cupcakes" as const }],
    } as InquiryFormValues;
    const low = {
      ...empty,
      orderItems: [{ productType: "cupcakes" as const, cupcakeCount: 6 }],
    } as InquiryFormValues;
    const minimumMessage = "Cupcakes start at 1 dozen (12).";

    assert.equal(
      getV4ErrorDisplayMessage("orderItems.0.cupcakeCount", minimumMessage, empty),
      "Choose how many cupcakes.",
    );
    assert.equal(
      getV4ErrorDisplayMessage("orderItems.0.cupcakeCount", minimumMessage, low),
      minimumMessage,
    );
  });
});

describe("Wizard v4 source contracts", () => {
  it("verifies start-order-wizard-v4.tsx and wizard-v4-steps.tsx structural safety rules", async () => {
    const wizardUrl = new URL("./start-order-wizard-v4.tsx", import.meta.url);
    const stepsUrl = new URL("./wizard-v4-steps.tsx", import.meta.url);

    assert.equal(
      existsSync(wizardUrl),
      true,
      "Expected src/components/inquiry/start-order-wizard-v4.tsx to exist",
    );
    assert.equal(
      existsSync(stepsUrl),
      true,
      "Expected src/components/inquiry/wizard-v4-steps.tsx to exist",
    );

    const [wizardSource, stepsSource] = await Promise.all([
      readFile(wizardUrl, "utf8"),
      readFile(stepsUrl, "utf8"),
    ]);
    const combined = `${wizardSource}\n${stepsSource}`;

    // Zero type="number" or type="file" inputs anywhere in v4 wizard
    assert.doesNotMatch(combined, /type=["']number["']/);
    assert.doesNotMatch(combined, /type=["']file["']/);

    // Instagram is an optional, visible field on the review step (never required)
    assert.match(stepsSource, /id="v4-instagram-handle"/);
    assert.match(stepsSource, /Instagram \(optional\)/);

    // Customer-facing copy speaks in the owner's first person. The only "Melissa" left is the
    // customer's own greeting in the email fallback draft.
    assert.deepEqual(combined.match(/Melissa/g) ?? [], ["Melissa"]);
    assert.match(wizardSource, /"Hello Melissa,"/);

    // Dietary chips are gone: the allergen disclosure and a free-text note replace them
    assert.doesNotMatch(combined, /Gluten-free|Nut-free|Dairy-free|Egg-free|"Vegan"/);
    assert.match(stepsSource, /bakeryAllergenDisclosure/);

    // Confirmation photos note copy present
    assert.match(
      combined,
      /Inspiration photos\? Hold onto them\. You can send them after I reply\./,
    );

    // Single post-persistence generate_lead emission path
    const leadMatches =
      wizardSource.match(/emitGenerateLeadAfterPersistence\(\{/g) ?? [];
    assert.equal(leadMatches.length, 1);

    // Start over must NOT recreate analyticsSessionRef
    assert.doesNotMatch(
      wizardSource,
      /analyticsSessionRef\.current\s*=\s*createInquiryAnalyticsSession/,
    );

    // v4 uses submitWizardV4InquiryRequest and includes the preview dry-run notice
    assert.match(wizardSource, /submitWizardV4InquiryRequest\(/);
    assert.doesNotMatch(
      wizardSource,
      /Preview dry run: no inquiry was saved to the database and no email was sent\./,
    );
  });

  it("renders the exact preview dry-run banner copy only inside the isPreviewDryRunSubmissionResponse branch", async () => {
    const wizardSource = await readFile(
      new URL("./start-order-wizard-v4.tsx", import.meta.url),
      "utf8",
    );
    const bannerCopy =
      "Preview test only. This inquiry was NOT sent to The Sweet Fork.";
    const escapedCopy = bannerCopy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // Exactly one occurrence of the banner copy in the v4 wizard
    assert.equal(wizardSource.split(bannerCopy).length - 1, 1);

    // Copy is gated by isPreviewDryRun, derived from isPreviewDryRunSubmissionResponse(submissionResult)
    assert.match(
      wizardSource,
      /const isPreviewDryRun = isPreviewDryRunSubmissionResponse\(submissionResult\);/,
    );
    assert.match(
      wizardSource,
      new RegExp(
        `\\{isPreviewDryRun \\? \\(\\s*<p\\s+role="status"[^>]*>\\s*${escapedCopy}\\s*</p>\\s*\\) : null\\}`,
      ),
    );

    // A normal persisted response must not trigger the banner branch
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        inquiryId: "inq-123",
        persisted: true,
        referenceCode: "SF-123456",
      }),
      false,
    );
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: false,
        previewDryRun: true,
        referenceCode: "SF-PREVIEW-DRYRUN",
      }),
      true,
    );
  });
});

describe("Wizard v4 preview dry-run submission helper", () => {
  it("validates preview dry-run payloads strictly", () => {
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: false,
        previewDryRun: true,
        referenceCode: "SF-PREVIEW-DRYRUN",
      }),
      true,
    );
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: false,
        previewDryRun: true,
        referenceCode: "SF-PREVIEW-DRYRUN",
        inquiryId: undefined,
      }),
      true,
    );
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: false,
        referenceCode: "SF-NO-FLAG",
      }),
      false,
    );
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: true,
        previewDryRun: true,
        referenceCode: "SF-BAD",
      }),
      false,
    );
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: false,
        previewDryRun: true,
        referenceCode: "SF-BAD",
        inquiryId: "should-not-exist",
      }),
      false,
    );
    assert.equal(
      isPreviewDryRunSubmissionResponse({
        persisted: false,
        previewDryRun: true,
        referenceCode: "",
      }),
      false,
    );
  });

  it("posts the exact /api/inquiries envelope and accepts persisted or preview dry-run responses", async () => {
    const values = createCompleteIntakeInquiry();
    const capturedRequests: Array<{ url: string; init?: RequestInit }> = [];

    const dryRunFetch: typeof fetch = async (input, init) => {
      capturedRequests.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          persisted: false,
          previewDryRun: true,
          referenceCode: "SF-PREVIEW-DRYRUN",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const dryRunResult = await submitWizardV4InquiryRequest(
      { values, honeypotValue: "", startedAt: 1700000000000 },
      dryRunFetch,
    );

    assert.equal(capturedRequests.length, 1);
    assert.equal(capturedRequests[0].url, "/api/inquiries");
    assert.equal(capturedRequests[0].init?.method, "POST");
    assert.equal(
      capturedRequests[0].init?.body,
      JSON.stringify({
        payload: values,
        startedAt: 1700000000000,
        website: "",
        intakeMode: "form",
      }),
    );
    assert.deepEqual(dryRunResult, {
      persisted: false,
      previewDryRun: true,
      referenceCode: "SF-PREVIEW-DRYRUN",
    });

    // Dry-run response must NEVER emit generate_lead via emitGenerateLeadAfterPersistence
    const session = createInquiryAnalyticsSession();
    const emitted: string[] = [];
    assert.equal(
      emitGenerateLeadAfterPersistence({
        confirmation: dryRunResult,
        emit: (eventName) => {
          emitted.push(eventName);
          return true;
        },
        params: { page_path: "/start-order" },
        session,
      }),
      false,
    );
    assert.equal(emitted.length, 0);

    const persistedFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          inquiryId: "inq-123",
          persisted: true,
          referenceCode: "SF-123456",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );

    const persistedResult = await submitWizardV4InquiryRequest(
      { values, honeypotValue: "", startedAt: 1700000000000 },
      persistedFetch,
    );
    assert.deepEqual(persistedResult, {
      inquiryId: "inq-123",
      persisted: true,
      referenceCode: "SF-123456",
    });
    assert.equal(
      emitGenerateLeadAfterPersistence({
        confirmation: persistedResult,
        emit: (eventName) => {
          emitted.push(eventName);
          return true;
        },
        params: { page_path: "/start-order" },
        session,
      }),
      true,
    );
    assert.deepEqual(emitted, ["generate_lead"]);
  });

  it("rejects unconfirmed { persisted: false } payloads and propagates server error messages", async () => {
    const values = createCompleteIntakeInquiry();

    await assert.rejects(
      () =>
        submitWizardV4InquiryRequest(
          { values, honeypotValue: "", startedAt: 1700000000000 },
          async () =>
            new Response(
              JSON.stringify({
                persisted: false,
                referenceCode: "SF-UNCONFIRMED",
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
        ),
      /We could not confirm that the inquiry was saved\./,
    );

    await assert.rejects(
      () =>
        submitWizardV4InquiryRequest(
          { values, honeypotValue: "", startedAt: 1700000000000 },
          async () =>
            new Response(
              JSON.stringify({ error: "Please check your event date." }),
              { status: 400, headers: { "Content-Type": "application/json" } },
            ),
        ),
      /Please check your event date\./,
    );

    await assert.rejects(
      () =>
        submitWizardV4InquiryRequest(
          { values, honeypotValue: "", startedAt: 1700000000000 },
          async () => new Response("server error", { status: 500 }),
        ),
      /We could not submit the inquiry right now\./,
    );
  });
});

describe("GA4 preview debug mode runtime and init script", () => {
  it("enables preview_debug_mode ONLY when previewDebugMode is true on *.netlify.app", () => {
    assert.deepEqual(
      getAnalyticsRuntimeState({
        hostname: "deploy-preview-42--sweet-fork-v2.netlify.app",
        measurementId: "G-3FG4VD58VP",
        nodeEnv: "production",
        pathname: "/start-order",
        previewDebugMode: true,
      }),
      {
        enabled: true,
        reason: "preview_debug_mode",
        debugMode: true,
        measurementId: "G-3FG4VD58VP",
        hostname: "deploy-preview-42--sweet-fork-v2.netlify.app",
        pathname: "/start-order",
      },
    );

    // Production host stays normal enabled without debugMode
    assert.deepEqual(
      getAnalyticsRuntimeState({
        hostname: "thesweetfork.com",
        measurementId: "G-3FG4VD58VP",
        nodeEnv: "production",
        pathname: "/start-order",
        previewDebugMode: true,
      }),
      { enabled: true, reason: "enabled" },
    );

    // Without previewDebugMode, Netlify preview hosts remain disabled
    assert.deepEqual(
      getAnalyticsRuntimeState({
        hostname: "deploy-preview-42--sweet-fork-v2.netlify.app",
        measurementId: "G-3FG4VD58VP",
        nodeEnv: "production",
        pathname: "/start-order",
      }),
      { enabled: false, reason: "preview_or_temporary_host" },
    );

    // Admin, localhost, non-production, missing id, and non-Netlify preview hosts stay disabled
    for (const [input, expectedReason] of [
      [
        {
          hostname: "deploy-preview-42--sweet-fork-v2.netlify.app",
          measurementId: "G-3FG4VD58VP",
          nodeEnv: "production",
          pathname: "/admin/inquiries",
          previewDebugMode: true,
        },
        "admin_path",
      ],
      [
        {
          hostname: "localhost",
          measurementId: "G-3FG4VD58VP",
          nodeEnv: "production",
          pathname: "/start-order",
          previewDebugMode: true,
        },
        "local_host",
      ],
      [
        {
          hostname: "deploy-preview-42--sweet-fork-v2.netlify.app",
          measurementId: "G-3FG4VD58VP",
          nodeEnv: "development",
          pathname: "/start-order",
          previewDebugMode: true,
        },
        "non_production",
      ],
      [
        {
          hostname: "deploy-preview-42--sweet-fork-v2.netlify.app",
          measurementId: "",
          nodeEnv: "production",
          pathname: "/start-order",
          previewDebugMode: true,
        },
        "missing_measurement_id",
      ],
      [
        {
          hostname: "sweet-fork-v2.vercel.app",
          measurementId: "G-3FG4VD58VP",
          nodeEnv: "production",
          pathname: "/start-order",
          previewDebugMode: true,
        },
        "preview_or_temporary_host",
      ],
    ] as const) {
      assert.deepEqual(getAnalyticsRuntimeState(input), {
        enabled: false,
        reason: expectedReason,
      });
    }
  });

  it("emits debug_mode and internal traffic_type ONLY when debugMode is true", () => {
    const prodScript = getGoogleAnalyticsInitScript("G-3FG4VD58VP");
    assert.equal(
      prodScript,
      `
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = window.gtag || gtag;
          gtag('js', new Date());
          gtag('config', 'G-3FG4VD58VP', { send_page_view: false });
        `,
    );
    assert.equal(
      getGoogleAnalyticsInitScript("G-3FG4VD58VP", { debugMode: false }),
      prodScript,
    );

    const previewScript = getGoogleAnalyticsInitScript("G-3FG4VD58VP", {
      debugMode: true,
    });
    assert.equal(
      previewScript,
      `
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = window.gtag || gtag;
          gtag('js', new Date());
          gtag('config', 'G-3FG4VD58VP', { send_page_view: false, debug_mode: true, traffic_type: 'internal' });
        `,
    );
  });
});

function readBalancedObjectLiteral(source: string, openBraceIndex: number): string {
  assert.equal(source[openBraceIndex], "{", "Expected opening brace for object literal");

  let depth = 0;
  let quote: '"' | "'" | "`" | null = null;
  let escaped = false;

  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIndex + 1, i);
      }
    }
  }

  throw new Error("Unterminated object literal in source analysis");
}

function extractTopLevelObjectKeys(objectBody: string): string[] {
  const entries: string[] = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: '"' | "'" | "`" | null = null;
  let escaped = false;
  let start = 0;

  for (let i = 0; i <= objectBody.length; i += 1) {
    const ch = i < objectBody.length ? objectBody[i] : ",";

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth -= 1;
    else if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth -= 1;
    else if (
      ch === "," &&
      braceDepth === 0 &&
      parenDepth === 0 &&
      bracketDepth === 0
    ) {
      const segment = objectBody.slice(start, i).trim();
      start = i + 1;
      if (!segment || segment.startsWith("...")) {
        continue;
      }
      const keyMatch = /^["']?([a-zA-Z0-9_]+)["']?\s*(?::|$)/.exec(segment);
      if (keyMatch) {
        entries.push(keyMatch[1]);
      }
    }
  }

  return entries;
}

function extractWizardAnalyticsEvents(source: string): Map<string, Set<string>> {
  const events = new Map<string, Set<string>>();

  const addKeys = (eventName: string, keys: Iterable<string>) => {
    const existing = events.get(eventName) ?? new Set<string>();
    for (const key of keys) {
      existing.add(key);
    }
    events.set(eventName, existing);
  };

  const trackPattern = /trackAnalyticsEvent\(\s*["']([^"']+)["']\s*,\s*\{/g;
  for (const match of source.matchAll(trackPattern)) {
    const eventName = match[1];
    const openBraceIndex = (match.index ?? 0) + match[0].length - 1;
    const body = readBalancedObjectLiteral(source, openBraceIndex);
    addKeys(eventName, extractTopLevelObjectKeys(body));
  }

  const leadPattern = /emitGenerateLeadAfterPersistence\(\s*\{/g;
  for (const match of source.matchAll(leadPattern)) {
    const openBraceIndex = (match.index ?? 0) + match[0].length - 1;
    const outerBody = readBalancedObjectLiteral(source, openBraceIndex);
    const paramsMatch = /\bparams\s*:\s*\{/.exec(outerBody);
    assert.ok(paramsMatch, "Expected params object in emitGenerateLeadAfterPersistence");
    const paramsOpenBrace = paramsMatch.index + paramsMatch[0].length - 1;
    const paramsBody = readBalancedObjectLiteral(outerBody, paramsOpenBrace);
    // emitGenerateLeadAfterPersistence always emits "generate_lead" with params + form_version
    addKeys("generate_lead", [
      ...extractTopLevelObjectKeys(paramsBody),
      "form_version",
    ]);
  }

  return events;
}

describe("Item 1: GA4 v4-in-v3 event & param-key subset guard and step identity parity", () => {
  it("fails if any v4 wizard event name or param key is outside the v3 set and proves step_id/step_name identity", async () => {
    const [v3Source, v4Source, v4StepsSource] = await Promise.all([
      readFile(new URL("./start-order-wizard.tsx", import.meta.url), "utf8"),
      readFile(new URL("./start-order-wizard-v4.tsx", import.meta.url), "utf8"),
      readFile(new URL("./wizard-v4-steps.tsx", import.meta.url), "utf8"),
    ]);

    // No stray analytics emissions hidden inside step body components
    assert.doesNotMatch(
      v4StepsSource,
      /trackAnalyticsEvent\(|emitGenerateLeadAfterPersistence\(/,
    );

    const v3Events = extractWizardAnalyticsEvents(v3Source);
    const v4Events = extractWizardAnalyticsEvents(v4Source);

    // Include dynamic keys spread into v4 inquiry_step_completed via getStepCompletedAnalyticsParamsV4
    const sampleValues = createCompleteIntakeInquiry({
      budgetRange: "300-600",
      fulfillmentMethod: "delivery",
      eventDate: "2026-09-10",
      inspirationLinks: ["https://pinterest.com/pin/12345"],
    });
    const v4CompletedKeys = v4Events.get("inquiry_step_completed");
    assert.ok(v4CompletedKeys, "Expected inquiry_step_completed in v4 wizard");
    for (const stepId of INQUIRY_STEP_ORDER_V4) {
      for (const key of Object.keys(
        getStepCompletedAnalyticsParamsV4(stepId, sampleValues),
      )) {
        v4CompletedKeys.add(key);
      }
    }

    const expectedWizardEvents = [
      "generate_lead",
      "inquiry_back_clicked",
      "inquiry_started",
      "inquiry_step_completed",
      "inquiry_step_viewed",
      "inquiry_submission_error",
      "inquiry_validation_error",
    ];
    assert.deepEqual([...v3Events.keys()].sort(), expectedWizardEvents);
    assert.deepEqual([...v4Events.keys()].sort(), expectedWizardEvents);

    // Strict subset guard: every v4 event name and every v4 param key MUST exist in v3
    for (const [eventName, v4ParamKeys] of v4Events.entries()) {
      const v3ParamKeys = v3Events.get(eventName);
      assert.ok(
        v3ParamKeys,
        `v4 emits event "${eventName}" which is not emitted by v3`,
      );

      for (const paramKey of v4ParamKeys) {
        assert.equal(
          v3ParamKeys.has(paramKey),
          true,
          `v4 emits param "${paramKey}" on "${eventName}" which is not in v3 set [${[...v3ParamKeys].sort().join(", ")}]`,
        );
      }
    }

    // All 5 step_id and step_name values follow identical step content; only step_number and form_version differ
    const v3ById = new Map(
      inquiryAnalyticsSteps.map((step, index) => [
        step.id,
        { id: step.id, name: step.name, stepNumber: index + 1 },
      ]),
    );
    const v4ById = new Map(
      inquiryAnalyticsStepsV4.map((step) => [
        step.id,
        { id: step.id, name: step.name, stepNumber: step.stepNumber },
      ]),
    );

    const expectedV4Mapping: Array<
      readonly [string, string, number, number]
    > = [
      ["select_desserts", "Select Desserts", 2, 1],
      ["event_details", "Event Details", 1, 2],
      ["customize_items", "Customize Items", 3, 3],
      ["style_inspiration", "Style & Inspiration", 4, 4],
      ["review_submit", "Review & Submit", 5, 5],
    ];

    assert.equal(v3ById.size, 5);
    assert.equal(v4ById.size, 5);

    for (const [stepId, stepName, v3StepNumber, v4StepNumber] of expectedV4Mapping) {
      const v3Step = v3ById.get(stepId as (typeof inquiryAnalyticsSteps)[number]["id"]);
      const v4Step = v4ById.get(stepId as (typeof inquiryAnalyticsStepsV4)[number]["id"]);
      assert.ok(v3Step, `Missing v3 step ${stepId}`);
      assert.ok(v4Step, `Missing v4 step ${stepId}`);
      assert.equal(v3Step.name, stepName);
      assert.equal(v4Step.name, stepName);
      assert.equal(v3Step.stepNumber, v3StepNumber);
      assert.equal(v4Step.stepNumber, v4StepNumber);

      // Compare viewed event payloads by step_id: only step_number and form_version may differ
      const v3Viewed: Record<string, unknown> = {
        form_version: "inquiry_wizard_v3",
        page_path: "/start-order",
        step_id: v3Step.id,
        step_name: v3Step.name,
        step_number: v3Step.stepNumber,
      };
      const v4Viewed: Record<string, unknown> = {
        form_version: "inquiry_wizard_v4",
        page_path: "/start-order",
        step_id: v4Step.id,
        step_name: v4Step.name,
        step_number: v4Step.stepNumber,
      };

      const differingKeys = Object.keys(v4Viewed)
        .filter((key) => v3Viewed[key] !== v4Viewed[key])
        .sort();
      for (const diffKey of differingKeys) {
        assert.ok(
          diffKey === "form_version" || diffKey === "step_number",
          `Unexpected differing key "${diffKey}" on step "${stepId}"`,
        );
      }
      if (v3StepNumber !== v4StepNumber) {
        assert.deepEqual(differingKeys, ["form_version", "step_number"]);
      } else {
        assert.deepEqual(differingKeys, ["form_version"]);
      }
    }
  });
});

describe("Item 3: instagramHandle parity across v3, v4, DB persistence, and Netlify Forms", () => {
  it("normalizes v3 and v4 Instagram handles identically: blank becomes undefined (null in DB), a handle is kept, Netlify Forms omits it", async () => {
    const baseInquiry = createCompleteIntakeInquiry();

    const v3Untouched = normalizeInquiryFormValues({
      ...baseInquiry,
      instagramHandle: undefined,
    });
    const v3ClearedEmpty = normalizeInquiryFormValues({
      ...baseInquiry,
      instagramHandle: "",
    });
    const v3ClearedWhitespace = normalizeInquiryFormValues({
      ...baseInquiry,
      instagramHandle: "   ",
    });
    const v4BuiltFromUndefined = buildWizardV4Payload(
      { ...baseInquiry, instagramHandle: undefined },
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    ).values;
    const v4BuiltFromWhitespace = buildWizardV4Payload(
      { ...baseInquiry, instagramHandle: "   " },
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    ).values;
    const v4BuiltFromProfileUrl = buildWizardV4Payload(
      { ...baseInquiry, instagramHandle: "https://www.instagram.com/the_sweet_fork/" },
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    ).values;
    const v3BuiltFromProfileUrl = normalizeInquiryFormValues({
      ...baseInquiry,
      instagramHandle: "https://www.instagram.com/the_sweet_fork/",
    });

    assert.equal(v3Untouched.instagramHandle, undefined);
    assert.equal(v3ClearedEmpty.instagramHandle, undefined);
    assert.equal(v3ClearedWhitespace.instagramHandle, undefined);
    assert.equal(v4BuiltFromUndefined.instagramHandle, undefined);
    assert.equal(v4BuiltFromWhitespace.instagramHandle, undefined);
    assert.equal(v4BuiltFromProfileUrl.instagramHandle, "@the_sweet_fork");
    assert.equal(v4BuiltFromProfileUrl.instagramHandle, v3BuiltFromProfileUrl.instagramHandle);
    assert.equal(inquiryContactSchema.safeParse(v4BuiltFromProfileUrl).success, true);

    // Matches submit.ts:190 -> instagram_handle: parsed.data.instagramHandle ?? null
    const submitSource = await readFile(
      new URL("../../lib/inquiries/submit.ts", import.meta.url),
      "utf8",
    );
    assert.match(
      submitSource,
      /instagram_handle:\s*parsed\.data\.instagramHandle\s*\?\?\s*null/,
    );
    for (const candidate of [
      v3Untouched,
      v3ClearedEmpty,
      v3ClearedWhitespace,
      v4BuiltFromUndefined,
      v4BuiltFromWhitespace,
    ]) {
      assert.equal(candidate.instagramHandle ?? null, null);
    }

    // Netlify Forms bridge emits the 16 frozen fields and omits instagram_handle completely
    const serialized = serializeNetlifyFormsPayload({
      inquiryId: "inq-parity-1",
      referenceCode: "SF-PARITY1",
      customerName: v4BuiltFromUndefined.customerName,
      customerEmail: v4BuiltFromUndefined.customerEmail,
      customerPhone: v4BuiltFromUndefined.customerPhone ?? null,
      eventDate: v4BuiltFromUndefined.eventDate,
      eventType: v4BuiltFromUndefined.eventType,
      fulfillmentMethod: v4BuiltFromUndefined.fulfillmentMethod,
      budgetRange: v4BuiltFromUndefined.budgetRange,
      budgetFlexibility: v4BuiltFromUndefined.budgetFlexibility,
      additionalNotes: v4BuiltFromUndefined.additionalNotes,
      orderItems: v4BuiltFromUndefined.orderItems,
      origin: "https://thesweetfork.com",
    });
    const params = new URLSearchParams(serialized);
    const fieldNames = [...params.keys()];
    assert.equal(fieldNames.length, 16);
    assert.equal(
      fieldNames.some((name) => name.toLowerCase().includes("instagram")),
      false,
    );
  });
});

describe("Owner decisions: 2-week notice, wedding price minimum, no batch maximum", () => {
  function itemsOnly(orderItems: InquiryFormValues["orderItems"]): InquiryFormValues {
    return { ...createInitialWizardV4Values(), orderItems };
  }

  it("accepts any wedding serving count and large batches without a customer-facing cap", () => {
    for (const orderItems of [
      [{ productType: "wedding-cake", quantity: 1, weddingServings: 12 }],
      [{ productType: "diy-kit", quantity: 1, kitCount: 120 }],
      [{ productType: "cupcakes", quantity: 1, cupcakeCount: 600 }],
      [{ productType: "custom-cake", quantity: 1, servings: 750 }],
      [{ productType: "macarons", quantity: 1, macaronCount: 10_000 }],
    ] as InquiryFormValues["orderItems"][]) {
      assert.deepEqual(validateWizardV4Step("customize_items", itemsOnly(orderItems)), {});
      assert.equal(inquiryItemSchema.safeParse(orderItems[0]).success, true);
    }
  });

  it("keeps the 1 dozen minimum and asks for a count when one is missing", () => {
    const errors = validateWizardV4Step(
      "customize_items",
      itemsOnly([
        { productType: "cupcakes", quantity: 1, cupcakeCount: 11 },
        { productType: "diy-kit", quantity: 1 },
        { productType: "custom-cake", quantity: 1 },
      ] as InquiryFormValues["orderItems"]),
    );
    assert.equal(errors["orderItems.0.cupcakeCount"], "Cupcakes start at 1 dozen (12).");
    assert.equal(errors["orderItems.1.kitCount"], "Add how many kits you need.");
    assert.equal(errors["orderItems.2.servings"], "Add an estimated serving count.");
    assert.equal(
      getStepErrorMessageV4("customize_items", errors, [
        { productType: "cupcakes", quantity: 1 },
        { productType: "diy-kit", quantity: 1 },
        { productType: "custom-cake", quantity: 1 },
      ]),
      "Add servings for Custom Cakes, a count for Cupcakes, and a count for DIY Kits before continuing.",
    );
  });

  it("explains the technical ceiling kindly instead of a raw schema message", () => {
    const errors = validateWizardV4Step(
      "customize_items",
      itemsOnly([{ productType: "sugar-cookies", quantity: 1, cookieCount: 10_001 }] as InquiryFormValues["orderItems"]),
    );
    assert.match(errors["orderItems.0.cookieCount"], /For more than 10,000, enter 10,000 here and add the full number in your notes\./);
  });

  it("surfaces the $300 wedding minimum when the budget range sits below it", () => {
    const wedding = [{ productType: "wedding-cake", quantity: 1 }] as InquiryFormValues["orderItems"];
    const low = getV4BudgetGuidance(wedding, "under-150");
    assert.equal(low.startingPricesLine, "Starting prices: Wedding Cakes from $300.");
    assert.equal(
      low.belowRangeNote,
      "Wedding cakes start at $300. I'll still review your request and suggest the best fit for your budget.",
    );
    assert.equal(getV4BudgetGuidance(wedding, "300-600").belowRangeNote, null);
    assert.equal(getV4BudgetGuidance(wedding, "not-sure").belowRangeNote, null);

    const mixed = [
      { productType: "wedding-cake", quantity: 1 },
      { productType: "cupcakes", quantity: 1 },
    ] as InquiryFormValues["orderItems"];
    assert.equal(
      getV4BudgetGuidance(mixed, "150-300").belowRangeNote,
      "Together, your selections start at about $336. I'll suggest the best fit for your budget.",
    );

    const small = [
      { productType: "custom-cake", quantity: 1 },
      { productType: "macarons", quantity: 1 },
    ] as InquiryFormValues["orderItems"];
    const smallGuidance = getV4BudgetGuidance(small, "under-150", {
      "custom-cake": { startingAt: 80, name: "Custom Cakes" },
    });
    assert.equal(
      smallGuidance.startingPricesLine,
      "Starting prices: Custom Cakes from $80 and Macarons from $30 per dozen.",
    );
    assert.equal(smallGuidance.belowRangeNote, null);
    assert.deepEqual(getV4BudgetGuidance([], "under-150"), {
      startingPricesLine: null,
      belowRangeNote: null,
    });
  });

  it("speaks in first person and keeps rush terms visible for short-notice weddings", () => {
    const wedding = [{ productType: "wedding-cake", quantity: 1 }] as InquiryFormValues["orderItems"];
    const notice = getLeadTimeNotice("2026-08-10", wedding, "2026-08-01");
    assert.ok(notice);
    assert.match(notice.primaryMessage, /4 to 6 weeks ahead/);
    assert.match(notice.primaryMessage, /rush fee of up to 25%/);
    assert.match(notice.primaryMessage, /I'll confirm quickly\.$/);
    assert.doesNotMatch(notice.primaryMessage, /Melissa/);
    assert.equal(getLeadTimeNotice("2026-08-20", [], "2026-08-01"), null);
  });
});
