import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { bakeryEntityId, buildBakeryJsonLd, buildBakeryPriceRange, buildBakeryReference, buildBrandedTitle, buildCanonicalTrailingSlashRedirectUrl, buildCanonicalUrl, serializeJsonLd } from "./public-seo.ts";

describe("public SEO policy", () => {
  it("keeps route canonicals on the apex production origin", () => {
    assert.equal(buildCanonicalUrl("/gallery"), "https://thesweetfork.com/gallery");
    assert.equal(
      buildCanonicalUrl("https://www.thesweetfork.com/pricing?source=preview#guide"),
      "https://thesweetfork.com/pricing",
    );
    assert.equal(
      buildCanonicalUrl("https://branch--sweet-fork-v2.netlify.app/custom-cakes"),
      "https://thesweetfork.com/custom-cakes",
    );
    assert.equal(buildCanonicalUrl("/"), "https://thesweetfork.com");
    assert.equal(buildCanonicalUrl("https://www.thesweetfork.com/"), "https://thesweetfork.com");
    const doubleSlashPath = buildCanonicalUrl("https://preview.example//outside.example/gallery?private=value#private");
    assert.equal(new URL(doubleSlashPath).origin, "https://thesweetfork.com");
    assert.equal(new URL(doubleSlashPath).pathname, "//outside.example/gallery");
    assert.equal(new URL(doubleSlashPath).search, "");
    assert.equal(new URL(doubleSlashPath).hash, "");
  });

  it("builds trailing-slash redirects against the canonical apex origin in one hop", () => {
    assert.equal(
      buildCanonicalTrailingSlashRedirectUrl("/custom-cakes/").toString(),
      "https://thesweetfork.com/custom-cakes",
    );
    assert.equal(
      buildCanonicalTrailingSlashRedirectUrl("/start-order/", "?utm_source=instagram&utm_medium=social").toString(),
      "https://thesweetfork.com/start-order?utm_source=instagram&utm_medium=social",
    );
    assert.equal(
      buildCanonicalTrailingSlashRedirectUrl("/pricing///").toString(),
      "https://thesweetfork.com/pricing",
    );
    assert.equal(
      buildCanonicalTrailingSlashRedirectUrl("///").toString(),
      "https://thesweetfork.com/",
    );
    const doubleSlashRedirect = buildCanonicalTrailingSlashRedirectUrl("//outside.example/pricing/", "?a=1");
    assert.equal(doubleSlashRedirect.origin, "https://thesweetfork.com");
    assert.equal(doubleSlashRedirect.pathname, "//outside.example/pricing");
    assert.equal(doubleSlashRedirect.search, "?a=1");
  });

  it("includes exactly one brand suffix for plain and already branded titles", () => {
    for (const title of [
      "Cake Ordering & Delivery FAQs",
      "Cake Ordering & Delivery FAQs | The Sweet Fork",
      "Cake Ordering & Delivery FAQs | The Sweet Fork | The Sweet Fork",
    ]) {
      assert.equal(
        buildBrandedTitle(title, "The Sweet Fork"),
        "Cake Ordering & Delivery FAQs | The Sweet Fork",
      );
    }
    assert.equal(buildBrandedTitle("The Sweet Fork", "The Sweet Fork"), "The Sweet Fork");
  });

  it("normalizes repeated managed suffix segments without removing title prose", () => {
    assert.equal(
      buildBrandedTitle("Gallery | The Sweet Fork", "The Sweet Fork | The Sweet Fork"),
      "Gallery | The Sweet Fork",
    );
    assert.equal(
      buildBrandedTitle("Gallery | the sweet fork | THE SWEET FORK", " The Sweet Fork | the sweet fork "),
      "Gallery | The Sweet Fork",
    );
    assert.equal(
      buildBrandedTitle("Gallery | The Sweet Fork | Centerville | The Sweet Fork | Centerville", "The Sweet Fork | Centerville | The Sweet Fork"),
      "Gallery | The Sweet Fork | Centerville",
    );
    assert.equal(
      buildBrandedTitle("Gallery | The Sweet Fork", "The Sweet Fork | Centerville"),
      "Gallery | The Sweet Fork | Centerville",
    );
    assert.equal(
      buildBrandedTitle("The Sweet Fork cake story | Centerville", "The Sweet Fork"),
      "The Sweet Fork cake story | Centerville | The Sweet Fork",
    );
    assert.equal(buildBrandedTitle("Cake ordering | Centerville", " | "), "Cake ordering | Centerville");
  });

  it("derives the schema price range from current pricing rows", () => {
    assert.equal(buildBakeryPriceRange([
      { product: "Custom Cakes", startingAt: "$80" },
      { product: "DIY Kits", startingAt: "$25" },
      { product: "Wedding Cakes", startingAt: "$300" },
    ]), "$25 and up; custom cakes from $80");
    assert.equal(buildBakeryPriceRange([
      { product: "Celebration Cakes", slug: "custom-cakes", startingAt: "$95" },
      { product: "DIY Kits", slug: "diy-kits", startingAt: "$35" },
    ]), "$35 and up; custom cakes from $95");
    assert.equal(buildBakeryPriceRange([
      { product: "Wedding Cakes", startingAt: "$1,200" },
      { product: "Macarons", startingAt: "$36.50" },
    ]), "$36.50 and up");
    assert.equal(buildBakeryPriceRange([
      { product: "Custom Cakes", startingAt: "By quote" },
    ]), undefined);
  });

  it("joins the bakery and product providers under one public identity", () => {
    const site = {
        name: "The Sweet Fork",
        description: "Custom cakes and desserts in Centerville, Utah.",
        phone: "(801) 739-4168",
        email: "thesweetfork@yahoo.com",
        instagram: "the_sweet_fork",
    };
    const pricing = [{ product: "Custom Cakes", startingAt: "$80" }];
    const bakery = buildBakeryJsonLd({
      site,
      heroImageUrl: "/approved-cake.jpg",
      pricing,
    });
    const productProvider = buildBakeryJsonLd({
      site,
      heroImageUrl: "/approved-product-hero.jpg",
      pricing,
    });
    assert.equal(bakery["@id"], "https://thesweetfork.com/#bakery");
    assert.equal(buildBakeryReference("The Sweet Fork")["@id"], bakeryEntityId);
    assert.equal(bakery.hasMenu, "https://thesweetfork.com/pricing");
    assert.equal(productProvider["@id"], bakery["@id"]);
    assert.equal(productProvider.priceRange, bakery.priceRange);
    assert.equal(productProvider.hasMenu, bakery.hasMenu);
    assert.equal(productProvider.logo, bakery.logo);
    assert.equal(productProvider.image[1], "https://thesweetfork.com/approved-product-hero.jpg");
    assert.deepEqual(bakery.image, [
      "https://thesweetfork.com/brand/logo-social.jpg",
      "https://thesweetfork.com/approved-cake.jpg",
    ]);
    assert.deepEqual(bakery.areaServed.slice(0, 5), [
      { "@type": "City", name: "Centerville, Utah" },
      { "@type": "City", name: "Bountiful, Utah" },
      { "@type": "City", name: "Farmington, Utah" },
      { "@type": "City", name: "Kaysville, Utah" },
      { "@type": "AdministrativeArea", name: "Davis County, Utah" },
    ]);
    assert.equal("streetAddress" in bakery.address, false);
    assert.equal("postalCode" in bakery.address, false);
    assert.equal("openingHours" in bakery, false);
  });

  it("serializes dynamic schema text without allowing script termination", () => {
    const value = { description: "A cake </script><script>alert('test')</script>" };
    const serialized = serializeJsonLd(value);
    assert.doesNotMatch(serialized, /<\/script>/i);
    assert.deepEqual(JSON.parse(serialized), value);
  });

  it("enforces one-hop apex HTTPS edge redirects, middleware canonical 308s, HSTS includeSubDomains, and root canonical alignment", async () => {
    const [netlifyToml, nextConfig, middlewareSource, seoSource, pricingPageSource, sitemapSource] =
      await Promise.all([
        readFile(new URL("../../netlify.toml", import.meta.url), "utf8"),
        readFile(new URL("../../next.config.ts", import.meta.url), "utf8"),
        readFile(new URL("../middleware.ts", import.meta.url), "utf8"),
        readFile(new URL("./seo.ts", import.meta.url), "utf8"),
        readFile(new URL("../app/(site)/pricing/page.tsx", import.meta.url), "utf8"),
        readFile(new URL("../app/sitemap.ts", import.meta.url), "utf8"),
      ]);

    for (const fromUrl of [
      "http://www.thesweetfork.com/*",
      "https://www.thesweetfork.com/*",
      "http://thesweetfork.com/*",
    ]) {
      const escaped = fromUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      assert.match(
        netlifyToml,
        new RegExp(
          `\\[\\[redirects\\]\\][\\s\\S]*?from = "${escaped}"\\s+to = "https://thesweetfork\\.com/:splat"\\s+status = 301\\s+force = true`,
        ),
      );
    }

    assert.match(nextConfig, /value:\s*"max-age=31536000; includeSubDomains"/);
    assert.match(nextConfig, /value:\s*"www\.thesweetfork\.com"/);
    assert.match(nextConfig, /destination:\s*"https:\/\/thesweetfork\.com\/:path\*"/);

    assert.match(
      middlewareSource,
      /buildCanonicalTrailingSlashRedirectUrl\(\s*request\.nextUrl\.pathname,\s*request\.nextUrl\.search,\s*\)/,
    );
    assert.match(
      middlewareSource,
      /request\.nextUrl\.pathname === "\/category\/"[\s\S]*?retiredUrlMiddlewareResponse\(\)[\s\S]*?buildCanonicalTrailingSlashRedirectUrl/,
    );
    assert.match(
      middlewareSource,
      /if \(isPreviewOrTemporaryHost\(getRequestHostname\(request\)\)\) \{\s*response\.headers\.set\("X-Robots-Tag", "noindex, nofollow"\);\s*\}\s*return response;/,
    );

    assert.match(seoSource, /const canonicalUrl = buildCanonicalUrl\("\/"\)/);
    assert.match(sitemapSource, /url:\s*buildCanonicalUrl\(route\)/);
    assert.match(seoSource, /"\/pricing":\s*"Custom Cake & Dessert Prices in Centerville, UT"/);
    assert.match(pricingPageSource, /title:\s*"Custom Cake & Dessert Prices in Centerville, UT"/);
  });

  it("301-redirects only the production default sweet-fork-v2.netlify.app host to the apex domain", async () => {
    const netlifyToml = await readFile(new URL("../../netlify.toml", import.meta.url), "utf8");
    const blocks = netlifyToml
      .split(/^\[\[redirects\]\]\s*$/m)
      .slice(1)
      .map((block) => {
        const field = (name: string) =>
          block.match(new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, "m"))?.[1];
        return {
          from: field("from")?.replace(/^"|"$/g, ""),
          to: field("to")?.replace(/^"|"$/g, ""),
          status: field("status"),
          force: field("force"),
        };
      });

    for (const fromUrl of [
      "https://sweet-fork-v2.netlify.app/*",
      "http://sweet-fork-v2.netlify.app/*",
    ]) {
      const matches = blocks.filter((block) => block.from === fromUrl);
      assert.equal(matches.length, 1, `Expected exactly one redirect from ${fromUrl}`);
      assert.deepEqual(matches[0], {
        from: fromUrl,
        to: "https://thesweetfork.com/:splat",
        status: "301",
        force: "true",
      });
    }

    const netlifyAppSources = blocks
      .map((block) => block.from ?? "")
      .filter((from) => /netlify\.app/i.test(from));
    assert.deepEqual(netlifyAppSources.sort(), [
      "http://sweet-fork-v2.netlify.app/*",
      "https://sweet-fork-v2.netlify.app/*",
    ]);
    for (const from of netlifyAppSources) {
      const host = new URL(from.replace(/\*$/, "")).hostname;
      assert.equal(host, "sweet-fork-v2.netlify.app");
      assert.doesNotMatch(host, /\*|--|deploy-preview/);
    }
    assert.doesNotMatch(netlifyToml, /from\s*=\s*"[^"]*\*[^"]*netlify\.app/);
  });
});
