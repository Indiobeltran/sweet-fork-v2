"use client";

import Image from "next/image";
import Link from "next/link";

import { getGalleryItemAnalyticsParams } from "@/components/site/gallery-analytics";
import { trackAnalyticsEvent } from "@/lib/analytics/client";
import type { GalleryItem } from "@/types/domain";

// Static preview of recent orders. Keeps the analytics events the old carousel sent on click.
export function HomeGalleryGrid({ items }: Readonly<{ items: GalleryItem[] }>) {
  return (
    <div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        {items.slice(0, 6).map((item, index) => (
          <li key={item.id}>
            <Link
              href="/gallery"
              aria-label={`View ${item.title} in the full gallery`}
              onClick={() =>
                trackAnalyticsEvent(
                  "gallery_item_viewed",
                  getGalleryItemAnalyticsParams(item, index + 1, "/", "home_gallery_card"),
                )
              }
              className="group block"
            >
              <div className="relative aspect-[4/5] overflow-hidden rounded-[1.25rem] bg-cream">
                <Image
                  src={item.imageUrl ?? ""}
                  alt={item.alt}
                  fill
                  quality={82}
                  sizes="(max-width: 640px) calc(50vw - 1.75rem), (max-width: 1280px) 31vw, 400px"
                  className="object-cover transition duration-500 group-hover:scale-[1.03]"
                  style={{ objectPosition: item.objectPosition ?? "center center" }}
                />
              </div>
              <p className="mt-2 line-clamp-1 text-sm text-charcoal/76">{item.title}</p>
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href="/gallery"
        onClick={() =>
          trackAnalyticsEvent("gallery_item_viewed", { page_path: "/", cta_location: "home_gallery_link" })
        }
        className="mt-6 inline-flex min-h-12 items-center justify-center rounded-full border border-charcoal/12 bg-white px-6 text-sm font-semibold text-charcoal transition hover:border-charcoal/24"
      >
        See the full gallery
      </Link>
    </div>
  );
}
