"use server";

import { requireAdmin } from "@/lib/auth";
import {
  getSafeRedirectTarget,
  parseBoolean,
  parseOptionalString,
  parseRequiredString,
  revalidatePaths,
} from "@/lib/admin/action-helpers";
import {
  applyManualReviewedToggle,
  MANUAL_REVIEWED_CLIENTS_SETTING_KEY,
  parseManualReviewedClients,
  toManualReviewedSettingJson,
} from "@/lib/admin/manual-reviews";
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

export async function toggleStudioClientReviewedAction(formData: FormData) {
  await requireAdmin();

  const redirectTarget = getSafeRedirectTarget(
    formData.get("redirectTo"),
    studioRedirectPath,
    studioRedirectPath,
  );
  const customerId = parseRequiredString(formData.get("customerId"));
  const reviewed = parseBoolean(formData.get("reviewed"));

  if (!customerId) {
    redirectToStudio(redirectTarget, "client-error");
  }

  const supabase = createAdminClient();
  const { data: existingRow, error: loadError } = await supabase
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", MANUAL_REVIEWED_CLIENTS_SETTING_KEY)
    .maybeSingle();

  if (loadError) {
    console.error("Unable to load manual review setting.", loadError);
    redirectToStudio(redirectTarget, "client-error", customerId);
  }

  const currentState = parseManualReviewedClients(existingRow?.value_json ?? null);
  const nextState = applyManualReviewedToggle(currentState, {
    customerId,
    reviewed,
  });

  const { error } = await supabase.from("site_settings").upsert(
    {
      category_key: "studio",
      description: "Clients and orders manually marked as reviewed on Google.",
      is_public: false,
      label: "Studio Manual Reviewed Clients",
      setting_key: MANUAL_REVIEWED_CLIENTS_SETTING_KEY,
      value_json: toManualReviewedSettingJson(nextState),
    },
    { onConflict: "setting_key" },
  );

  if (error) {
    console.error("Unable to toggle manual review mark for Studio client.", error);
    redirectToStudio(redirectTarget, "client-error", customerId);
  }

  revalidatePaths(["/admin", studioRedirectPath, "/admin/customers", `/admin/customers/${customerId}`]);
  redirectToStudio(
    redirectTarget,
    reviewed ? "client-reviewed" : "client-review-cleared",
    customerId,
  );
}
