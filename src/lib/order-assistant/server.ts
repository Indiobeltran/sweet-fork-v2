import "server-only";

import {
  buildDetailCatalog,
  sameDbValue,
  type DetailItem,
  type DetailSource,
  type DetailWrite,
  type EntityType,
} from "@/lib/order-assistant/core";
import { createAdminClient } from "@/lib/supabase/admin";

export type LoadedEntity = DetailSource & {
  customerName: string;
  linkedInquiry: (Record<string, unknown> & { id: string }) | null;
};

const ITEM_COLUMNS = "id, product_label, flavor_notes, design_notes";

/** Loads one inquiry or order with its items; null if it does not exist. */
export async function loadDetailEntity(type: EntityType, id: string): Promise<LoadedEntity | null> {
  const db = createAdminClient();

  if (type === "inquiry") {
    const [{ data: row, error }, { data: items, error: itemsError }] = await Promise.all([
      db
        .from("inquiries")
        .select("id, customer_name, event_date, event_time, delivery_window, fulfillment_method, internal_summary, status, archived_at, reviewed_at")
        .eq("id", id)
        .maybeSingle(),
      db.from("inquiry_items").select(ITEM_COLUMNS).eq("inquiry_id", id).order("sort_order"),
    ]);
    if (error || itemsError) throw new Error("load failed");
    if (!row) return null;
    return { customerName: row.customer_name, items: (items ?? []) as DetailItem[], linkedInquiry: null, row, type };
  }

  const [{ data: row, error }, { data: items, error: itemsError }] = await Promise.all([
    db
      .from("orders")
      .select(
        "id, customer_id, inquiry_id, order_kind, event_date, fulfillment_window, fulfillment_method, production_notes, internal_summary, status, quoted_at, confirmed_at, fulfilled_at, completed_at, cancelled_at, customers(full_name)",
      )
      .eq("id", id)
      .maybeSingle(),
    db.from("order_items").select(ITEM_COLUMNS).eq("order_id", id).order("sort_order"),
  ]);
  if (error || itemsError) throw new Error("load failed");
  if (!row) return null;

  let linkedInquiry: LoadedEntity["linkedInquiry"] = null;
  if (row.inquiry_id) {
    const { data, error: inquiryError } = await db
      .from("inquiries")
      .select("id, event_date, delivery_window, fulfillment_method, internal_summary")
      .eq("id", row.inquiry_id)
      .maybeSingle();
    if (inquiryError) throw new Error("load failed");
    linkedInquiry = data;
  }

  const customer = row.customers as { full_name?: string } | null;
  return { customerName: customer?.full_name ?? "this customer", items: (items ?? []) as DetailItem[], linkedInquiry, row, type };
}

export function catalogFor(entity: LoadedEntity) {
  return buildDetailCatalog(entity);
}

/**
 * Applies (or undoes) a stored write list. First re-reads every touched column:
 * if anything no longer matches what we expect, nothing is written (returns false).
 */
export async function runDetailWrites(writes: DetailWrite[], direction: "apply" | "undo"): Promise<boolean> {
  const db = createAdminClient();
  const groups = new Map<string, { columns: DetailWrite[]; rowId: string; table: DetailWrite["table"] }>();

  for (const write of writes) {
    const key = `${write.table}:${write.rowId}`;
    const group = groups.get(key) ?? { columns: [], rowId: write.rowId, table: write.table };
    group.columns.push(write);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    const { data, error } = await db
      .from(group.table)
      .select(group.columns.map((write) => write.column).join(", "))
      .eq("id", group.rowId)
      .maybeSingle();
    if (error) throw new Error("read failed");
    if (!data) return false;
    const live = data as unknown as Record<string, unknown>;
    const expected = (write: DetailWrite) => (direction === "apply" ? write.before : write.after);
    if (!group.columns.every((write) => sameDbValue(live[write.column], expected(write)))) return false;
  }

  // shortcut: one update per row, not one transaction; a mid-way failure marks the log row failed.
  for (const group of groups.values()) {
    const patch = Object.fromEntries(
      group.columns.map((write) => [write.column, direction === "apply" ? write.after : write.before]),
    );
    const { error } = await db.from(group.table).update(patch as never).eq("id", group.rowId);
    if (error) throw new Error("write failed");
  }

  return true;
}
