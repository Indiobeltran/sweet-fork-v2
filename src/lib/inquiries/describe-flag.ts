import "server-only";

import { getBusinessDateKey } from "@/lib/business-time";
import { currentUsage, DESCRIBE_USAGE_KEY, isUsageSpent } from "@/lib/inquiries/describe-usage";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * "Describe your order" is on only when all three say so:
 * 1. NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED=true for this deploy (netlify.toml sets it for deploy previews only;
 *    NEXT_PUBLIC_ so Next bakes it in at build, since netlify.toml variables never reach functions at run time), and
 * 2. Admin → Settings → Inquiry feature flags → describeEnabled is true.
 * 3. Today's reads and this month's tokens are not spent (describe-usage.ts).
 * The rows are not public, so it is read with the service-role client. Any doubt (missing key,
 * missing flag row, read error) means off. A missing usage row just means nothing has been read yet.
 */
export async function isDescribeIntakeEnabled() {
  if (process.env.NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED !== "true") {
    return false;
  }

  try {
    const { data, error } = await createAdminClient()
      .from("site_settings")
      .select("setting_key, value_json")
      .in("setting_key", ["inquiry.flags", DESCRIBE_USAGE_KEY]);
    const flags = data?.find((row) => row.setting_key === "inquiry.flags")?.value_json;
    const usage = data?.find((row) => row.setting_key === DESCRIBE_USAGE_KEY)?.value_json;

    return (
      !error &&
      typeof flags === "object" &&
      flags !== null &&
      !Array.isArray(flags) &&
      flags.describeEnabled === true &&
      !isUsageSpent(currentUsage(usage, getBusinessDateKey()))
    );
  } catch {
    return false;
  }
}
