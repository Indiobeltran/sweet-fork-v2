import "server-only";

import type { Metadata } from "next";

import { buildBrandedTitle, buildCanonicalUrl, canonicalSiteUrl } from "@/lib/public-seo";
import { getPublicSeoData } from "@/lib/site/marketing";

const socialImageSize = {
  height: 630,
  width: 1200,
} as const;

const routeTitleOverrides: Record<string, string> = {
  "/about": "About Our Centerville Home Bakery",
  "/faq": "Cake Ordering & Delivery FAQs",
  "/gallery": "Cake & Cookie Gallery in Davis County",
  "/how-to-order": "How To Order",
  "/pricing": "Custom Cake & Dessert Prices in Centerville, UT",
  "/privacy": "Privacy Policy",
  "/terms": "Order Terms & Policies",
};

type SocialImage = {
  alt: string;
  height: number;
  url: string;
  width: number;
};

type PageMetadataInput = {
  description?: string;
  image?: SocialImage;
  path: string;
  title: string;
};

function getResolvedTitle(path: string, title: string) {
  return routeTitleOverrides[path] ?? title;
}

function getSocialImageUrl(path: string, title: string) {
  const searchParams = new URLSearchParams({
    path,
    title,
  });

  return `/og?${searchParams.toString()}`;
}

function buildSocialImage({
  path,
  siteName,
  title,
}: {
  path: string;
  siteName: string;
  title: string;
}): SocialImage {
  return {
    alt: buildBrandedTitle(title, siteName),
    height: socialImageSize.height,
    url: getSocialImageUrl(path, title),
    width: socialImageSize.width,
  };
}

export async function buildRootMetadata(): Promise<Metadata> {
  const siteUrl = canonicalSiteUrl;
  const canonicalUrl = buildCanonicalUrl("/");
  const seo = await getPublicSeoData();
  const rootSocialImage = buildSocialImage({
    path: "/",
    siteName: seo.siteName,
    title: seo.siteName,
  });

  return {
    metadataBase: new URL(siteUrl),
    applicationName: seo.siteName,
    creator: seo.siteName,
    publisher: seo.siteName,
    title: {
      default: `${seo.siteName} | Custom Cakes & Desserts | Centerville, Utah`,
      template: `%s | ${seo.titleSuffix}`,
    },
    description: seo.defaultDescription,
    category: "food",
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: seo.siteName,
      description: seo.defaultDescription,
      siteName: seo.siteName,
      locale: "en_US",
      type: "website",
      url: canonicalUrl,
      images: [rootSocialImage],
    },
    twitter: {
      card: "summary_large_image",
      title: seo.siteName,
      description: seo.defaultDescription,
      images: [rootSocialImage.url],
    },
    robots: {
      follow: true,
      index: true,
      googleBot: {
        follow: true,
        index: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
    icons: {
      icon: [{ type: "image/jpeg", url: "/brand/favicon.jpg" }],
      apple: [{ type: "image/jpeg", url: "/brand/favicon.jpg" }],
    },
    formatDetection: {
      address: false,
      email: false,
      telephone: false,
    },
  };
}

export async function buildMetadata({
  title,
  description,
  image,
  path,
}: PageMetadataInput): Promise<Metadata> {
  const siteUrl = canonicalSiteUrl;
  const seo = await getPublicSeoData();
  const resolvedTitle = getResolvedTitle(path, title);
  const resolvedDescription = description ?? seo.defaultDescription;
  const canonicalUrl = buildCanonicalUrl(path);
  const brandedTitle = buildBrandedTitle(resolvedTitle, seo.titleSuffix);
  const resolvedImage =
    image ??
    buildSocialImage({
      path,
      siteName: seo.siteName,
      title: resolvedTitle,
    });

  return {
    metadataBase: new URL(siteUrl),
    applicationName: seo.siteName,
    creator: seo.siteName,
    publisher: seo.siteName,
    title: { absolute: brandedTitle },
    category: "food",
    description: resolvedDescription,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: brandedTitle,
      description: resolvedDescription,
      url: canonicalUrl,
      type: "website",
      siteName: seo.siteName,
      images: [resolvedImage],
    },
    twitter: {
      card: "summary_large_image",
      title: brandedTitle,
      description: resolvedDescription,
      images: [resolvedImage.url],
    },
    formatDetection: {
      address: false,
      email: false,
      telephone: false,
    },
  };
}
