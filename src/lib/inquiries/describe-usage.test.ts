import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  currentUsage,
  DESCRIBE_USAGE_KEY,
  isUsageSpent,
  MAX_READS_PER_DAY,
  MAX_TOKENS_PER_MONTH,
  recordDescribeTokens,
  reserveDescribeRead,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} from "./describe-usage.ts";

type Row = { value_json: unknown; updated_at: string };

/** Just enough of the Supabase query builder for describe-usage.ts, over one in-memory row. */
function fakeClient(options: { row?: Row; failRead?: boolean; failWrite?: boolean; beforeUpdate?: (row: Row) => void } = {}) {
  const state = { row: options.row, tick: 0, inserts: 0, updates: 0 };
  const stamp = () => `2026-12-19T00:00:00.${String((state.tick += 1)).padStart(6, "0")}+00:00`;

  const client = {
    from(table: string) {
      assert.equal(table, "site_settings");
      return {
        select: () => ({
          eq: (column: string, key: string) => {
            assert.deepEqual([column, key], ["setting_key", DESCRIBE_USAGE_KEY]);
            return {
              maybeSingle: async () =>
                options.failRead ? { data: null, error: { message: "down" } } : { data: state.row ? { ...state.row } : null, error: null },
            };
          },
        }),
        insert: async (row: { value_json: unknown; is_public: boolean }) => {
          assert.equal(row.is_public, false);
          if (options.failWrite) return { error: { code: "500" } };
          if (state.row) return { error: { code: "23505" } };
          state.inserts += 1;
          state.row = { value_json: row.value_json, updated_at: stamp() };
          return { error: null };
        },
        update: (patch: { value_json: unknown }) => ({
          eq: () => ({
            eq: (_column: string, updatedAt: string) => ({
              select: async () => {
                if (options.failWrite) return { data: null, error: { message: "down" } };
                if (state.row) options.beforeUpdate?.(state.row);
                if (!state.row || state.row.updated_at !== updatedAt) return { data: [], error: null };
                state.updates += 1;
                state.row = { value_json: patch.value_json, updated_at: stamp() };
                return { data: [{ id: "row" }], error: null };
              },
            }),
          }),
        }),
      };
    },
  };

  return { client: client as unknown as Parameters<typeof reserveDescribeRead>[0], state };
}

const today = "2026-12-19";

describe("describe usage counter", () => {
  it("starts a new day's reads and a new month's tokens at zero", () => {
    assert.deepEqual(currentUsage({ day: "2026-12-18", reads: 60, month: "2026-12", tokens: 900 }, today), {
      day: today,
      reads: 0,
      month: "2026-12",
      tokens: 900,
    });
    assert.deepEqual(currentUsage({ day: "2026-11-30", reads: 4, month: "2026-11", tokens: 1_999_999 }, "2026-12-01").tokens, 0);
    assert.deepEqual(currentUsage("garbage", today), { day: today, reads: 0, month: "2026-12", tokens: 0 });
    assert.equal(currentUsage({ day: today, reads: -5, month: "2026-12", tokens: "lots" }, today).reads, 0);
  });

  it("is spent at 60 reads a day or 2,000,000 tokens a month", () => {
    assert.equal(MAX_READS_PER_DAY, 60);
    assert.equal(MAX_TOKENS_PER_MONTH, 2_000_000);
    assert.equal(isUsageSpent({ day: today, reads: 59, month: "2026-12", tokens: 1_999_999 }), false);
    assert.equal(isUsageSpent({ day: today, reads: 60, month: "2026-12", tokens: 0 }), true);
    assert.equal(isUsageSpent({ day: today, reads: 0, month: "2026-12", tokens: 2_000_000 }), true);
  });

  it("creates the row on the first read, then counts reads and tokens", async () => {
    const { client, state } = fakeClient();
    assert.equal(await reserveDescribeRead(client, today), "ok");
    assert.equal(await reserveDescribeRead(client, today), "ok");
    assert.equal(await recordDescribeTokens(client, today, 1200), "ok");
    assert.equal(state.inserts, 1);
    assert.deepEqual(state.row?.value_json, { day: today, reads: 2, month: "2026-12", tokens: 1200 });
  });

  it("refuses the 61st read of the day and any read once the month's tokens are spent", async () => {
    const full = fakeClient({ row: { value_json: { day: today, reads: 60, month: "2026-12", tokens: 0 }, updated_at: "t0" } });
    assert.equal(await reserveDescribeRead(full.client, today), "limit");
    assert.equal(full.state.updates, 0);

    const spent = fakeClient({ row: { value_json: { day: today, reads: 0, month: "2026-12", tokens: 2_000_000 }, updated_at: "t0" } });
    assert.equal(await reserveDescribeRead(spent.client, today), "limit");

    const tomorrow = fakeClient({ row: { value_json: { day: "2026-12-18", reads: 60, month: "2026-12", tokens: 10 }, updated_at: "t0" } });
    assert.equal(await reserveDescribeRead(tomorrow.client, today), "ok");
  });

  it("retries when another read changed the row first, so neither count is lost", async () => {
    let raced = false;
    const { client, state } = fakeClient({
      row: { value_json: { day: today, reads: 5, month: "2026-12", tokens: 0 }, updated_at: "t0" },
      beforeUpdate: (row) => {
        if (raced) return;
        raced = true;
        row.value_json = { day: today, reads: 6, month: "2026-12", tokens: 0 };
        row.updated_at = "t-other";
      },
    });
    assert.equal(await reserveDescribeRead(client, today), "ok");
    assert.deepEqual(state.row?.value_json, { day: today, reads: 7, month: "2026-12", tokens: 0 });
  });

  it("reports an error, never ok, when the row can't be read or written", async () => {
    assert.equal(await reserveDescribeRead(fakeClient({ failRead: true }).client, today), "error");
    assert.equal(await reserveDescribeRead(fakeClient({ failWrite: true }).client, today), "error");
    const stored = { value_json: { day: today, reads: 1, month: "2026-12", tokens: 0 }, updated_at: "t0" };
    assert.equal(await reserveDescribeRead(fakeClient({ row: stored, failWrite: true }).client, today), "error");
  });
});
