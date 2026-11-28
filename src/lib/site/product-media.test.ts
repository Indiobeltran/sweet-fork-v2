import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve as resolvePath } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { GalleryItem } from "@/types/domain";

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
const { getProductGalleryCategoryNames, getSafeObjectPosition } = await import("./product-media.ts");
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
const { getProductShowcaseItemsBySlug } = await import("./marketing.ts");

describe("product media helpers", () => {
  it("maps every product page slug to its gallery category names", () => {
    assert.deepEqual(getProductGalleryCategoryNames("custom-cakes"), ["Custom Cakes"]);
    assert.deepEqual(getProductGalleryCategoryNames("wedding-cakes"), ["Wedding Cakes"]);
    assert.deepEqual(getProductGalleryCategoryNames("cupcakes"), ["Cupcakes"]);
    assert.deepEqual(getProductGalleryCategoryNames("sugar-cookies"), ["Sugar Cookies"]);
    assert.deepEqual(getProductGalleryCategoryNames("macarons"), ["Macarons"]);
    assert.deepEqual(getProductGalleryCategoryNames("diy-kits"), ["DIY Kits"]);
    assert.deepEqual(getProductGalleryCategoryNames("unknown"), []);
  });

  it("keeps image object-position values safe for inline styles", () => {
    assert.equal(getSafeObjectPosition({ x: 0.35, y: 0.2 }), "35% 20%");
    assert.equal(getSafeObjectPosition({ x: 42, y: 58 }), "42% 58%");
    assert.equal(
      getSafeObjectPosition(null, { objectPosition: "center 38%" }),
      "center 38%",
    );
    assert.equal(
      getSafeObjectPosition(null, { objectPosition: "url(javascript:alert(1))" }),
      "center center",
    );
  });
});

describe("getProductShowcaseItemsBySlug backfill regression", () => {
  it("backfills from category-matched gallery.grid when explicit product.gallery only contains the hero image", async () => {
    const heroItem: GalleryItem = {
      id: "asset-hero-cookies",
      title: "Spring Floral Cookies",
      alt: "Spring floral decorated sugar cookies",
      category: "Sugar Cookies",
      imageUrl: "https://cdn.thesweetfork.com/marketing/spring-cookies.jpg",
    };

    const gridItems: GalleryItem[] = [
      heroItem,
      {
        id: "asset-cake-1",
        title: "Garden Birthday Cake",
        alt: "Garden birthday cake",
        category: "Custom Cakes",
        imageUrl: "https://cdn.thesweetfork.com/marketing/garden-cake.jpg",
      },
      {
        id: "asset-cookies-2",
        title: "Bridal Shower Cookie Set",
        alt: "Bridal shower sugar cookies",
        category: "Sugar Cookies",
        imageUrl: "https://cdn.thesweetfork.com/marketing/bridal-cookies.jpg",
      },
      {
        id: "asset-cookies-3",
        title: "Baby Welcome Sugar Cookies",
        alt: "Baby welcome sugar cookies",
        category: "Sugar Cookies",
        imageUrl: "https://cdn.thesweetfork.com/marketing/baby-cookies.jpg",
      },
    ];

    const calls: string[] = [];
    const items = await getProductShowcaseItemsBySlug(
      "sugar-cookies",
      { id: heroItem.id, src: heroItem.imageUrl! },
      {
        limit: 4,
        deps: {
          hasExplicitPageMediaPlacement: async (key: string) => {
            assert.equal(key, "product.gallery.sugar-cookies");
            return true;
          },
          getGalleryItemsForPlacement: async (key: string) => {
            calls.push(key);
            if (key === "product.gallery.sugar-cookies") {
              return [heroItem];
            }
            if (key === "gallery.grid") {
              return gridItems;
            }
            return [];
          },
        },
      },
    );

    assert.deepEqual(calls, ["product.gallery.sugar-cookies", "gallery.grid"]);
    assert.deepEqual(
      items.map((item: GalleryItem) => item.id),
      ["asset-cookies-2", "asset-cookies-3"],
    );
  });

  it("preserves explicit non-hero items first and backfills remaining slots without duplicating hero or explicit items", async () => {
    const explicitItem: GalleryItem = {
      id: "explicit-macaron-1",
      title: "Pistachio & Raspberry Tower",
      alt: "Pistachio and raspberry macaron tower",
      category: "Celebration",
      imageUrl: "https://cdn.thesweetfork.com/marketing/macaron-tower.jpg",
    };

    const gridItems: GalleryItem[] = [
      {
        id: "hero-macaron",
        title: "Hero Macaron Box",
        alt: "Hero macaron box",
        category: "Macarons",
        imageUrl: "https://cdn.thesweetfork.com/marketing/MACARON-HERO.JPG",
      },
      {
        id: "duplicate-explicit-by-url",
        title: "Duplicate URL Macaron Tower",
        alt: "Duplicate URL macaron tower",
        category: "Macarons",
        imageUrl: "https://cdn.thesweetfork.com/marketing/MACARON-TOWER.JPG",
      },
      {
        id: "grid-macaron-2",
        title: "Pastel Favor Macarons",
        alt: "Pastel favor macarons",
        category: "Macarons",
        imageUrl: "https://cdn.thesweetfork.com/marketing/pastel-macarons.jpg",
      },
      {
        id: "grid-macaron-3",
        title: "Lemon Curd Macarons",
        alt: "Lemon curd macarons",
        category: "Macarons",
        imageUrl: "https://cdn.thesweetfork.com/marketing/lemon-macarons.jpg",
      },
      {
        id: "grid-macaron-4",
        title: "Vanilla Bean Macarons",
        alt: "Vanilla bean macarons",
        category: "Macarons",
        imageUrl: "https://cdn.thesweetfork.com/marketing/vanilla-macarons.jpg",
      },
    ];

    const items = await getProductShowcaseItemsBySlug(
      "macarons",
      {
        id: "hero-macaron",
        src: "https://cdn.thesweetfork.com/marketing/macaron-hero.jpg",
      },
      {
        limit: 3,
        deps: {
          hasExplicitPageMediaPlacement: async () => true,
          getGalleryItemsForPlacement: async (key: string) =>
            key === "product.gallery.macarons" ? [explicitItem] : gridItems,
        },
      },
    );

    assert.deepEqual(
      items.map((item: GalleryItem) => item.id),
      ["explicit-macaron-1", "grid-macaron-2", "grid-macaron-3"],
    );
  });

  it("skips gallery.grid fetch when explicit product.gallery already fills the requested limit", async () => {
    const explicitItems: GalleryItem[] = [
      {
        id: "cake-1",
        title: "Cake 1",
        alt: "Cake 1",
        category: "Custom Cakes",
        imageUrl: "https://cdn.thesweetfork.com/marketing/cake-1.jpg",
      },
      {
        id: "cake-2",
        title: "Cake 2",
        alt: "Cake 2",
        category: "Custom Cakes",
        imageUrl: "https://cdn.thesweetfork.com/marketing/cake-2.jpg",
      },
    ];

    let gridFetched = false;
    const items = await getProductShowcaseItemsBySlug(
      "custom-cakes",
      { id: "hero-cake", src: "https://cdn.thesweetfork.com/marketing/hero.jpg" },
      {
        limit: 2,
        deps: {
          hasExplicitPageMediaPlacement: async () => true,
          getGalleryItemsForPlacement: async (key: string) => {
            if (key === "gallery.grid") {
              gridFetched = true;
            }
            return explicitItems;
          },
        },
      },
    );

    assert.equal(gridFetched, false);
    assert.equal(items.length, 2);
  });
});
