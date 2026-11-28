"use server";

import { requireAdmin } from "@/lib/auth";
import {
  getSafeRedirectTarget,
  parseOptionalString,
  parseRequiredString,
  revalidatePaths,
} from "@/lib/admin/action-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import {
  Constants,
  type Enums,
  type TablesInsert,
  type TablesUpdate,
} from "@/types/supabase.generated";

const studioRedirectPath = "/admin/studio";

function redirectToStudio(
  redirectTarget: string,
  notice: string,
  clientId?: string | null,
): never {
  const url = new URL(redirectTarget, "http://localhost");
  url.searchParams.set("notice", notice);
  if (clientId) {
    url.searchParams.set("client", clientId);
  }

  redirect(`${url.pathname}${url.search}`);
}

export async function saveStudioClientProfile(formData: FormData) {
  await requireAdmin();

  const redirectTarget = getSafeRedirectTarget(
    formData.get("redirectTo"),
    studioRedirectPath,
    studioRedirectPath,
  );
  const customerId = parseRequiredString(formData.get("customerId"));
  const fullName = parseRequiredString(formData.get("fullName"));
  const email = parseOptionalString(formData.get("email"));
  const phone = parseOptionalString(formData.get("phone"));
  const instagramHandle = parseOptionalString(formData.get("instagramHandle"));
  const preferredContactRaw = parseRequiredString(formData.get("preferredContact")) || "text";
  const defaultFulfillmentRaw = parseOptionalString(formData.get("defaultFulfillmentMethod"));
  const notes = parseOptionalString(formData.get("notes"));

  if (!customerId || fullName.length < 2) {
    redirectToStudio(redirectTarget, "client-error", customerId || null);
  }

  const preferredContact: Enums<"contact_preference"> =
    Constants.public.Enums.contact_preference.includes(
      preferredContactRaw as Enums<"contact_preference">,
    )
      ? (preferredContactRaw as Enums<"contact_preference">)
      : "email";

  const defaultFulfillmentMethod: Enums<"fulfillment_method"> | null =
    defaultFulfillmentRaw &&
    Constants.public.Enums.fulfillment_method.includes(
      defaultFulfillmentRaw as Enums<"fulfillment_method">,
    )
      ? (defaultFulfillmentRaw as Enums<"fulfillment_method">)
      : null;

  const supabase = createAdminClient();
  const payload: TablesUpdate<"customers"> = {
    default_fulfillment_method: defaultFulfillmentMethod,
    email,
    full_name: fullName,
    instagram_handle: instagramHandle,
    notes,
    phone,
    preferred_contact: preferredContact,
  };

  const { error } = await supabase.from("customers").update(payload).eq("id", customerId);

  if (error) {
    console.error("Unable to update Studio CRM client.", error);
    redirectToStudio(redirectTarget, "client-error", customerId);
  }

  revalidatePaths([
    studioRedirectPath,
    "/admin/customers",
    `/admin/customers/${customerId}`,
    "/admin/orders",
    "/admin/website",
  ]);
  redirectToStudio(redirectTarget, "client-saved", customerId);
}

export async function createStudioClientAction(formData: FormData) {
  await requireAdmin();

  const redirectTarget = getSafeRedirectTarget(
    formData.get("redirectTo"),
    studioRedirectPath,
    studioRedirectPath,
  );
  const fullName = parseRequiredString(formData.get("fullName"));
  const email = parseOptionalString(formData.get("email"));
  const phone = parseOptionalString(formData.get("phone"));
  const preferredContactRaw = parseRequiredString(formData.get("preferredContact")) || "text";
  const notes = parseOptionalString(formData.get("notes"));

  if (fullName.length < 2) {
    redirectToStudio(redirectTarget, "client-error");
  }

  const preferredContact: Enums<"contact_preference"> =
    Constants.public.Enums.contact_preference.includes(
      preferredContactRaw as Enums<"contact_preference">,
    )
      ? (preferredContactRaw as Enums<"contact_preference">)
      : "text";

  const supabase = createAdminClient();
  const insertPayload: TablesInsert<"customers"> = {
    email,
    full_name: fullName,
    lead_source: "studio-manual",
    notes,
    phone,
    preferred_contact: preferredContact,
  };

  const { data, error } = await supabase
    .from("customers")
    .insert(insertPayload)
    .select("id")
    .single();

  if (error || !data) {
    console.error("Unable to create Studio CRM client.", error);
    redirectToStudio(redirectTarget, "client-error");
  }

  revalidatePaths([studioRedirectPath, "/admin/customers", "/admin/website"]);
  redirectToStudio(redirectTarget, "client-created", data.id);
}
