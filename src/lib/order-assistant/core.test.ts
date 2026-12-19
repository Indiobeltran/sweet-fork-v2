import assert from "node:assert/strict";
import test from "node:test";

import {
  formatDetailValue,
  buildDetailCatalog,
  buildDetailWrites,
  parseStoredWrites,
  sameDbValue,
  validateDetailProposal,
  // @ts-expect-error Node's strip-types runner needs explicit TypeScript extensions.
} from "./core.ts";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const INQ_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "33333333-3333-4333-8333-333333333333";
const NOW = "2026-12-18T20:00:00.000Z";

const orderRow = {
  cancelled_at: null,
  completed_at: null,
  confirmed_at: null,
  event_date: "2026-12-20",
  fulfilled_at: null,
  fulfillment_method: "pickup",
  fulfillment_window: null,
  id: ORDER_ID,
  inquiry_id: INQ_ID,
  internal_summary: "Peanut allergy.",
  order_kind: "main",
  production_notes: null,
  quoted_at: "2026-12-01T00:00:00Z",
  status: "quoted",
  total_amount: 120,
};
const items = [{ design_notes: null, flavor_notes: "Vanilla", id: ITEM_ID, product_label: "6 inch cake" }];
const orderCatalog = buildDetailCatalog({ items, row: orderRow, type: "order" });
const inquiryCatalog = buildDetailCatalog({
  items: [],
  row: { archived_at: null, event_date: "2026-12-20", id: INQ_ID, reviewed_at: null, status: "new" },
  type: "inquiry",
});

const reply = (changes: Array<{ field_id: string; new_value: string }>) => ({ changes, reply: "", summary: "Update." });

test("catalog is the allowlist: no money, payment or contact columns", () => {
  const ids = orderCatalog.map((field: { id: string }) => field.id);
  assert.deepEqual(ids, [
    "event_date",
    "fulfillment_window",
    "fulfillment_method",
    "production_notes",
    "internal_summary",
    "status",
    "item/0/flavor_notes",
    "item/0/design_notes",
  ]);
  assert.equal(orderCatalog[6].rowId, ITEM_ID);
  assert.equal(orderCatalog[6].table, "order_items");
});

test("anything off the allowlist or malformed rejects the whole proposal", () => {
  const ok = { field_id: "fulfillment_window", new_value: "10:00 AM" };
  const bad = [
    [ok, { field_id: "total_amount", new_value: "0" }],
    [{ field_id: "payments", new_value: "x" }],
    [{ field_id: "status", new_value: "deleted" }],
    [{ field_id: "event_date", new_value: "2026-02-30" }],
    [{ field_id: "event_date", new_value: "next Saturday" }],
    [{ field_id: "fulfillment_method", new_value: "shipping" }],
    [{ field_id: "internal_summary", new_value: "x".repeat(4001) }],
    [{ field_id: "internal_summary", new_value: "bad\u0007bell" }],
    [ok, ok],
  ];
  for (const changes of bad) {
    assert.equal(validateDetailProposal(reply(changes), orderCatalog, "note"), null, JSON.stringify(changes));
  }
  assert.equal(validateDetailProposal({ changes: "x" }, orderCatalog, "note"), null);
});

test("pickup time change is plain, with no confirm", () => {
  const proposal = validateDetailProposal(
    reply([
      { field_id: "fulfillment_window", new_value: " 10:00 AM " },
      { field_id: "fulfillment_method", new_value: "Pickup" },
    ]),
    orderCatalog,
    "Erika confirmed 10 AM pickup",
  );
  assert.deepEqual(proposal?.changes, [
    { after: "10:00 AM", before: "", fieldId: "fulfillment_window", label: "Pickup/delivery time" },
  ]);
  assert.deepEqual(proposal?.confirmReasons, []);
});

