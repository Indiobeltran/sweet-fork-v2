import { StartOrderWizard } from "@/components/inquiry/start-order-wizard";
import { StartOrderWizardV4 } from "@/components/inquiry/start-order-wizard-v4";
import { getStartOrderPageData } from "@/lib/inquiries/catalog";
import { isDescribeIntakeEnabled } from "@/lib/inquiries/describe-flag";
import { getGalleryInquiryContext } from "@/lib/inquiries/gallery-context";
import { isInquiryWizardV4Enabled } from "@/lib/inquiries/wizard-flag";
import { getGalleryItemsForPlacement } from "@/lib/site/marketing";
import { buildMetadata } from "@/lib/seo";

export async function generateMetadata() {
  return buildMetadata({
    title: "Start Your Inquiry",
    description:
      "Submit an order inquiry for custom cakes, wedding cakes, cupcakes, sugar cookies, macarons, and DIY kits in Centerville, Utah.",
    path: "/start-order",
  });
}

export const dynamic = "force-dynamic";

export default async function StartOrderPage() {
  const [pageData, galleryItems, describeEnabled] = await Promise.all([
    getStartOrderPageData(),
    getGalleryItemsForPlacement("gallery.grid"),
    isDescribeIntakeEnabled(),
  ]);
  const galleryContexts = galleryItems.flatMap((item) => {
    const context = getGalleryInquiryContext(item);
    return context && pageData.catalog.some((product) => product.productType === context.productType)
      ? [context]
      : [];
  });

  if (isInquiryWizardV4Enabled()) {
    return (
      <div className="pb-4 pt-0 sm:pb-6 sm:pt-8">
        <StartOrderWizardV4 {...pageData} galleryContexts={galleryContexts} describeEnabled={describeEnabled} />
      </div>
    );
  }

  return (
    <div className="pb-6 pt-2.5 sm:pt-10">
      <h1 className="sr-only">Start your inquiry</h1>
      <StartOrderWizard {...pageData} galleryContexts={galleryContexts} />
    </div>
  );
}
