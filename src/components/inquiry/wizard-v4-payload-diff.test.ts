import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve as resolvePath } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { GalleryItem, ProductType } from "@/types/domain";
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
  INQUIRY_FORM_VERSION,
  buildAnalyticsEventPayload,
  createInquiryAnalyticsSession,
  emitGenerateLeadAfterPersistence,
  getLeadTimeBucket,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/analytics/events.ts");
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
const { submitInquiryRequest } = await import("../../lib/inquiries/client-submit.ts");
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
const { createDefaultInquiryItem } = await import("../../lib/inquiries/config.ts");
const {
  applyGalleryInquiryContext,
  getGalleryInquiryContext,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/inquiries/gallery-context.ts");
const {
  createEmptyInquiryValues,
  getMinimumInquiryDate,
  inquirySchema,
  normalizeInquiryFormValues,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/validations/inquiry.ts");
const {
  MAX_INSPIRATION_NOTES_LENGTH,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../lib/validations/inquiry-limits.ts");
const {
  budgetFlexibilityValues,
  budgetRangeValues,
  productTypes,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("../../types/domain.ts");
const {
  createWizardDraft,
  wizardDraftStorageKey,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("./wizard-state.ts");
const {
  WIZARD_DRAFT_V2_STORAGE_KEY,
  WIZARD_DRAFT_V2_TTL_MS,
  buildWizardV4Payload,
  clearStoredWizardDraftV2,
  createEmptyWizardV4Logistics,
  createInitialWizardV4Values,
  createWizardDraftV2,
  findStepIdForErrorsV4,
  getLeadTimeNotice,
  getStepCompletedAnalyticsParamsV4,
  getStepErrorMessageV4,
  hasMeaningfulWizardV4State,
  readStoredWizardDraftV2,
  serializeFlavorNotes,
  validateWizardV4Step,
  writeStoredWizardDraftV2,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} = await import("./wizard-v4-helpers.ts");

const productTypeSet = new Set<string>(productTypes);
const budgetRangeSet = new Set<string>(budgetRangeValues);
const budgetFlexibilitySet = new Set<string>(budgetFlexibilityValues);
const fulfillmentMethodSet = new Set<string>(["pickup", "delivery"]);
const preferredContactSet = new Set<string>(["email", "text", "phone"]);
const shapeSet = new Set<string>([
  "round",
  "heart",
  "sheet",
  "tiered",
  "mini",
  "assorted",
]);
const icingStyleSet = new Set<string>([
  "buttercream",
  "fondant",
  "textured",
  "painted",
  "mixed",
]);

function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  const y = String(utc.getUTCFullYear()).padStart(4, "0");
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    has(key: string) {
      return store.has(key);
    },
  };
}

type SubmissionRequestBody = {
  honeypotValue: string;
  startedAt: number;
  values: InquiryFormValues;
};

type AllowedDiffPath =
  | "values.preferredContact"
  | "values.deliveryZip"
  | "values.additionalNotes"
  | `values.orderItems[${number}].colorPalette`
  | `values.orderItems[${number}].flavorNotes`;

function collectPayloadDiffs(
  oldBody: SubmissionRequestBody,
  newBody: SubmissionRequestBody,
): Array<{ path: string; oldValue: unknown; newValue: unknown }> {
  const diffs: Array<{ path: string; oldValue: unknown; newValue: unknown }> = [];

  const oldTopKeys = Object.keys(oldBody).sort();
  const newTopKeys = Object.keys(newBody).sort();
  assert.deepEqual(newTopKeys, oldTopKeys, "Top-level request body keys must match");

  if (oldBody.honeypotValue !== newBody.honeypotValue) {
    diffs.push({
      path: "honeypotValue",
      oldValue: oldBody.honeypotValue,
      newValue: newBody.honeypotValue,
    });
  }

  if (oldBody.startedAt !== newBody.startedAt) {
    diffs.push({
      path: "startedAt",
      oldValue: oldBody.startedAt,
      newValue: newBody.startedAt,
    });
  }

  const oldValKeys = Object.keys(oldBody.values).sort();
  const newValKeys = Object.keys(newBody.values).sort();
  assert.deepEqual(newValKeys, oldValKeys, "values key set must match");

  for (const key of oldValKeys as Array<keyof InquiryFormValues>) {
    if (key === "orderItems") {
      assert.equal(
        newBody.values.orderItems.length,
        oldBody.values.orderItems.length,
        "orderItems length must match",
      );

      for (let i = 0; i < oldBody.values.orderItems.length; i += 1) {
        const oldItem = oldBody.values.orderItems[i];
        const newItem = newBody.values.orderItems[i];
        const oldItemKeys = Object.keys(oldItem).sort();
        const newItemKeys = Object.keys(newItem).sort();
        assert.deepEqual(
          newItemKeys,
          oldItemKeys,
          `orderItems[${i}] key set must match`,
        );

        for (const itemKey of oldItemKeys as Array<
          keyof InquiryFormValues["orderItems"][number]
        >) {
          const oldV = oldItem[itemKey];
          const newV = newItem[itemKey];
          if (oldV !== undefined && newV !== undefined) {
            assert.equal(
              typeof newV,
              typeof oldV,
              `JS type mismatch at values.orderItems[${i}].${itemKey}`,
            );
          }
          if (oldV !== newV) {
            diffs.push({
              path: `values.orderItems[${i}].${itemKey}`,
              oldValue: oldV,
              newValue: newV,
            });
          }
        }
      }
      continue;
    }

    const oldV = oldBody.values[key];
    const newV = newBody.values[key];

    if (oldV !== undefined && newV !== undefined) {
      assert.equal(typeof newV, typeof oldV, `JS type mismatch at values.${key}`);
      if (Array.isArray(oldV) || Array.isArray(newV)) {
        assert.equal(
          Array.isArray(newV),
          Array.isArray(oldV),
          `Array shape mismatch at values.${key}`,
        );
      }
    }

    if (JSON.stringify(oldV) !== JSON.stringify(newV)) {
      diffs.push({
        path: `values.${key}`,
        oldValue: oldV,
        newValue: newV,
      });
    }
  }

  return diffs;
}

function assertValidEnums(values: InquiryFormValues) {
  assert.ok(
    fulfillmentMethodSet.has(values.fulfillmentMethod),
    `Invalid fulfillmentMethod: ${values.fulfillmentMethod}`,
  );
  assert.ok(
    budgetRangeSet.has(values.budgetRange),
    `Invalid budgetRange: ${values.budgetRange}`,
  );
  assert.ok(
    budgetFlexibilitySet.has(values.budgetFlexibility),
    `Invalid budgetFlexibility: ${values.budgetFlexibility}`,
  );
  assert.ok(
    preferredContactSet.has(values.preferredContact),
    `Invalid preferredContact: ${values.preferredContact}`,
  );

  for (const item of values.orderItems) {
    assert.ok(
      productTypeSet.has(item.productType),
      `Invalid productType: ${item.productType}`,
    );
    if (item.shape !== undefined) {
      assert.ok(shapeSet.has(item.shape), `Invalid shape: ${item.shape}`);
    }
    if (item.icingStyle !== undefined) {
      assert.ok(
        icingStyleSet.has(item.icingStyle),
        `Invalid icingStyle: ${item.icingStyle}`,
      );
    }
  }
}

const todayDateKey = getMinimumInquiryDate();
const futureDate30 = addDaysToDateKey(todayDateKey, 30);
const futureDate20 = addDaysToDateKey(todayDateKey, 20);
const futureDate5 = addDaysToDateKey(todayDateKey, 5);
const futureDate1 = addDaysToDateKey(todayDateKey, 1);

function createValidV3Values(
  overrides: Partial<InquiryFormValues> = {},
): InquiryFormValues {
  return {
    ...createEmptyInquiryValues(),
    eventType: "Birthday",
    eventDate: futureDate30,
    guestCount: 20,
    fulfillmentMethod: "pickup",
    budgetRange: "not-sure",
    budgetFlexibility: "moderate",
    orderItems: [
      {
        productType: "custom-cake",
        quantity: 1,
        servings: 20,
      },
    ],
    customerName: "Claire Bennett",
    customerEmail: "claire@example.com",
    customerPhone: "(801) 555-0148",
    preferredContact: "email",
    ...overrides,
  };
}

function createValidV4Values(
  overrides: Partial<InquiryFormValues> = {},
): InquiryFormValues {
  return {
    ...createInitialWizardV4Values(),
    eventType: "Birthday",
    eventDate: futureDate30,
    guestCount: 20,
    fulfillmentMethod: "pickup",
    budgetRange: "not-sure",
    budgetFlexibility: "moderate",
    orderItems: [
      {
        productType: "custom-cake",
        quantity: 1,
        servings: 20,
      },
    ],
    customerName: "Claire Bennett",
    customerEmail: "claire@example.com",
    customerPhone: "(801) 555-0148",
    ...overrides,
  };
}

describe("Spec 11.2 Payload-Diff Contract (v3 vs v4)", () => {
  const fixedStartedAt = 1_760_000_000_000;

  type DiffFixture = {
    name: string;
    oldInput: InquiryFormValues;
    newInput: InquiryFormValues;
    logistics?: WizardV4Logistics;
    freeTextNote?: string;
    linkFallbackEnabled?: boolean;
    expectedAllowedDiffs: AllowedDiffPath[];
    assertExtra?: (
      oldBody: SubmissionRequestBody,
      newBody: SubmissionRequestBody,
    ) => void;
  };

  const fixtures: DiffFixture[] = [
    {
      name: "pickup custom cake with untouched defaults",
      oldInput: createValidV3Values(),
      newInput: createValidV4Values(),
      expectedAllowedDiffs: ["values.preferredContact"],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.preferredContact, "email");
        assert.equal(newBody.values.preferredContact, "text");
        assert.equal(oldBody.values.budgetFlexibility, "moderate");
        assert.equal(newBody.values.budgetFlexibility, "moderate");
        assert.equal(oldBody.values.additionalNotes, undefined);
        assert.equal(newBody.values.additionalNotes, undefined);
      },
    },
    {
      name: "delivery multi-product with overall color palette propagation and flavor chip string",
      oldInput: createValidV3Values({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
        budgetRange: "300-600",
        preferredContact: "text",
        colorPalette: "Pastels - blush and sage",
        orderItems: [
          {
            productType: "custom-cake",
            quantity: 1,
            servings: 30,
            flavorNotes: "Vanilla, Lemon",
          },
          {
            productType: "cupcakes",
            quantity: 1,
            cupcakeCount: 24,
            flavorNotes: "Chocolate",
          },
          {
            productType: "sugar-cookies",
            quantity: 1,
            cookieCount: 24,
            flavorNotes: "Classic sugar",
          },
        ],
      }),
      newInput: createValidV4Values({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
        budgetRange: "300-600",
        preferredContact: "text",
        colorPalette: "Pastels - blush and sage",
        orderItems: [
          {
            productType: "custom-cake",
            quantity: 1,
            servings: 30,
            flavorNotes: serializeFlavorNotes(
              ["Vanilla", "Lemon"],
              "Raspberry compote filling",
            ),
          },
          {
            productType: "cupcakes",
            quantity: 1,
            cupcakeCount: 24,
            flavorNotes: "Chocolate",
          },
          {
            productType: "sugar-cookies",
            quantity: 1,
            cookieCount: 24,
            flavorNotes: "Classic sugar",
          },
        ],
      }),
      expectedAllowedDiffs: [
        "values.orderItems[0].colorPalette",
        "values.orderItems[0].flavorNotes",
        "values.orderItems[1].colorPalette",
        "values.orderItems[2].colorPalette",
      ],
      assertExtra: (_oldBody, newBody) => {
        for (const item of newBody.values.orderItems) {
          assert.equal(item.colorPalette, "Pastels - blush and sage");
        }
        assert.equal(
          newBody.values.orderItems[0].flavorNotes,
          "Vanilla, Lemon. Raspberry compote filling",
        );
      },
    },
    {
      name: "wedding cake with 150 servings and explicit email preference",
      oldInput: createValidV3Values({
        eventType: "Wedding",
        guestCount: 150,
        budgetRange: "1000-2000",
        preferredContact: "email",
        orderItems: [
          {
            productType: "wedding-cake",
            quantity: 1,
            weddingServings: 150,
            tiers: 3,
          },
        ],
      }),
      newInput: createValidV4Values({
        eventType: "Wedding",
        guestCount: 150,
        budgetRange: "1000-2000",
        preferredContact: "email",
        orderItems: [
          {
            productType: "wedding-cake",
            quantity: 1,
            weddingServings: 150,
            tiers: 3,
          },
        ],
      }),
      expectedAllowedDiffs: [],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.orderItems[0].weddingServings, 150);
        assert.equal(newBody.values.orderItems[0].weddingServings, 150);
        assert.equal(newBody.values.orderItems[0].servings, undefined);
      },
    },
    {
      name: "budgetFlexibility firm matches identically in both payloads",
      oldInput: createValidV3Values({
        budgetRange: "150-300",
        budgetFlexibility: "firm",
        preferredContact: "phone",
      }),
      newInput: createValidV4Values({
        budgetRange: "150-300",
        budgetFlexibility: "firm",
        preferredContact: "phone",
      }),
      expectedAllowedDiffs: [],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.budgetFlexibility, "firm");
        assert.equal(newBody.values.budgetFlexibility, "firm");
      },
    },
    {
      name: "budgetFlexibility open matches identically in both payloads",
      oldInput: createValidV3Values({
        budgetRange: "600-1000",
        budgetFlexibility: "open",
        preferredContact: "text",
      }),
      newInput: createValidV4Values({
        budgetRange: "600-1000",
        budgetFlexibility: "open",
        preferredContact: "text",
      }),
      expectedAllowedDiffs: [],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.budgetFlexibility, "open");
        assert.equal(newBody.values.budgetFlexibility, "open");
      },
    },
    {
      name: "links present produces identical normalized inspirationLinks",
      oldInput: createValidV3Values({
        preferredContact: "text",
        inspirationLinks: [
          "pinterest.com/sweetfork/spring-cake",
          "https://www.instagram.com/p/ABC123/",
        ],
        inspirationText: "Soft textured buttercream with fresh berries",
      }),
      newInput: createValidV4Values({
        preferredContact: "text",
        inspirationLinks: [
          "pinterest.com/sweetfork/spring-cake",
          "https://www.instagram.com/p/ABC123/",
        ],
        inspirationText: "Soft textured buttercream with fresh berries",
      }),
      expectedAllowedDiffs: [],
      assertExtra: (oldBody, newBody) => {
        assert.deepEqual(newBody.values.inspirationLinks, [
          "https://pinterest.com/sweetfork/spring-cake",
          "https://www.instagram.com/p/ABC123/",
        ]);
        assert.deepEqual(
          newBody.values.inspirationLinks,
          oldBody.values.inspirationLinks,
        );
      },
    },
    {
      name: "pickup clears stale deliveryZip in v4 while v3 left it intact",
      oldInput: createValidV3Values({
        fulfillmentMethod: "pickup",
        deliveryZip: "84010",
        preferredContact: "text",
      }),
      newInput: createValidV4Values({
        fulfillmentMethod: "pickup",
        deliveryZip: "84010",
        preferredContact: "text",
      }),
      expectedAllowedDiffs: ["values.deliveryZip"],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.deliveryZip, "84010");
        assert.equal(newBody.values.deliveryZip, undefined);
      },
    },
    {
      name: "Phase 1B empty sends undefined additionalNotes in both",
      oldInput: createValidV3Values({
        preferredContact: "text",
        additionalNotes: undefined,
      }),
      newInput: createValidV4Values({
        preferredContact: "text",
        additionalNotes: undefined,
      }),
      logistics: createEmptyWizardV4Logistics(),
      expectedAllowedDiffs: [],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.additionalNotes, undefined);
        assert.equal(newBody.values.additionalNotes, undefined);
      },
    },
    {
      name: "Phase 1B populated adds structured lines to additionalNotes only",
      oldInput: createValidV3Values({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
        preferredContact: "text",
        additionalNotes: "Gate code is 4412.",
      }),
      newInput: createValidV4Values({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
        preferredContact: "text",
      }),
      logistics: {
        timeWindow: "midday",
        venueAddress: "123 Main Street, Bountiful",
        allergyNotes: "Nut allergy in the family",
      },
      freeTextNote: "Gate code is 4412.",
      expectedAllowedDiffs: ["values.additionalNotes"],
      assertExtra: (oldBody, newBody) => {
        assert.equal(oldBody.values.additionalNotes, "Gate code is 4412.");
        assert.equal(
          newBody.values.additionalNotes,
          "Preferred time: Midday (12 to 3 p.m.)\nDelivery address or venue: 123 Main Street, Bountiful\nAllergy or ingredient notes: Nut allergy in the family\n\nGate code is 4412.",
        );
      },
    },
  ];

  for (const fixture of fixtures) {
    it(`verifies payload parity for: ${fixture.name}`, () => {
      const oldBody: SubmissionRequestBody = {
        honeypotValue: "",
        startedAt: fixedStartedAt,
        values: normalizeInquiryFormValues(fixture.oldInput),
      };

      const builtV4 = buildWizardV4Payload(
        fixture.newInput,
        fixture.logistics ?? createEmptyWizardV4Logistics(),
        {
          linkFallbackEnabled: fixture.linkFallbackEnabled ?? true,
          freeTextNote: fixture.freeTextNote,
        },
      );

      const newBody: SubmissionRequestBody = {
        honeypotValue: "",
        startedAt: fixedStartedAt,
        values: builtV4.values,
      };

      assert.equal(
        inquirySchema.safeParse(oldBody.values).success,
        true,
        `Old payload should pass inquirySchema for "${fixture.name}"`,
      );
      assert.equal(
        inquirySchema.safeParse(newBody.values).success,
        true,
        `New payload should pass inquirySchema for "${fixture.name}"`,
      );

      assertValidEnums(oldBody.values);
      assertValidEnums(newBody.values);

      const diffs = collectPayloadDiffs(oldBody, newBody);
      const actualDiffPaths = diffs.map((entry) => entry.path).sort();
      const expectedPaths = [...fixture.expectedAllowedDiffs].sort();

      // budgetFlexibility must NEVER differ between equivalent answers
      assert.equal(
        actualDiffPaths.includes("values.budgetFlexibility"),
        false,
        "budgetFlexibility is NOT an allowed difference",
      );

      assert.deepEqual(
        actualDiffPaths,
        expectedPaths,
        `Unexpected payload diffs for "${fixture.name}": ${JSON.stringify(diffs)}`,
      );

      fixture.assertExtra?.(oldBody, newBody);
    });
  }

  it("serializes identical wire envelope keys through submitInquiryRequest", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          inquiryId: "inq-12345678",
          persisted: true,
          referenceCode: "SF-INQ12345",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const oldValues = normalizeInquiryFormValues(
      createValidV3Values({ preferredContact: "text" }),
    );
    const { values: newValues } = buildWizardV4Payload(
      createValidV4Values(),
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    );

    await submitInquiryRequest({
      fetchImpl: mockFetch,
      honeypotValue: "",
      startedAt: fixedStartedAt,
      values: oldValues,
    });
    await submitInquiryRequest({
      fetchImpl: mockFetch,
      honeypotValue: "",
      startedAt: fixedStartedAt,
      values: newValues,
    });

    assert.equal(capturedBodies.length, 2);
    assert.deepEqual(
      Object.keys(capturedBodies[1]).sort(),
      Object.keys(capturedBodies[0]).sort(),
    );
    assert.deepEqual(capturedBodies[1], capturedBodies[0]);
  });
});

