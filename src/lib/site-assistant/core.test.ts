import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSiteCatalog,
  findDrift,
  parseStoredChanges,
  validateSiteProposal,
  type CatalogSource,
  // @ts-expect-error Node's strip-types runner needs explicit TypeScript extensions.
} from "./core.ts";

const source: CatalogSource = {
  bookingNotice: { enabled: false, message: "Book early.", title: "Booking update", tone: "limited" },
  productPages: [
    { availabilityNote: "2 weeks notice", headline: "Custom cakes", intro: "Made to order.", name: "Custom Cakes", slug: "custom-cakes", startingPriceLabel: "$85+" },
  ],
  sections: [
    {
      key: "home.hero",
      pageKey: "home",
      title: "Homepage Hero",
      value: {
        body: "Hero body",
        eyebrow: "Centerville, Utah",
        heading: "Hero heading",
        items: [{ description: "Desc", step: "01", title: "Title" }],
        settings: { primaryCtaHref: "/start-order", primaryCtaLabel: "Request a Quote" },
      },
    },
  ],
  settings: [
    {
      fields: [
        { key: "name", label: "Brand name", type: "text" },
        { key: "tagline", label: "Short tagline", type: "text" },
      ],
      key: "brand.identity",
      label: "Brand identity",
      value: { name: "The Sweet Fork", tagline: "Cakes made to order" },
    },
    {
      fields: [{ key: "email", label: "Email", type: "email" }],
      key: "contact.primary",
      label: "Primary contact",
      value: { email: "hello@example.com" },
    },
  ],
};

const catalog = buildSiteCatalog(source);
const ids = catalog.map((field) => field.id);

test("catalog includes copy but never links, step numbers, or non-allowlisted settings", () => {
  assert.ok(ids.includes("section/home.hero/heading"));
  assert.ok(ids.includes("section/home.hero/items/0/title"));
  assert.ok(ids.includes("section/home.hero/settings/primaryCtaLabel"));
  assert.ok(!ids.includes("section/home.hero/settings/primaryCtaHref"));
  assert.ok(!ids.includes("section/home.hero/items/0/step"));
  assert.ok(ids.includes("setting/brand.identity/tagline"));
  assert.ok(!ids.includes("setting/brand.identity/name"));
  assert.ok(ids.includes("notice/enabled"));
  assert.equal(catalog.find((field) => field.id === "page-copy/custom-cakes/startingPriceLabel")?.price, true);
});

const reply = (changes: Array<{ field_id: string; new_value: string }>, tier = "content") => ({
  changes,
  reply: "",
  summary: "Update it.",
  tier,
});

test("valid change carries before and after", () => {
  const proposal = validateSiteProposal(reply([{ field_id: "section/home.hero/heading", new_value: " New heading " }]), catalog);
  assert.deepEqual(proposal?.changes, [
    { after: "New heading", before: "Hero heading", fieldId: "section/home.hero/heading", label: "Homepage Hero: heading", page: "Home page", price: false },
  ]);
});

test("anything outside the allowlist rejects the whole proposal", () => {
  const ok = { field_id: "section/home.hero/heading", new_value: "Fine" };
  assert.equal(validateSiteProposal(reply([ok, { field_id: "pricing_rules/1/amount", new_value: "5" }]), catalog), null);
  assert.equal(validateSiteProposal(reply([{ field_id: "section/home.hero/settings/primaryCtaHref", new_value: "/x" }]), catalog), null);
  assert.equal(validateSiteProposal(reply([{ field_id: "notice/tone", new_value: "loud" }]), catalog), null);
  assert.equal(validateSiteProposal(reply([{ field_id: "setting/contact.primary/email", new_value: "nope" }]), catalog), null);
  assert.equal(validateSiteProposal(reply([{ field_id: "section/home.hero/eyebrow", new_value: "x".repeat(81) }]), catalog), null);
  assert.equal(validateSiteProposal(reply([{ field_id: "section/home.hero/body", new_value: "   " }]), catalog), null);
  assert.equal(validateSiteProposal(reply([ok, ok]), catalog), null);
  assert.equal(validateSiteProposal({ tier: "content" }, catalog), null);
});

test("price is flagged by price fields and by dollar amounts in copy", () => {
  const byField = validateSiteProposal(reply([{ field_id: "page-copy/custom-cakes/startingPriceLabel", new_value: "From 95" }]), catalog);
  assert.equal(byField?.changes[0]?.price, true);
  const byMoney = validateSiteProposal(reply([{ field_id: "section/home.hero/body", new_value: "Cakes from $90." }]), catalog);
  assert.equal(byMoney?.changes[0]?.price, true);
});

test("no-op edits are dropped and code tier never carries changes", () => {
  assert.deepEqual(validateSiteProposal(reply([{ field_id: "section/home.hero/heading", new_value: "Hero heading" }]), catalog)?.changes, []);
  const code = validateSiteProposal(reply([{ field_id: "section/home.hero/heading", new_value: "X" }], "code"), catalog);
  assert.equal(code?.tier, "code");
  assert.deepEqual(code?.changes, []);
});

test("drift check compares live values with before or after", () => {
  const change = validateSiteProposal(reply([{ field_id: "section/home.hero/heading", new_value: "New" }]), catalog)!.changes;
  assert.equal(findDrift(change, catalog, "before"), null);
  assert.equal(findDrift(change, catalog, "after"), change[0]);
  assert.deepEqual(parseStoredChanges(change), change);
  assert.deepEqual(parseStoredChanges([{ fieldId: 1 }]), []);
});
