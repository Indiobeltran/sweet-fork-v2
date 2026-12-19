import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve as resolvePath } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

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

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
const gbp = await import("./gbp-reviews.ts");

function createMockSupabase(initialState?: {
  customers?: unknown[];
  orders?: unknown[];
  siteSettingValue?: unknown;
  testimonials?: unknown[];
}) {
  let storedSetting: Record<string, unknown> | null = initialState?.siteSettingValue
    ? { setting_key: "gbp.synced-reviews", value_json: initialState.siteSettingValue }
    : null;
  const testimonials: Array<Record<string, unknown>> = [
    ...((initialState?.testimonials ?? []) as Array<Record<string, unknown>>),
  ];

  const supabase = {
    getStoredSetting: () => storedSetting,
    getTestimonials: () => testimonials,
    from(table: string) {
      if (table === "site_settings") {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: storedSetting, error: null };
                  },
                };
              },
            };
          },
          async upsert(row: Record<string, unknown>) {
            storedSetting = row;
            return { data: row, error: null };
          },
        };
      }

      if (table === "customers") {
        return {
          async select() {
            return { data: initialState?.customers ?? [], error: null };
          },
        };
      }

      if (table === "orders") {
        return {
          async select() {
            return { data: initialState?.orders ?? [], error: null };
          },
        };
      }

      if (table === "testimonials") {
        return {
          async select() {
            return { data: testimonials, error: null };
          },
          insert(payload: Record<string, unknown>) {
            const inserted = { id: `testim-${testimonials.length + 1}`, ...payload };
            testimonials.push(inserted);
            return {
              select() {
                return {
                  async single() {
                    return { data: { id: inserted.id }, error: null };
                  },
                };
              },
            };
          },
          update(patch: Record<string, unknown>) {
            return {
              async eq(_col: string, id: string) {
                const idx = testimonials.findIndex((t) => t.id === id);
                if (idx >= 0) {
                  testimonials[idx] = { ...testimonials[idx], ...patch };
                }
                return { error: null };
              },
            };
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };

  return supabase;
}

describe("gbp-reviews helpers", () => {
  it("labels a published review with its real star rating", () => {
    assert.equal(gbp.buildGbpAttributionRole(4, null), "4-Star Google Review");
    assert.equal(
      gbp.buildGbpAttributionRole(5, "Custom cake · 2 tiers"),
      "5-Star Google Review · Custom cake",
    );
  });

  it("checks all 5 GBP OAuth and location env vars in isGbpConfigured", () => {
    assert.equal(gbp.isGbpConfigured({}), false);
    assert.equal(
      gbp.isGbpConfigured({
        GBP_ACCOUNT_ID: "123",
        GBP_LOCATION_ID: "456",
        GBP_CLIENT_ID: "cid",
        GBP_CLIENT_SECRET: "csecret",
      }),
      false,
    );
    assert.equal(
      gbp.isGbpConfigured({
        GBP_ACCOUNT_ID: "123",
        GBP_LOCATION_ID: "456",
        GBP_CLIENT_ID: "cid",
        GBP_CLIENT_SECRET: "csecret",
        GBP_REFRESH_TOKEN: "rtoken",
      }),
      true,
    );
  });

  it("compresses long reviews into clean, meaning-faithful carousel excerpts within maxChars", () => {
    const shortReview = "Melissa made the dreamiest lemon raspberry wedding cake for us!";
    assert.equal(gbp.compressReviewToCarouselExcerpt(shortReview, 155), shortReview);

    const multiSentence =
      "5 stars! Melissa created a stunning three-tier almond raspberry wedding cake that our guests could not stop raving about all night. Delivery to our venue in Farmington was completely seamless and stress-free.";
    const excerpt = gbp.compressReviewToCarouselExcerpt(multiSentence, 155);
    assert.ok(excerpt.length <= 155, `Expected <= 155 chars, got ${excerpt.length}`);
    assert.match(excerpt, /almond raspberry wedding cake/);
    assert.doesNotMatch(excerpt, /\s…$/);

    const singleRunOn =
      "We ordered custom decorated sugar cookies and French macarons for my daughter's bridal shower in Bountiful, and every single cookie looked like a hand-painted work of art while tasting fresh and buttery right out of the box.";
    const clauseExcerpt = gbp.compressReviewToCarouselExcerpt(singleRunOn, 130);
    assert.ok(clauseExcerpt.length <= 130);
    assert.ok(clauseExcerpt.endsWith("…"));
  });

  it("matches GBP reviews to CRM customers and orders using displayName, timestamp, and product keywords", () => {
    const customers = [
      {
        id: "cust-sarah",
        full_name: "Sarah Jenkins",
        last_order_at: "2026-09-20",
      },
      {
        id: "cust-emily",
        full_name: "Emily Carter",
        last_order_at: "2026-03-10",
      },
    ];

    const orders = [
      {
        id: "ord-wedding-1",
        customer_id: "cust-sarah",
        event_date: "2026-09-20",
        event_type: "wedding",
        order_items: [
          {
            product_type: "wedding-cake",
            product_label: "Three-Tier Wedding Cake",
            flavor_notes: "Lemon elderflower",
          },
        ],
      },
      {
        id: "ord-spring-cookies",
        customer_id: "cust-sarah",
        event_date: "2025-11-10",
        event_type: "birthday",
        order_items: [
          {
            product_type: "sugar-cookies",
            product_label: "Decorated Sugar Cookies",
            flavor_notes: "Vanilla almond",
          },
        ],
      },
    ];

    const match = gbp.matchReviewToCustomer(
      {
        displayName: "Sarah J.",
        comment:
          "Our lemon elderflower wedding cake was breathtaking and tasted even better than it looked!",
        createTime: "2026-09-28T18:00:00Z",
      },
      customers,
      orders,
    );

    assert.equal(match.customerId, "cust-sarah");
    assert.equal(match.customerName, "Sarah Jenkins");
    assert.equal(match.orderId, "ord-wedding-1");
    assert.equal(match.confidence, "high");
    assert.match(match.orderSummary ?? "", /Wedding/);

    const nonMatch = gbp.matchReviewToCustomer(
      {
        displayName: "stranger reviewer",
        comment: "Loved thewedding cake and macarons!",
        createTime: "2026-09-28T18:00:00Z",
      },
      customers,
      orders,
    );
    assert.equal(nonMatch.customerId, null);
    assert.equal(nonMatch.confidence, "none");
  });

  it("syncs GBP reviews via OAuth fetch, links customers, and publishes curated excerpts to testimonials", async () => {
    const mockSupabase = createMockSupabase({
      customers: [{ id: "cust-1", full_name: "Hannah Brooks" }],
      orders: [
        {
          id: "ord-1",
          customer_id: "cust-1",
          event_date: "2026-10-05",
          event_type: "baby shower",
          order_items: [
            {
              product_type: "sugar-cookies",
              product_label: "Decorated Sugar Cookies",
              flavor_notes: "Vanilla bean",
            },
          ],
        },
      ],
    });

    const requests: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requests.push(url);

      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "ya29.mock" }), { status: 200 });
      }

      return new Response(
        JSON.stringify({
          reviews: [
            {
              reviewId: "gbp-rev-101",
              reviewer: { displayName: "Hannah Brooks" },
              starRating: "FIVE",
              comment:
                "Melissa made custom decorated sugar cookies for our baby shower and every guest asked where they came from!",
              createTime: "2026-10-09T15:30:00Z",
              updateTime: "2026-10-09T15:30:00Z",
            },
          ],
        }),
        { status: 200 },
      );
    };

    const synced = await gbp.syncGoogleBusinessReviews({
      env: {
        GBP_ACCOUNT_ID: "accounts/998877",
        GBP_LOCATION_ID: "locations/445566",
        GBP_CLIENT_ID: "client-id",
        GBP_CLIENT_SECRET: "client-secret",
        GBP_REFRESH_TOKEN: "refresh-token",
      },
      fetchImpl: mockFetch,
      now: new Date("2026-10-12T12:00:00Z"),
      supabase: mockSupabase as never,
    });

    assert.equal(requests.length, 2);
    assert.match(
      requests[1]!,
      /https:\/\/mybusiness\.googleapis\.com\/v4\/accounts\/998877\/locations\/445566\/reviews/,
    );
    assert.equal(synced.reviews.length, 1);
    assert.equal(synced.reviews[0].customerId, "cust-1");
    assert.equal(synced.reviews[0].starRating, 5);
    assert.equal(mockSupabase.getStoredSetting()?.setting_key, "gbp.synced-reviews");

    const published = await gbp.saveGbpReviewCuratedState({
      reviewId: "gbp-rev-101",
      carouselExcerpt: "Custom baby shower sugar cookies that every guest raved about!",
      publishAction: "publish",
      supabase: mockSupabase as never,
    });

    assert.ok(published?.publishedTestimonialId);
    assert.equal(mockSupabase.getTestimonials().length, 1);
    assert.equal(mockSupabase.getTestimonials()[0].customer_id, "cust-1");
    assert.equal(mockSupabase.getTestimonials()[0].is_published, true);
  });

  it("imports pasted Google reviews JSON and preserves previously curated excerpts on re-import", async () => {
    const mockSupabase = createMockSupabase({
      customers: [{ id: "cust-2", full_name: "Claire Jensen" }],
      orders: [],
    });

    const rawJson = JSON.stringify([
      {
        reviewId: "manual-json-1",
        reviewerName: "Claire Jensen",
        rating: 5,
        comment:
          "Best macarons in Davis County! We ordered pistachio and raspberry macarons for our anniversary dinner.",
        createTime: "2026-10-01T10:00:00Z",
      },
    ]);

    const firstImport = await gbp.importGoogleReviewsJson(rawJson, {
      supabase: mockSupabase as never,
    });
    assert.equal(firstImport.reviews.length, 1);
    assert.equal(firstImport.reviews[0].customerId, "cust-2");

    await gbp.saveGbpReviewCuratedState({
      reviewId: "manual-json-1",
      carouselExcerpt: "Best pistachio and raspberry macarons in Davis County!",
      publishAction: "save",
      supabase: mockSupabase as never,
    });

    const secondImport = await gbp.importGoogleReviewsJson(rawJson, {
      supabase: mockSupabase as never,
    });
    assert.equal(
      secondImport.reviews[0].carouselExcerpt,
      "Best pistachio and raspberry macarons in Davis County!",
    );
  });

  it("syncs Google Places API (New) reviews, preserves imported history, and builds writereview link", async () => {
    const mockSupabase = createMockSupabase({
      customers: [{ id: "cust-3", full_name: "Hannah Brooks" }],
      orders: [],
      siteSettingValue: {
        lastSyncedAt: "2026-10-01T10:00:00Z",
        reviewRequestUrl: null,
        reviews: [
          {
            carouselExcerpt: "Historical review preserved cleanly.",
            comment: "Historical review preserved cleanly.",
            createTime: "2026-09-01T10:00:00Z",
            customerId: null,
            customerName: null,
            excerptEdited: true,
            matchConfidence: "none",
            orderId: null,
            orderSummary: null,
            publishedTestimonialId: null,
            reviewId: "legacy-imported-1",
            reviewerName: "Past Client",
            reviewerPhotoUrl: null,
            starRating: 5,
            syncedAt: "2026-10-01T10:00:00Z",
            updateTime: "2026-09-01T10:00:00Z",
          },
        ],
      },
    });

    const placesEnv = {
      GOOGLE_PLACES_API_KEY: "test-places-key",
      GOOGLE_PLACES_PLACE_ID: "ChIJTestSweetFork123",
    };
    assert.equal(gbp.isPlacesConfigured(placesEnv), true);
    assert.equal(gbp.isGbpConfigured(placesEnv), true);

    let capturedUrl = "";
    let capturedKey = "";
    const synced = await gbp.syncGoogleBusinessReviews({
      env: placesEnv,
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        const headers = new Headers(init?.headers);
        capturedKey = headers.get("X-Goog-Api-Key") ?? "";
        return new Response(
          JSON.stringify({
            id: "ChIJTestSweetFork123",
            rating: 4.9,
            userRatingCount: 24,
            reviews: [
              {
                name: "places/ChIJTestSweetFork123/reviews/places-rev-99",
                rating: 5,
                text: {
                  text: "Melissa made the dreamiest vintage buttercream birthday cake with homemade lemon curd!",
                  languageCode: "en",
                },
                authorAttribution: {
                  displayName: "Hannah Brooks",
                  photoUri: "https://example.com/hannah.jpg",
                },
                publishTime: "2026-11-25T15:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
      supabase: mockSupabase as never,
    });

    assert.equal(
      capturedUrl,
      "https://places.googleapis.com/v1/places/ChIJTestSweetFork123",
    );
    assert.equal(capturedKey, "test-places-key");
    assert.equal(synced.reviews.length, 2);
    const syncedPlacesReview = synced.reviews.find((r) => r.reviewId === "places-rev-99");
    assert.ok(syncedPlacesReview);
    assert.equal(syncedPlacesReview.reviewerName, "Hannah Brooks");
    assert.equal(syncedPlacesReview.customerId, "cust-3");
    assert.equal(syncedPlacesReview.reviewerPhotoUrl, "https://example.com/hannah.jpg");

    const loaded = await gbp.getSyncedGbpReviewsData({
      env: placesEnv,
      supabase: mockSupabase as never,
    });
    assert.equal(loaded.configured, true);
    assert.equal(
      loaded.reviewRequestUrl,
      "https://search.google.com/local/writereview?placeid=ChIJTestSweetFork123",
    );
  });
});
