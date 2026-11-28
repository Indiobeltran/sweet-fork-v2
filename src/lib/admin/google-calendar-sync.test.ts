import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { type CalendarSyncSupabaseClient, extractGcalEventIdFromNotes, formatSkylightOrderEvent, isGoogleCalendarConfigured, pushOrderToGoogleCalendar, reconcileDynamicCalendarTitles, sanitizeCalendarSyncError, signGoogleServiceAccountJwt, upsertGcalMarkerInNotes } from "./google-calendar-sync.ts";

const { privateKey: testPrivateKeyPem } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

describe("isGoogleCalendarConfigured & JWT signing", () => {
  it("detects missing vs configured service-account environment variables", () => {
    assert.equal(isGoogleCalendarConfigured({} as NodeJS.ProcessEnv), false);
    assert.equal(
      isGoogleCalendarConfigured({
        GOOGLE_CALENDAR_ID: "melissa-orders@group.calendar.google.com",
      } as unknown as NodeJS.ProcessEnv),
      false,
    );
    assert.equal(
      isGoogleCalendarConfigured({
        GOOGLE_CALENDAR_ID: "melissa-orders@group.calendar.google.com",
        GOOGLE_CALENDAR_CLIENT_EMAIL: "studio-sync@sweet-fork.iam.gserviceaccount.com",
        GOOGLE_CALENDAR_PRIVATE_KEY: testPrivateKeyPem,
      } as unknown as NodeJS.ProcessEnv),
      true,
    );
  });

  it("signs valid RS256 service-account JWT assertions with zero external dependencies", () => {
    const jwt = signGoogleServiceAccountJwt({
      clientEmail: "studio-sync@sweet-fork.iam.gserviceaccount.com",
      privateKey: testPrivateKeyPem.replace(/\n/g, "\\n"),
      nowSeconds: 1_760_000_000,
    });

    const segments = jwt.split(".");
    assert.equal(segments.length, 3);

    const header = JSON.parse(Buffer.from(segments[0], "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));

    assert.deepEqual(header, { alg: "RS256", typ: "JWT" });
    assert.equal(claims.iss, "studio-sync@sweet-fork.iam.gserviceaccount.com");
    assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
    assert.equal(claims.iat, 1_760_000_000);
    assert.equal(claims.exp, 1_760_003_600);
  });

  it("redacts tokens, PEM keys, and emails from error messages", () => {
    const dirty = new Error(
      `Failed with Bearer ya29.secret_token_123 for hannah@example.com and ${testPrivateKeyPem}`,
    );
    const sanitized = sanitizeCalendarSyncError(dirty);

    assert.doesNotMatch(sanitized, /ya29\.secret_token_123/);
    assert.doesNotMatch(sanitized, /BEGIN PRIVATE KEY/);
    assert.doesNotMatch(sanitized, /hannah@example\.com/);
    assert.match(sanitized, /Bearer \[redacted\]/);
  });
});

describe("formatSkylightOrderEvent", () => {
  it("formats timed pickup summary and 50% DEPOSIT PAID description for Skylight", () => {
    const event = formatSkylightOrderEvent({
      id: "44444444-1111-4111-8111-222222222222",
      referenceCode: "SF-44441111",
      customerName: "Hannah Brooks",
      eventDate: "2026-12-05",
      eventType: "30th Birthday",
      fulfillmentMethod: "pickup",
      fulfillmentWindow: "10:30 AM",
      paymentStatus: "deposit-paid",
      items: [
        {
          productType: "custom-cake",
          sizeLabel: "8in",
          servings: 24,
          flavorNotes: "Lemon blueberry",
          designNotes: "Vintage piped buttercream",
        },
      ],
    });

    assert.equal(event.summary, "Pickup 10:30 AM: Hannah Brooks · 8in Cake");
    assert.match(event.description, /50% DEPOSIT PAID/);
    assert.match(event.description, /SF-44441111/);
    assert.match(event.description, /Lemon blueberry/);
    assert.deepEqual(event.start, {
      dateTime: "2026-12-05T10:30:00",
      timeZone: "America/Denver",
    });
    assert.deepEqual(event.end, {
      dateTime: "2026-12-05T11:30:00",
      timeZone: "America/Denver",
    });
  });

  it("formats untimed delivery summary and PAID IN FULL all-day banner for Skylight", () => {
    const event = formatSkylightOrderEvent({
      id: "99999999-1111-4111-8111-222222222222",
      referenceCode: "SF-99991111",
      customerName: "Sarah Mercer",
      eventDate: "2026-12-12",
      eventType: "Wedding",
      fulfillmentMethod: "delivery",
      paymentStatus: "paid",
      venueName: "Eldredge Manor",
      venueAddress: "564 W 400 N, Bountiful, UT",
    });

    assert.equal(event.summary, "Delivery: Sarah Mercer");
    assert.equal(event.location, "Eldredge Manor, 564 W 400 N, Bountiful, UT");
    assert.match(event.description, /PAID IN FULL/);
    assert.deepEqual(event.start, { date: "2026-12-12" });
    assert.deepEqual(event.end, { date: "2026-12-13" });
  });
});

describe("reconcileDynamicCalendarTitles", () => {
  it("reconciles synced orders, dynamic handwritten GCal titles within ±1 day, not_synced orders, and calendar_only events", () => {
    const orders = [
      {
        id: "order-synced",
        customerName: "Claire Jensen",
        eventDate: "2026-12-04",
        eventType: "Anniversary",
        calendarNotes: "Prep early\n[gcal:gcal-evt-synced]",
        items: [{ productType: "macarons" }],
      },
      {
        id: "order-hannah",
        customerName: "Hannah Brooks",
        eventDate: "2026-12-05",
        eventType: "Birthday",
        items: [{ productType: "custom-cake", sizeLabel: "8in" }],
      },
      {
        id: "order-sarah",
        customerName: "Sarah Mercer",
        eventDate: "2026-12-12",
        eventType: "Wedding",
        venueName: "Eldredge Manor",
        items: [{ productType: "wedding-cake" }],
      },
      {
        id: "order-unsynced",
        customerName: "Maya Lin",
        eventDate: "2026-12-19",
        eventType: "Baby Shower",
        items: [{ productType: "sugar-cookies" }],
      },
    ];

    const gcalEvents = [
      {
        id: "gcal-evt-synced",
        summary: "Pickup: Claire Jensen · Macarons",
        start: { date: "2026-12-04" },
      },
      {
        id: "gcal-evt-hannah",
        summary: "Hannah 30th bday cake 11am",
        start: { dateTime: "2026-12-05T11:00:00-07:00" },
      },
      {
        id: "gcal-evt-sarah",
        summary: "Sarah wedding Eldredge Manor",
        // ±1 day prep/rehearsal dropoff entry on Melissa's handwritten calendar
        start: { date: "2026-12-11" },
      },
      {
        id: "gcal-evt-personal",
        summary: "Kids orthodontist appt",
        start: { dateTime: "2026-12-08T14:00:00-07:00" },
      },
    ];

    const result = reconcileDynamicCalendarTitles(orders, gcalEvents);

    const synced = result.orders.find((o) => o.orderId === "order-synced");
    assert.equal(synced?.status, "synced");
    assert.equal(synced?.matchedEventId, "gcal-evt-synced");
    assert.equal(synced?.confidence, 1);

    const hannah = result.orders.find((o) => o.orderId === "order-hannah");
    assert.equal(hannah?.status, "fuzzy_match");
    assert.equal(hannah?.matchedEventId, "gcal-evt-hannah");
    assert.equal(hannah?.matchedTitle, "Hannah 30th bday cake 11am");
    assert.ok((hannah?.confidence ?? 0) >= 0.7);

    const sarah = result.orders.find((o) => o.orderId === "order-sarah");
    assert.equal(sarah?.status, "fuzzy_match");
    assert.equal(sarah?.matchedEventId, "gcal-evt-sarah");
    assert.equal(sarah?.matchedTitle, "Sarah wedding Eldredge Manor");
    assert.ok((sarah?.confidence ?? 0) >= 0.65);

    const maya = result.orders.find((o) => o.orderId === "order-unsynced");
    assert.equal(maya?.status, "not_synced");
    assert.equal(maya?.matchedEventId, null);

    assert.equal(result.calendarOnly.length, 1);
    assert.equal(result.calendarOnly[0]?.eventId, "gcal-evt-personal");
    assert.equal(result.calendarOnly[0]?.status, "calendar_only");
  });
});

describe("notes marker helpers & pushOrderToGoogleCalendar", () => {
  it("preserves existing notes when upserting [gcal:<id>] markers", () => {
    const first = upsertGcalMarkerInNotes("Keep boxed chilled", "evt_123");
    assert.equal(first, "Keep boxed chilled\n[gcal:evt_123]");
    assert.equal(extractGcalEventIdFromNotes(first), "evt_123");

    const updated = upsertGcalMarkerInNotes(first, "evt_456");
    assert.equal(updated, "Keep boxed chilled\n[gcal:evt_456]");
    assert.equal(extractGcalEventIdFromNotes(updated), "evt_456");
  });

  it("creates a Google Calendar event and stores [gcal:<id>] in calendar_entries", async () => {
    let insertedEntry: Record<string, unknown> | null = null;
    const fetchCalls: Array<{ url: string; method: string }> = [];

    const mockSupabase = {
      from(table: string) {
        if (table === "orders") {
          return {
            select() {
              return {
                eq() {
                  return {
                    async maybeSingle() {
                      return {
                        data: {
                          id: "11111111-2222-4333-8444-555555555555",
                          customer_id: "cust-1",
                          inquiry_id: null,
                          event_date: "2026-12-05",
                          event_type: "Birthday",
                          fulfillment_method: "pickup",
                          fulfillment_window: "10:30 AM",
                          payment_status: "deposit-paid",
                          venue_name: null,
                          venue_address: null,
                          delivery_address: null,
                          production_notes: "Box with ribbon",
                          customer: { id: "cust-1", full_name: "Hannah Brooks" },
                          inquiry: null,
                          order_items: [
                            {
                              product_type: "custom-cake",
                              product_label: "Custom Cake",
                              quantity: 1,
                              size_label: "8in",
                              tiers: 1,
                              servings: 20,
                              wedding_servings: null,
                              cupcake_count: null,
                              cookie_count: null,
                              macaron_count: null,
                              kit_count: null,
                              flavor_notes: "Vanilla raspberry",
                              design_notes: null,
                            },
                          ],
                        },
                        error: null,
                      };
                    },
                  };
                },
              };
            },
            insert: () => ({}),
            update: () => ({}),
            upsert: () => ({}),
          };
        }

        return {
          select() {
            return {
              eq() {
                return {
                  async order() {
                    return { data: [], error: null };
                  },
                };
              },
            };
          },
          insert(values: Record<string, unknown>) {
            insertedEntry = values;
            return {
              select() {
                return {
                  async maybeSingle() {
                    return { data: { id: "cal-entry-99" }, error: null };
                  },
                };
              },
            };
          },
          update: () => ({}),
          upsert: () => ({}),
        };
      },
    };

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      fetchCalls.push({ url, method });

      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "mock-token" }), { status: 200 });
      }

      return new Response(JSON.stringify({ id: "gcal_new_event_77" }), { status: 200 });
    };

    const result = await pushOrderToGoogleCalendar("11111111-2222-4333-8444-555555555555", {
      env: {
        GOOGLE_CALENDAR_ID: "melissa-orders@group.calendar.google.com",
        GOOGLE_CALENDAR_CLIENT_EMAIL: "studio-sync@sweet-fork.iam.gserviceaccount.com",
        GOOGLE_CALENDAR_PRIVATE_KEY: testPrivateKeyPem,
      } as unknown as NodeJS.ProcessEnv,
      fetchImpl: mockFetch,
      supabase: mockSupabase as unknown as CalendarSyncSupabaseClient,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.eventId, "gcal_new_event_77");
      assert.equal(result.summary, "Pickup 10:30 AM: Hannah Brooks · 8in Cake");
      assert.equal(result.calendarEntryId, "cal-entry-99");
    }

    assert.equal(fetchCalls.length, 2);
    assert.ok(insertedEntry);
    assert.equal((insertedEntry as Record<string, unknown>).notes, "[gcal:gcal_new_event_77]");
    assert.equal((insertedEntry as Record<string, unknown>).entry_type, "pickup");
  });
});
