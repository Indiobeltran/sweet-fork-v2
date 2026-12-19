import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { ADMIN_PRIMARY_NAV_ITEMS, getAdminPageMeta, getFeedbackHref } from "./navigation.ts";

describe("studio 4-tab primary navigation", () => {
  it("exposes exactly the 4 Spatial Atelier studio tabs in order", () => {
    assert.deepEqual(ADMIN_PRIMARY_NAV_ITEMS, [
      { href: "/admin", key: "board", label: "Board" },
      { href: "/admin/calendar", key: "calendar", label: "Calendar" },
      { href: "/admin/website", key: "website", label: "Website" },
      { href: "/admin/studio", key: "studio", label: "Clients" },
    ]);
  });

  it("resolves all 4 primary tab routes cleanly", () => {
    assert.deepEqual(getAdminPageMeta("/admin"), {
      activePrimaryKey: "board",
      key: "board",
      title: "Board",
    });
    assert.deepEqual(getAdminPageMeta("/admin/calendar"), {
      activePrimaryKey: "calendar",
      key: "calendar",
      title: "Calendar",
    });
    assert.deepEqual(getAdminPageMeta("/admin/website"), {
      activePrimaryKey: "website",
      key: "website",
      title: "Website",
    });
    assert.deepEqual(getAdminPageMeta("/admin/studio"), {
      activePrimaryKey: "studio",
      key: "studio",
      title: "Clients",
    });
  });

  it("titles the Update details page", () => {
    assert.equal(getAdminPageMeta("/admin/update-details/order/00000000-0000-0000-0000-000000000000").title, "Update details");
  });

  it("maps legacy inquiry and order routes to the Board tab", () => {
    assert.deepEqual(getAdminPageMeta("/admin/inquiries"), {
      activePrimaryKey: "board",
      key: "inquiries",
      title: "Inquiries",
    });
    assert.deepEqual(getAdminPageMeta("/admin/inquiries/00000000-0000-0000-0000-000000000000"), {
      activePrimaryKey: "board",
      backHref: "/admin",
      key: "inquiries",
      title: "Inquiry",
    });
    assert.deepEqual(
      getAdminPageMeta("/admin/inquiries/00000000-0000-0000-0000-000000000000/quote"),
      {
        activePrimaryKey: "board",
        backHref: "/admin/inquiries/00000000-0000-0000-0000-000000000000",
        key: "inquiries",
        title: "Quote",
      },
    );
    assert.deepEqual(getAdminPageMeta("/admin/orders"), {
      activePrimaryKey: "board",
      key: "orders",
      title: "Orders",
    });
    assert.deepEqual(getAdminPageMeta("/admin/orders/new"), {
      activePrimaryKey: "board",
      backHref: "/admin/orders",
      key: "orders",
      title: "Add order",
    });
    assert.deepEqual(getAdminPageMeta("/admin/orders/00000000-0000-0000-0000-000000000000"), {
      activePrimaryKey: "board",
      backHref: "/admin/orders",
      key: "orders",
      title: "Order",
    });
  });

  it("maps legacy media, catalog, and content routes to the Website tab", () => {
    for (const [pathname, key, title] of [
      ["/admin/media", "media", "Media"],
      ["/admin/content", "content", "Content"],
      ["/admin/products", "products", "Products"],
      ["/admin/pricing", "pricing", "Pricing"],
      ["/admin/faqs", "faqs", "FAQs"],
      ["/admin/testimonials", "testimonials", "Testimonials"],
    ] as const) {
      assert.deepEqual(getAdminPageMeta(pathname), {
        activePrimaryKey: "website",
        key,
        title,
      });
    }
  });

  it("maps legacy CRM, finance, and system routes to the Clients tab", () => {
    assert.deepEqual(getAdminPageMeta("/admin/customers"), {
      activePrimaryKey: "studio",
      key: "customers",
      title: "Customers",
    });
    assert.deepEqual(getAdminPageMeta("/admin/customers/00000000-0000-0000-0000-000000000000"), {
      activePrimaryKey: "studio",
      backHref: "/admin/studio",
      key: "customers",
      title: "Client",
    });
    for (const [pathname, key, title] of [
      ["/admin/reports", "reports", "Reports"],
      ["/admin/notifications", "notifications", "Notifications"],
      ["/admin/users", "users", "Users"],
      ["/admin/settings", "settings", "Settings"],
    ] as const) {
      assert.deepEqual(getAdminPageMeta(pathname), {
        activePrimaryKey: "studio",
        key,
        title,
      });
    }
  });
});

describe("decisions navigation", () => {
  it("keeps Decisions under the Board tab with its own page key", () => {
    assert.deepEqual(getAdminPageMeta("/admin/decisions"), {
      activePrimaryKey: "board",
      key: "decisions",
      title: "Decisions",
    });
    assert.deepEqual(getAdminPageMeta("/admin/decisions/22222222-2222-4222-8222-222222222222"), {
      activePrimaryKey: "board",
      backHref: "/admin/decisions",
      key: "decisions",
      title: "Decisions",
    });
  });
});

describe("feedback navigation", () => {
  it("resolves the Feedback page meta", () => {
    assert.deepEqual(getAdminPageMeta("/admin/feedback"), { activePrimaryKey: "studio", key: "feedback", title: "Feedback" });
  });

  it("remembers the admin page she came from", () => {
    assert.equal(getFeedbackHref("/admin/orders/123"), "/admin/feedback?from=%2Fadmin%2Forders%2F123");
    assert.equal(getFeedbackHref("/admin/feedback"), "/admin/feedback");
    assert.equal(getFeedbackHref(null), "/admin/feedback");
  });
});
