import type { InquiryFeatureFlags } from "@/lib/inquiries/config";
import type { InquiryPricingBaseline, ProductPricingBaseline } from "@/lib/pricing";
import type { ProductType } from "@/types/domain";

export type InquiryCatalogItem = {
  id: string | null;
  productType: ProductType;
  name: string;
  slug: string;
  shortDescription: string;
  requiresConsultation: boolean;
  pricing: ProductPricingBaseline;
  startingAt: number;
  /** Customer-facing note from the current base price row, the same text the pricing page shows. */
  pricingRule?: string;
};

export type StartOrderCatalogSource = "live" | "fallback";

export type StartOrderPageData = {
  catalog: InquiryCatalogItem[];
  catalogSource: StartOrderCatalogSource;
  submissionAvailable: boolean;
  submissionUnavailableMessage?: string;
  featureFlags: InquiryFeatureFlags;
  pricingBaseline: InquiryPricingBaseline;
  deliveryRange: [number, number];
};

export type InquirySubmissionResponse = {
  inquiryId: string;
  persisted: true;
  referenceCode: string;
};
