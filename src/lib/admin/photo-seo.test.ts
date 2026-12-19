import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildFallbackAltText, buildSeoPhotoSlug, buildSeoStoragePath } from "./photo-seo.ts";

describe("photo SEO helpers", () => {
  it("slugs alt text into a short, readable filename", () => {
    assert.equal(buildSeoPhotoSlug("Three-tier lemon cake with fresh berries!"), "three-tier-lemon-cake-with-fresh-berries");
    assert.equal(buildSeoPhotoSlug("Crème brûlée macarons & roses"), "creme-brulee-macarons-and-roses");
  });

  it("cuts long text on a word boundary and falls back when empty", () => {
    const slug = buildSeoPhotoSlug("A very elegant white wedding cake with cascading sugar flowers and gold leaf details");
    assert.ok(slug.length <= 50);
    assert.ok(!slug.endsWith("-"));
    assert.equal(buildSeoPhotoSlug("  !!! "), "sweet-fork-photo");
    assert.equal(buildSeoPhotoSlug(null), "sweet-fork-photo");
  });

  it("builds a dated webp path with a short id", () => {
    assert.equal(
      buildSeoStoragePath({ dateKey: "2026-12-19", extension: ".webp", id: "1A2B3C4D-5e6f-7890", text: "Pink birthday cupcakes" }),
      "marketing/2026-12-19/pink-birthday-cupcakes-1a2b3c4d.webp",
    );
  });

  it("uses the caption, then the spot's subject, for blank alt text", () => {
    assert.equal(buildFallbackAltText({ caption: " Lemon cake ", placementLabel: "Homepage Hero" }), "Lemon cake");
    assert.equal(
      buildFallbackAltText({ placementLabel: "Signature Offering - Custom Cakes" }),
      "Custom Cakes from The Sweet Fork in Centerville, Utah",
    );
    assert.equal(buildFallbackAltText({ placementLabel: "Homepage Hero" }), "Custom bakes from The Sweet Fork in Centerville, Utah");
  });
});
