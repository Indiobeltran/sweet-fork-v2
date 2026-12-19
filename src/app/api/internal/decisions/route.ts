import {
  computeDecisionExpiry,
  createDecisionsRequestSchema,
  listDecisionsQuerySchema,
} from "@/lib/decisions/core";
import { guardInternalRequest, internalJson } from "@/lib/decisions/internal-api";
import { expireStaleDecisions } from "@/lib/decisions/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/types/supabase.generated";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

// GET /api/internal/decisions?status=answered&unprocessed=1&is_test=false
export async function GET(request: Request) {
  const blocked = guardInternalRequest(request);
  if (blocked) return blocked;

  const query = listDecisionsQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  );

  if (!query.success) {
    return internalJson({ error: "Invalid query", issues: query.error.flatten().fieldErrors }, 400);
  }

  await expireStaleDecisions();

  const { is_test, kind, limit, since, status, unprocessed } = query.data;
  let builder = createAdminClient().from("decisions").select("*").order("updated_at", { ascending: false }).limit(limit);

  if (status) builder = builder.eq("status", status);
  if (kind) builder = builder.eq("kind", kind);
  if (typeof is_test === "boolean") builder = builder.eq("is_test", is_test);
  if (since) builder = builder.gte("updated_at", since);
  // "Unprocessed" means an answer or correction Forky has not acted on yet.
  if (unprocessed) builder = builder.eq("status", status ?? "answered").is("processed_at", null);

  const { data, error } = await builder;

  if (error) {
    console.error("[internal decisions] list failed", error.message);
    return internalJson({ error: "Could not load decisions" }, 500);
  }

  return internalJson({ decisions: data ?? [] });
}

// POST /api/internal/decisions  { decisions: [...] }
// A repeated dedupe_key returns the existing row unchanged (created: false), so retries never duplicate.
export async function POST(request: Request) {
  const blocked = guardInternalRequest(request);
  if (blocked) return blocked;

  const rawBody = await request.text();

  if (rawBody.length > MAX_BODY_BYTES) {
    return internalJson({ error: "Body too large" }, 413);
  }

  let json: unknown;

  try {
    json = JSON.parse(rawBody);
  } catch {
    return internalJson({ error: "Invalid JSON" }, 400);
  }

  const parsed = createDecisionsRequestSchema.safeParse(json);

  if (!parsed.success) {
    return internalJson({ error: "Invalid decisions", issues: parsed.error.flatten() }, 400);
  }

  const admin = createAdminClient();
  const origin = new URL(request.url).origin;
  const now = new Date();
  const results: Array<{ created: boolean; dedupe_key: string | null; id: string; url: string }> = [];

  for (const input of parsed.data.decisions) {
    if (input.dedupe_key) {
      const { data: existing } = await admin
        .from("decisions")
        .select("id")
        .eq("dedupe_key", input.dedupe_key)
        .maybeSingle();

      if (existing) {
        results.push({ created: false, dedupe_key: input.dedupe_key, id: existing.id, url: `${origin}/admin/decisions/${existing.id}` });
        continue;
      }
    }

    const row: TablesInsert<"decisions"> = {
      ...input,
      created_by: "forky",
      expires_at: input.expires_at ?? computeDecisionExpiry(now, input.event_date).toISOString(),
      kind: "question",
    };

    const { data, error } = await admin.from("decisions").insert(row).select("id").single();

    if (error) {
      // A concurrent request may have inserted the same dedupe_key first.
      if (error.code === "23505" && input.dedupe_key) {
        const { data: raced } = await admin.from("decisions").select("id").eq("dedupe_key", input.dedupe_key).maybeSingle();

        if (raced) {
          results.push({ created: false, dedupe_key: input.dedupe_key, id: raced.id, url: `${origin}/admin/decisions/${raced.id}` });
          continue;
        }
      }

      console.error("[internal decisions] insert failed", error.code, error.message);
      return internalJson(
        { decisions: results, error: error.code === "23503" ? "Unknown inquiry_id or order_id" : "Could not save decision" },
        error.code === "23503" ? 400 : 500,
      );
    }

    results.push({ created: true, dedupe_key: input.dedupe_key ?? null, id: data.id, url: `${origin}/admin/decisions/${data.id}` });
  }

  return internalJson({ decisions: results }, 201);
}