describe("Spec 11.3 Full 18-Row Verification Matrix", () => {
  it("Row 1: Pickup, single custom cake, 20 guests, untouched budget/flexibility, no links, no Phase 1B", () => {
    const input = createValidV4Values({
      guestCount: 20,
      fulfillmentMethod: "pickup",
      orderItems: [{ productType: "custom-cake", quantity: 1, servings: 20 }],
    });

    const { values } = buildWizardV4Payload(input, createEmptyWizardV4Logistics(), {
      linkFallbackEnabled: true,
    });

    assert.equal(values.orderItems[0].servings, 20);
    assert.equal(values.budgetRange, "not-sure");
    assert.equal(values.budgetFlexibility, "moderate");
    assert.equal(values.deliveryZip, undefined);
    assert.equal(values.instagramHandle, undefined);
    assert.equal(values.additionalNotes, undefined);
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 2: Delivery, multi-product (cake + cupcakes + cookies), ZIP 84010", () => {
    const missingCountsInput = createValidV4Values({
      fulfillmentMethod: "delivery",
      deliveryZip: "84010",
      colorPalette: "Pastels - sage and ivory",
      orderItems: [
        { productType: "custom-cake", quantity: 1, servings: 24 },
        { productType: "cupcakes", quantity: 1 },
        { productType: "sugar-cookies", quantity: 1 },
      ],
    });

    const customizeErrors = validateWizardV4Step(
      "customize_items",
      missingCountsInput,
    );
    assert.ok(customizeErrors["orderItems.1.cupcakeCount"]);
    assert.ok(customizeErrors["orderItems.2.cookieCount"]);

    const namedMessage = getStepErrorMessageV4(
      "customize_items",
      customizeErrors,
      missingCountsInput.orderItems,
    );
    assert.equal(
      namedMessage,
      "Add a count for Cupcakes and a count for Sugar Cookies before continuing.",
    );

    const completeInput = createValidV4Values({
      fulfillmentMethod: "delivery",
      deliveryZip: "84010",
      colorPalette: "Pastels - sage and ivory",
      orderItems: [
        { productType: "custom-cake", quantity: 1, servings: 24 },
        { productType: "cupcakes", quantity: 1, cupcakeCount: 24 },
        { productType: "sugar-cookies", quantity: 1, cookieCount: 36 },
      ],
    });

    assert.deepEqual(validateWizardV4Step("customize_items", completeInput), {});
    const { values } = buildWizardV4Payload(
      completeInput,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    );

    assert.equal(values.deliveryZip, "84010");
    assert.equal(values.orderItems[0].servings, 24);
    assert.equal(values.orderItems[1].cupcakeCount, 24);
    assert.equal(values.orderItems[2].cookieCount, 36);
    assert.equal(values.orderItems[0].colorPalette, "Pastels - sage and ivory");
    assert.equal(values.orderItems[1].colorPalette, "Pastels - sage and ivory");
    assert.equal(values.orderItems[2].colorPalette, "Pastels - sage and ivory");
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 3: Wedding cake, 150 guests, no serving minimum, and <28 days notice", () => {
    const smallWeddingInput = createValidV4Values({
      eventType: "Wedding",
      orderItems: [{ productType: "wedding-cake", quantity: 1, weddingServings: 10 }],
    });
    assert.deepEqual(validateWizardV4Step("customize_items", smallWeddingInput), {});
    assert.equal(
      inquirySchema.safeParse(
        buildWizardV4Payload(smallWeddingInput, createEmptyWizardV4Logistics(), {
          linkFallbackEnabled: true,
        }).values,
      ).success,
      true,
    );

    const missingServingsInput = createValidV4Values({
      eventType: "Wedding",
      orderItems: [{ productType: "wedding-cake", quantity: 1 }],
    });
    const missingErrors = validateWizardV4Step("customize_items", missingServingsInput);
    assert.equal(
      missingErrors["orderItems.0.weddingServings"],
      "Add an estimated serving count.",
    );
    assert.equal(missingErrors["orderItems.0.servings"], undefined);

    const validWeddingInput = createValidV4Values({
      eventType: "Wedding",
      eventDate: futureDate20,
      guestCount: 150,
      orderItems: [
        { productType: "wedding-cake", quantity: 1, weddingServings: 150 },
      ],
    });

    const notice = getLeadTimeNotice(
      validWeddingInput.eventDate,
      validWeddingInput.orderItems,
      todayDateKey,
    );
    assert.equal(
      notice?.primaryMessage,
      "Wedding cakes are best booked 4 to 6 weeks ahead. Send your request and I'll confirm availability.",
    );
    assert.equal(notice?.urgentLine, undefined);

    const { values } = buildWizardV4Payload(
      validWeddingInput,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    );
    assert.equal(values.orderItems[0].weddingServings, 150);
    assert.equal(values.orderItems[0].servings, undefined);
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 4: Date 5 days out shows exact rush notice, does not block, and matches getLeadTimeBucket", () => {
    const input = createValidV4Values({
      eventDate: futureDate5,
    });

    const notice = getLeadTimeNotice(input.eventDate, input.orderItems, todayDateKey);
    assert.equal(
      notice?.primaryMessage,
      "Your date is less than 2 weeks away, so this would be a rush order. Rush orders depend on availability and can include a rush fee of up to 25%. Send your request and I'll confirm quickly.",
    );
    assert.equal(notice?.urgentLine, undefined);

    assert.deepEqual(validateWizardV4Step("event_details", input), {});
    const { values } = buildWizardV4Payload(input, createEmptyWizardV4Logistics(), {
      linkFallbackEnabled: true,
    });
    assert.equal(inquirySchema.safeParse(values).success, true);

    const analyticsParams = getStepCompletedAnalyticsParamsV4(
      "event_details",
      values,
    );
    assert.equal(
      analyticsParams.lead_time_bucket,
      getLeadTimeBucket(futureDate5),
    );
  });

  it("Row 5: Date tomorrow (<= 2 days) shows rush notice plus text-us line with (801) 739-4168 and does not block", () => {
    const input = createValidV4Values({
      eventDate: futureDate1,
    });

    const notice = getLeadTimeNotice(input.eventDate, input.orderItems, todayDateKey);
    assert.equal(
      notice?.primaryMessage,
      "Your date is less than 2 weeks away, so this would be a rush order. Rush orders depend on availability and can include a rush fee of up to 25%. Send your request and I'll confirm quickly.",
    );
    assert.equal(
      notice?.urgentLine,
      "For events in the next 2 days, texting me at (801) 739-4168 is the fastest way to check.",
    );

    assert.deepEqual(validateWizardV4Step("event_details", input), {});
    const { values } = buildWizardV4Payload(input, createEmptyWizardV4Logistics(), {
      linkFallbackEnabled: true,
    });
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 6: Links on with 2 links sets inspirationLinks length 2 and has_inspiration_links true", () => {
    const input = createValidV4Values({
      inspirationLinks: [
        "pinterest.com/sweetfork/cake-1",
        "https://www.instagram.com/p/XYZ789/",
      ],
    });

    const { values, linksPausedNoteVisible } = buildWizardV4Payload(
      input,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    );

    assert.equal(linksPausedNoteVisible, false);
    assert.equal(values.inspirationLinks.length, 2);
    assert.deepEqual(
      getStepCompletedAnalyticsParamsV4("style_inspiration", values),
      {
        selected_product_count: 1,
        has_inspiration_links: true,
      },
    );
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 7: Links flag off with draft links never errors or bounces, appends when room else preserves text and flags note", () => {
    const shortTextInput = createValidV4Values({
      inspirationLinks: [
        "pinterest.com/sweetfork/board-a",
        "not even a valid link if flag were on",
      ],
      inspirationText: "Soft garden buttercream",
    });

    const styleErrors = validateWizardV4Step(
      "style_inspiration",
      shortTextInput,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: false },
    );
    assert.deepEqual(styleErrors, {});

    const reviewErrors = validateWizardV4Step(
      "review_submit",
      shortTextInput,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: false },
    );
    assert.equal(reviewErrors.inspirationLinks, undefined);
    assert.notEqual(findStepIdForErrorsV4(reviewErrors), "style_inspiration");

    const appended = buildWizardV4Payload(
      shortTextInput,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: false },
    );
    assert.deepEqual(appended.values.inspirationLinks, []);
    assert.equal(appended.linksPausedNoteVisible, false);
    assert.equal(
      appended.values.inspirationText,
      "Soft garden buttercream\n\nLinks:\nhttps://pinterest.com/sweetfork/board-a\nnot even a valid link if flag were on",
    );
    assert.equal(inquirySchema.safeParse(appended.values).success, true);

    const fullText = "A".repeat(MAX_INSPIRATION_NOTES_LENGTH - 10);
    const fullTextInput = createValidV4Values({
      inspirationLinks: ["https://pinterest.com/sweetfork/very-long-board-path"],
      inspirationText: fullText,
    });
    const paused = buildWizardV4Payload(
      fullTextInput,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: false },
    );
    assert.deepEqual(paused.values.inspirationLinks, []);
    assert.equal(paused.linksPausedNoteVisible, true);
    assert.equal(paused.values.inspirationText, fullText);
    assert.equal(inquirySchema.safeParse(paused.values).success, true);
  });

  it("Row 8: No links, no notes, no Phase 1B leaves inspirationLinks empty and optional text fields undefined", () => {
    const input = createValidV4Values({
      inspirationLinks: [],
      inspirationText: undefined,
      additionalNotes: undefined,
    });

    const { values } = buildWizardV4Payload(input, createEmptyWizardV4Logistics(), {
      linkFallbackEnabled: true,
    });

    assert.deepEqual(values.inspirationLinks, []);
    assert.equal(values.inspirationText, undefined);
    assert.equal(values.additionalNotes, undefined);
    assert.equal(
      getStepCompletedAnalyticsParamsV4("style_inspiration", values)
        .has_inspiration_links,
      false,
    );
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 9: Draft restore (localStorage v2) restores stepId, logistics chips, and enforces 14-day TTL", () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const savedMs = Date.UTC(2026, 7, 1, 12, 0, 0);
    const savedAt = new Date(savedMs).toISOString();

    const draft = createWizardDraftV2({
      currentStepId: "customize_items",
      activeItemType: "custom-cake",
      values: createValidV4Values({
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
      }),
      logistics: {
        timeWindow: "midday",
        venueAddress: "123 Main Street, Bountiful",
        allergyNotes: "Nut allergy, no artificial coloring",
      },
      freeTextNote: "Call on arrival.",
      savedAt,
    });

    assert.equal(writeStoredWizardDraftV2(draft, { localStorage }), true);

    const restored = readStoredWizardDraftV2({
      localStorage,
      sessionStorage,
      nowMs: savedMs + WIZARD_DRAFT_V2_TTL_MS - 1_000,
    });
    assert.ok(restored);
    assert.equal(restored.currentStepId, "customize_items");
    assert.equal(restored.activeItemType, "custom-cake");
    assert.equal(restored.logistics.timeWindow, "midday");
    assert.equal(restored.logistics.venueAddress, "123 Main Street, Bountiful");
    assert.equal(restored.logistics.allergyNotes, "Nut allergy, no artificial coloring");
    assert.equal(restored.freeTextNote, "Call on arrival.");

    const expired = readStoredWizardDraftV2({
      localStorage,
      sessionStorage,
      nowMs: savedMs + WIZARD_DRAFT_V2_TTL_MS + 1,
    });
    assert.equal(expired, null);
    assert.equal(localStorage.has(WIZARD_DRAFT_V2_STORAGE_KEY), false);
  });

  it("Row 10: Old sessionStorage draft at step index 3 migrates to style_inspiration, preserves preferredContact, deletes old key", () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const legacyDraft = createWizardDraft({
      currentStep: 3,
      activeItemType: "custom-cake",
      values: createValidV3Values({
        preferredContact: "email",
      }),
    });
    sessionStorage.setItem(wizardDraftStorageKey, JSON.stringify(legacyDraft));

    const migrated = readStoredWizardDraftV2({ localStorage, sessionStorage });
    assert.ok(migrated);
    assert.equal(migrated.currentStepId, "style_inspiration");
    assert.notEqual(migrated.currentStepId, "event_details");
    assert.equal(migrated.values.preferredContact, "email");
    assert.equal(sessionStorage.has(wizardDraftStorageKey), false);
    assert.equal(localStorage.has(WIZARD_DRAFT_V2_STORAGE_KEY), true);
  });

  it("Row 11: Start over / empty state detection and v2 draft clear", () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const initialValues = createInitialWizardV4Values();
    const emptyLogistics = createEmptyWizardV4Logistics();

    assert.equal(initialValues.preferredContact, "text");
    assert.equal(hasMeaningfulWizardV4State(initialValues, emptyLogistics), false);

    assert.equal(
      hasMeaningfulWizardV4State(
        { ...initialValues, eventType: "Birthday" },
        emptyLogistics,
      ),
      true,
    );
    assert.equal(
      hasMeaningfulWizardV4State(initialValues, {
        ...emptyLogistics,
        timeWindow: "afternoon",
      }),
      true,
    );
    assert.equal(
      hasMeaningfulWizardV4State(initialValues, emptyLogistics, "Extra note"),
      true,
    );

    writeStoredWizardDraftV2(
      createWizardDraftV2({
        currentStepId: "event_details",
        activeItemType: null,
        values: initialValues,
        logistics: emptyLogistics,
      }),
      { localStorage },
    );
    sessionStorage.setItem(wizardDraftStorageKey, "{}");

    clearStoredWizardDraftV2({ localStorage, sessionStorage });
    assert.equal(localStorage.has(WIZARD_DRAFT_V2_STORAGE_KEY), false);
    assert.equal(sessionStorage.has(wizardDraftStorageKey), false);
  });

  it("Row 12: Submission paused contract allows submission_paused and does not consume lead guard", () => {
    const session = createInquiryAnalyticsSession();
    const payload = buildAnalyticsEventPayload("inquiry_submission_error", {
      error_category: "submission_paused",
      form_version: INQUIRY_FORM_VERSION,
      page_path: "/start-order",
      step_id: "review_submit",
      step_name: "Review & Submit",
      step_number: 5,
    });

    assert.deepEqual(payload, {
      eventName: "inquiry_submission_error",
      params: {
        error_category: "submission_paused",
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: "review_submit",
        step_name: "Review & Submit",
        step_number: 5,
      },
    });
    assert.equal(session.generateLeadSent, false);

    const emitted: Array<{ eventName: string; params?: Record<string, unknown> }> =
      [];
    assert.equal(
      emitGenerateLeadAfterPersistence({
        confirmation: null,
        emit: (eventName, params) => {
          emitted.push({ eventName, params });
          return true;
        },
        params: { page_path: "/start-order" },
        session,
      }),
      false,
    );
    assert.equal(session.generateLeadSent, false);
    assert.equal(emitted.length, 0);
  });

  it("Row 13: Server error contract allows submission_failed and leaves lead guard open for confirmed retry", async () => {
    const session = createInquiryAnalyticsSession();
    const errorPayload = buildAnalyticsEventPayload("inquiry_submission_error", {
      error_category: "submission_failed",
      form_version: INQUIRY_FORM_VERSION,
      page_path: "/start-order",
      step_id: "review_submit",
      step_name: "Review & Submit",
      step_number: 5,
    });

    assert.equal(errorPayload?.params.error_category, "submission_failed");

    const { values } = buildWizardV4Payload(
      createValidV4Values(),
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    );

    await assert.rejects(
      submitInquiryRequest({
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: "Temporary outage" }), {
            status: 500,
          }),
        honeypotValue: "",
        startedAt: Date.now() - 10_000,
        values,
      }),
      /Temporary outage/,
    );
    assert.equal(session.generateLeadSent, false);

    const confirmed = await submitInquiryRequest({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            inquiryId: "inq-retry-001",
            persisted: true,
            referenceCode: "SF-RETRY001",
          }),
          { status: 200 },
        ),
      honeypotValue: "",
      startedAt: Date.now() - 10_000,
      values,
    });

    let emitCount = 0;
    assert.equal(
      emitGenerateLeadAfterPersistence({
        confirmation: confirmed,
        emit: () => {
          emitCount += 1;
          return true;
        },
        params: { page_path: "/start-order" },
        session,
      }),
      true,
    );
    assert.equal(emitCount, 1);
    assert.equal(session.generateLeadSent, true);
  });

  it("Row 14: Double-tap / session lead guard fires at most once and carries inquiry_wizard_v4 when flag is on", () => {
    const session = createInquiryAnalyticsSession();
    const emitted: Array<{ eventName: string; params?: Record<string, unknown> }> =
      [];
    const confirmation = {
      inquiryId: "inq-double-tap-001",
      persisted: true,
      referenceCode: "SF-DOUBLE01",
    };

    assert.equal(
      emitGenerateLeadAfterPersistence({
        confirmation,
        emit: (eventName, params) => {
          emitted.push({ eventName, params });
          return true;
        },
        params: { page_path: "/start-order", selected_product_count: 1 },
        session,
      }),
      true,
    );
    assert.equal(
      emitGenerateLeadAfterPersistence({
        confirmation,
        emit: (eventName, params) => {
          emitted.push({ eventName, params });
          return true;
        },
        params: { page_path: "/start-order", selected_product_count: 1 },
        session,
      }),
      false,
    );
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].params?.form_version, INQUIRY_FORM_VERSION);

    const flagOnRaw = execFileSync(
      process.execPath,
      [
        "--no-warnings",
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        `
        import { createInquiryAnalyticsSession, emitGenerateLeadAfterPersistence } from "./src/lib/analytics/events.ts";
        const session = createInquiryAnalyticsSession();
        const calls = [];
        const conf = { inquiryId: "inq-v4", persisted: true, referenceCode: "SF-V4" };
        const first = emitGenerateLeadAfterPersistence({
          confirmation: conf,
          emit: (eventName, params) => { calls.push({ eventName, params }); return true; },
          params: { page_path: "/start-order" },
          session,
        });
        const second = emitGenerateLeadAfterPersistence({
          confirmation: conf,
          emit: (eventName, params) => { calls.push({ eventName, params }); return true; },
          params: { page_path: "/start-order" },
          session,
        });
        console.log(JSON.stringify({ first, second, calls }));
        `,
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, NEXT_PUBLIC_INQUIRY_WIZARD_V4: "true" },
        encoding: "utf8",
      },
    );

    const parsed = JSON.parse(flagOnRaw.trim()) as {
      first: boolean;
      second: boolean;
      calls: Array<{ eventName: string; params: Record<string, unknown> }>;
    };
    assert.equal(parsed.first, true);
    assert.equal(parsed.second, false);
    assert.equal(parsed.calls.length, 1);
    assert.equal(parsed.calls[0].params.form_version, "inquiry_wizard_v4");
  });

  it("Row 15: Gallery deep link selects product and populates inspirationNotes for v4 Customize step", () => {
    const galleryItem: GalleryItem = {
      id: "gal-spring-01",
      title: "Pressed floral tier cake",
      category: "custom-cakes",
      alt: "Ivory buttercream cake with pressed florals",
      imageUrl: "/gallery/pressed-floral.jpg",
    };
    const context = getGalleryInquiryContext(galleryItem);
    assert.ok(context);

    const initial = createInitialWizardV4Values();
    const applied = applyGalleryInquiryContext(
      initial,
      context,
      createDefaultInquiryItem(context.productType as ProductType),
    );
    assert.equal(applied.status, "added");
    assert.equal(applied.values.orderItems.length, 1);
    assert.equal(applied.values.orderItems[0].productType, "custom-cake");
    assert.equal(
      applied.values.orderItems[0].inspirationNotes,
      "The Sweet Fork gallery: Pressed floral tier cake",
    );
    assert.deepEqual(
      validateWizardV4Step("select_desserts", applied.values),
      {},
    );

    const completed = createValidV4Values({
      orderItems: [
        {
          ...applied.values.orderItems[0],
          servings: 24,
        },
      ],
    });
    const { values } = buildWizardV4Payload(
      completed,
      createEmptyWizardV4Logistics(),
      { linkFallbackEnabled: true },
    );
    assert.equal(
      values.orderItems[0].inspirationNotes,
      "The Sweet Fork gallery: Pressed floral tier cake",
    );
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 16: Phase 1B pickup with Afternoon time + allergy note, no address", () => {
    const input = createValidV4Values({
      fulfillmentMethod: "pickup",
    });
    const logistics: WizardV4Logistics = {
      timeWindow: "afternoon",
      allergyNotes: "Nut and dairy allergy",
    };

    const { values } = buildWizardV4Payload(input, logistics, {
      linkFallbackEnabled: true,
    });
    assert.equal(
      values.additionalNotes,
      "Preferred time: Afternoon (3 to 6 p.m.)\nAllergy or ingredient notes: Nut and dairy allergy",
    );
    assert.equal(values.additionalNotes?.includes("Delivery address"), false);
    assert.equal(values.budgetFlexibility, "moderate");
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 17: Phase 1B delivery with all 3 structured lines + overflowing free-text note preserves structured lines and caps at 2000", () => {
    const input = createValidV4Values({
      fulfillmentMethod: "delivery",
      deliveryZip: "84010",
    });
    const logistics: WizardV4Logistics = {
      timeWindow: "midday",
      venueAddress: "123 Main Street, Bountiful",
      allergyNotes: "No artificial coloring",
    };
    const longFreeText = "Please deliver to the south entrance. ".repeat(80);

    const { values } = buildWizardV4Payload(input, logistics, {
      linkFallbackEnabled: true,
      freeTextNote: longFreeText,
    });

    const expectedPrefix =
      "Preferred time: Midday (12 to 3 p.m.)\n" +
      "Delivery address or venue: 123 Main Street, Bountiful\n" +
      "Allergy or ingredient notes: No artificial coloring\n\n";

    assert.ok(values.additionalNotes);
    assert.equal(values.additionalNotes.startsWith(expectedPrefix), true);
    assert.ok(values.additionalNotes.length <= 2000);
    assert.ok(values.additionalNotes.length > expectedPrefix.length);
    assert.equal(inquirySchema.safeParse(values).success, true);
  });

  it("Row 18: Pickup after typing delivery address + firm budget omits address and deliveryZip while preserving venueAddress in draft", () => {
    const localStorage = createMemoryStorage();
    const logistics: WizardV4Logistics = {
      timeWindow: "morning",
      venueAddress: "123 Main Street, Bountiful",
    };
    const inputAfterSwitchingToPickup = createValidV4Values({
      fulfillmentMethod: "pickup",
      deliveryZip: "84010",
      budgetFlexibility: "firm",
    });

    const draft = createWizardDraftV2({
      currentStepId: "review_submit",
      activeItemType: "custom-cake",
      values: inputAfterSwitchingToPickup,
      logistics,
    });
    writeStoredWizardDraftV2(draft, { localStorage });

    const { values: pickupPayload } = buildWizardV4Payload(
      inputAfterSwitchingToPickup,
      logistics,
      { linkFallbackEnabled: true },
    );

    assert.equal(
      pickupPayload.additionalNotes,
      "Preferred time: Morning (9 a.m. to 12 p.m.)",
    );
    assert.equal(
      pickupPayload.additionalNotes?.includes("Delivery address or venue:"),
      false,
    );
    assert.equal(pickupPayload.deliveryZip, undefined);
    assert.equal(pickupPayload.budgetFlexibility, "firm");
    assert.equal(inquirySchema.safeParse(pickupPayload).success, true);

    const restoredDraft = readStoredWizardDraftV2({ localStorage });
    assert.equal(
      restoredDraft?.logistics.venueAddress,
      "123 Main Street, Bountiful",
    );

    const { values: deliveryAgainPayload } = buildWizardV4Payload(
      {
        ...inputAfterSwitchingToPickup,
        fulfillmentMethod: "delivery",
        deliveryZip: "84010",
      },
      restoredDraft!.logistics,
      { linkFallbackEnabled: true },
    );
    assert.equal(
      deliveryAgainPayload.additionalNotes,
      "Preferred time: Morning (9 a.m. to 12 p.m.)\nDelivery address or venue: 123 Main Street, Bountiful",
    );
    assert.equal(inquirySchema.safeParse(deliveryAgainPayload).success, true);
  });
});
