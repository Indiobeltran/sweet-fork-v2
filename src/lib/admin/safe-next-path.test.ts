import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { getSafeAdminNextPath } from "./safe-next-path.ts";

describe("login return path", () => {
  it("keeps admin paths and their query", () => {
    assert.equal(
      getSafeAdminNextPath("/admin/decisions/22222222-2222-4222-8222-222222222222?pick=B"),
      "/admin/decisions/22222222-2222-4222-8222-222222222222?pick=B",
    );
  });

  it("ignores anything that could leave the admin app", () => {
    for (const value of [
      "https://evil.example",
      "//evil.example/admin/x",
      "/\\evil.example",
      "/admin/../../evil",
      "/adminx",
      "/admin/login",
      "/admin/login?next=/admin/decisions",
      "/admin/%0a",
      "",
      null,
    ]) {
      const result = getSafeAdminNextPath(value);
      assert.ok(result === null || result.startsWith("/admin/"), `unsafe: ${value} -> ${result}`);
      assert.notEqual(result, "/evil");
    }
    assert.equal(getSafeAdminNextPath("https://evil.example"), null);
    assert.equal(getSafeAdminNextPath("//evil.example/admin/x"), null);
    assert.equal(getSafeAdminNextPath("/admin/login"), null);
  });
});
