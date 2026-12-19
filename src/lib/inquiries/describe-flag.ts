import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * "In my own words" is on only when both gates say so:
 * 1. NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED=true for this deploy (netlify.toml sets it for deploy previews only;
 *    NEXT_PUBLIC_ so Next bakes it in at build, since netlify.toml variables never reach functions at run time), and
 * 2. Admin → Settings → Inquiry feature flags → describeEnabled is true.
 * The flag row is not public, so it is read with the service-role client. Any doubt (missing key,
 * missing row, read error) means off.
 */
export async function isDescribeIntakeEnabled() {
  if (process.env.NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED !== "true") {
    return false;
  }

  try {
    const { data, error } = await createAdminClient()
      .from("site_settings")
      .select("value_json")
      .eq("setting_key", "inquiry.flags")
      .maybeSingle();
    const value = data?.value_json;

    return !error && typeof value === "object" && value !== null && !Array.isArray(value) && value.describeEnabled === true;
  } catch {
    return false;
  }
}
