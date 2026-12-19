import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPhotoTargets,
  parsePhotoAttachment,
  sniffImageType,
  validatePhotoProposal,
  // @ts-expect-error Node's strip-types runner needs explicit TypeScript extensions.
} from "./core.ts";

const placement = (key: string, label: string) => ({ key, label, pageKey: "p", sectionKey: "s", slotKey: key });
const targets = buildPhotoTargets([
  placement("home.hero", "Homepage Hero"),
  placement("home.gallery", "Homepage Gallery Teaser"),
  placement("product.hero.cupcakes", "Cupcakes hero"),
  placement("gallery.grid", "Gallery page grid"),
  placement("product.gallery.cupcakes", "Cupcakes gallery"),
  placement("about.founder.photo", "About founder photo"),
]);
const categories = [{ id: "c1", name: "Wedding Cakes", slug: "wedding-cakes" }];
const reply = (fields: Record<string, string>) => ({
  action: "add",
  alt_text: "Three-tier white wedding cake with fresh roses",
  caption: "Soft florals for a June wedding.",
  category: "wedding-cakes",
  reply: "",
  summary: "Add to the gallery.",
  target: "gallery.grid",
  ...fields,
});

test("only single spots can be replaced and only galleries added to", () => {
  assert.deepEqual(
    targets.map((target: { action: string; key: string }) => `${target.action}:${target.key}`),
    ["replace:home.hero", "replace:product.hero.cupcakes", "add:gallery.grid", "add:product.gallery.cupcakes", "replace:about.founder.photo"],
  );
});

test("a valid gallery add and a valid replace", () => {
  const add = validatePhotoProposal(reply({}), targets, categories);
  assert.ok(add?.kind === "photo");
  assert.equal(add.plan.categoryId, "c1");
  const swap = validatePhotoProposal(reply({ action: "replace", category: "", target: "product.hero.cupcakes" }), targets, categories);
  assert.ok(swap?.kind === "photo");
  assert.deepEqual([swap.plan.action, swap.plan.categoryId], ["replace", null]);
});

test("anything outside the lists is rejected", () => {
  const bad: Array<Record<string, string>> = [
    { target: "home.gallery" },
    { target: "home.hero" },
    { action: "replace", target: "gallery.grid" },
    { category: "" },
    { category: "secret" },
    { alt_text: "" },
    { caption: "x".repeat(161) },
    { caption: "line\u0000break" },
    { action: "delete" },
  ];
  for (const fields of bad) {
    assert.equal(validatePhotoProposal(reply(fields), targets, categories), null, JSON.stringify(fields));
  }
  assert.equal(validatePhotoProposal(reply({ action: "question", reply: "Which cake?" }), targets, categories)?.kind, "question");
});

test("file type comes from the bytes", () => {
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(sniffImageType(new TextEncoder().encode("RIFF1234WEBPVP8 ")), "image/webp");
  assert.equal(sniffImageType(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assert.equal(sniffImageType(new Uint8Array([])), null);
});

test("stored attachments are checked before Approve/Undo trust them", () => {
  const good = {
    beforeAssetIds: [],
    bytes: 10,
    kind: "photo",
    mime: "image/jpeg",
    plan: { targetKey: "gallery.grid" },
    sha256: "a".repeat(64),
  };
  assert.ok(parsePhotoAttachment([good]));
  assert.equal(parsePhotoAttachment([{ ...good, mime: "image/svg+xml" }]), null);
  assert.equal(parsePhotoAttachment([{ ...good, sha256: "nope" }]), null);
  assert.equal(parsePhotoAttachment([]), null);
});