test("status, payment and price need an explicit confirm", () => {
  const status = validateDetailProposal(reply([{ field_id: "status", new_value: "cancelled" }]), orderCatalog, "Cancel it");
  assert.deepEqual(status?.confirmReasons, ["status"]);
  const paid = validateDetailProposal(
    reply([{ field_id: "internal_summary", new_value: "Peanut allergy.\nPaid deposit by Venmo." }]),
    orderCatalog,
    "She paid the deposit",
  );
  assert.deepEqual(paid?.confirmReasons, ["payment"]);
  const price = validateDetailProposal(reply([]), orderCatalog, "Make the total $150");
  assert.deepEqual(price?.confirmReasons, ["price"]);
  assert.deepEqual(price?.changes, []);
});

test("writes carry before/after plus status timestamps and the linked inquiry mirror", () => {
  const proposal = validateDetailProposal(
    reply([
      { field_id: "status", new_value: "confirmed" },
      { field_id: "fulfillment_window", new_value: "10:30 AM" },
      { field_id: "item/0/flavor_notes", new_value: "Lemon raspberry" },
    ]),
    orderCatalog,
    "Booked, 10:30, lemon raspberry",
  );
  const writes = buildDetailWrites({
    catalog: orderCatalog,
    changes: proposal!.changes,
    linkedInquiry: { delivery_window: "Morning", id: INQ_ID },
    now: NOW,
    row: orderRow,
    type: "order",
  });
  assert.deepEqual(writes, [
    { after: "confirmed", before: "quoted", column: "status", rowId: ORDER_ID, table: "orders" },
    { after: "10:30 AM", before: null, column: "fulfillment_window", rowId: ORDER_ID, table: "orders" },
    { after: "Lemon raspberry", before: "Vanilla", column: "flavor_notes", rowId: ITEM_ID, table: "order_items" },
    { after: writes[3].after, before: null, column: "confirmed_at", rowId: ORDER_ID, table: "orders" },
    { after: "10:30 AM", before: "Morning", column: "delivery_window", rowId: INQ_ID, table: "inquiries" },
  ]);
  assert.ok(writes[3].after);
  assert.deepEqual(parseStoredWrites(JSON.parse(JSON.stringify(writes))), writes);
  assert.deepEqual(parseStoredWrites([{ table: "payments", rowId: ORDER_ID, column: "amount", before: null, after: "0" }]), []);
});

test("closing an inquiry sets archived/reviewed like the status form", () => {
  const proposal = validateDetailProposal(reply([{ field_id: "status", new_value: "archived" }]), inquiryCatalog, "Close out, no reply");
  const writes = buildDetailWrites({
    catalog: inquiryCatalog,
    changes: proposal!.changes,
    linkedInquiry: null,
    now: NOW,
    row: { archived_at: null, id: INQ_ID, reviewed_at: null, status: "new" },
    type: "inquiry",
  });
  assert.deepEqual(
    writes.map((write: { column: string; after: string | null }) => [write.column, write.after]),
    [
      ["status", "archived"],
      ["archived_at", NOW],
      ["reviewed_at", NOW],
    ],
  );
});

test("timestamps compare by instant, text exactly", () => {
  assert.ok(sameDbValue("2026-12-18T20:00:00+00:00", NOW));
  assert.ok(sameDbValue(null, null));
  assert.ok(!sameDbValue("Vanilla", "vanilla"));
});

test("formatDetailValue shows weekday + relative dates and plain status words", () => {
  assert.equal(formatDetailValue("date", "2026-12-20", "2026-12-19"), "Sun, Dec 20 · tomorrow");
  assert.equal(formatDetailValue("enum", "in-production", "2026-12-19"), "Baking");
  assert.equal(formatDetailValue("enum", "pickup", "2026-12-19"), "Pickup");
  assert.equal(formatDetailValue("text", "10 AM", "2026-12-19"), "10 AM");
  assert.equal(formatDetailValue("date", "", "2026-12-19"), "");
});
