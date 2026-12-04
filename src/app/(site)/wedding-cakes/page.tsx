import { notFound } from "next/navigation";

import { ProductPageTemplate } from "@/components/site/product-page-template";
import { buildMetadata } from "@/lib/seo";
import { getPublicProductPageData } from "@/lib/site/marketing";

const slug = "wedding-cakes";

export async function generateMetadata() {
  return buildMetadata({
    title: "Wedding Cakes in Davis County, UT | From $300",
    description:
      "Custom wedding cakes for Bountiful, Farmington, Kaysville, and Davis County. From $300, with Centerville pickup and select delivery. Request a quote.",
    path: "/wedding-cakes",
  });
}

export default async function WeddingCakesPage() {
  const page = await getPublicProductPageData(slug);

  if (!page) {
    notFound();
  }

  return <ProductPageTemplate content={page.content} showcaseItems={page.showcaseItems} />;
}
