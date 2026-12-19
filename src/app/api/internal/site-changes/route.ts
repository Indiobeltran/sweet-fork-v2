import { listSiteChangesQuerySchema } from "@/lib/decisions/core";
import { guardInternalRequest, internalJson } from "@/lib/decisions/internal-api";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// GET /api/internal/site-changes?since=<iso>&is_test=false  (read-only, for Forky)
export async function GET(request: Request) {
  const blocked = guardInternalRequest(request);
  if (blocked) return blocked;

  const query = listSiteChangesQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  );

  if (!query.success) {
    return internalJson({ error: "Invalid query", issues: query.error.flatten().fieldErrors }, 400);
  }

  const { is_test, limit, since } = query.data;
  let builder = createAdminClient()
    .from("site_change_log")
    .select(
      "id, created_at, updated_at, tier, summary, changes, price_change, status, approved_at, published_at, rolled_back_at, pr_number, pr_url, preview_url, is_test",
    )
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (typeof is_test === "boolean") builder = builder.eq("is_test", is_test);
  if (since) builder = builder.gte("updated_at", since);

  const { data, error } = await builder;

  if (error) {
    console.error("[internal site-changes] list failed", error.message);
    return internalJson({ error: "Could not load site changes" }, 500);
  }

  return internalJson({ site_changes: data ?? [] });
}
