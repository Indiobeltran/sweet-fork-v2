/**
 * Photo updates from "Change my site": where a photo may go, and the checks on
 * Claude's choice. Pure (no I/O) so it is unit-tested.
 */

export type PhotoTarget = {
  action: "add" | "replace";
  key: string;
  label: string;
  pageKey: string;
  sectionKey: string;
  slotKey: string;
};

export type PlacementLike = { key: string; label: string; pageKey: string; sectionKey: string; slotKey: string };
export type GalleryCategory = { id: string; name: string; slug: string };

// Single-photo spots she can replace, and multi-photo spots she can add to.
const isReplaceTarget = (key: string) =>
  key === "home.hero" || key === "about.founder.photo" || key.startsWith("home.offering.") || key.startsWith("product.hero.");
const isAddTarget = (key: string) => key === "gallery.grid" || key.startsWith("product.gallery.");

export function buildPhotoTargets(placements: PlacementLike[]): PhotoTarget[] {
  return placements.flatMap((placement): PhotoTarget[] => {
    if (isReplaceTarget(placement.key)) return [{ ...placement, action: "replace" }];
    if (isAddTarget(placement.key)) return [{ ...placement, action: "add" }];
    return [];
  });
}

export const PHOTO_ASSISTANT_SYSTEM_PROMPT = `You help Melissa, who runs The Sweet Fork, a custom home bakery in Centerville, Utah, put one photo on her website.

You see her photo and a short note. Pick where it goes from the lists given, then write:
- "caption": a warm, short caption in Melissa's voice (under 120 characters, no hashtags, no emoji, no prices).
- "alt_text": a plain description of what is in the photo for screen readers (under 160 characters, do not start with "Image of").

Rules:
- "action" is "add" (add to a gallery) or "replace" (swap the photo in a single spot), and "target" must be a key from the matching list.
- When adding to a gallery, pick the best "category" slug from the list. When replacing, use a category only if it clearly fits, else "".
- If her note is unclear, the photo does not look like bakery work, or no spot fits, use action "question", leave the rest empty, and ask one short question in "reply".
- "summary" is one short plain sentence, e.g. "Add this wedding cake to the gallery under Wedding Cakes."`;

export const PHOTO_ASSISTANT_REPLY_SCHEMA = {
  additionalProperties: false,
  properties: {
    action: { enum: ["add", "replace", "question"], type: "string" },
    alt_text: { type: "string" },
    caption: { type: "string" },
    category: { type: "string" },
    reply: { type: "string" },
    summary: { type: "string" },
    target: { type: "string" },
  },
  required: ["action", "target", "category", "caption", "alt_text", "summary", "reply"],
  type: "object",
} as const;

export function buildPhotoAssistantUserMessage(input: {
  categories: GalleryCategory[];
  note: string;
  targets: PhotoTarget[];
}) {
  const list = (action: PhotoTarget["action"]) =>
    input.targets.filter((target) => target.action === action).map(({ key, label }) => ({ key, label }));

  return `Spots you can replace (action "replace"):
${JSON.stringify(list("replace"), null, 2)}

Galleries you can add to (action "add"):
${JSON.stringify(list("add"), null, 2)}

Gallery categories:
${JSON.stringify(input.categories.map(({ name, slug }) => ({ name, slug })), null, 2)}

<note>
${input.note}
</note>`;
}

export type PhotoPlan = {
  action: "add" | "replace";
  altText: string;
  caption: string;
  categoryId: string | null;
  categoryName: string | null;
  targetKey: string;
  targetLabel: string;
};

export type PhotoProposal =
  | { kind: "question"; reply: string; summary: string }
  | { kind: "photo"; plan: PhotoPlan; reply: string; summary: string };

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const cleanLine = (value: unknown, max: number) =>
  typeof value === "string" && value.trim().length <= max && !CONTROL_CHARS.test(value) ? value.trim() : null;

/** Rejects anything outside the given spots and categories (null = not safe to show). */
export function validatePhotoProposal(
  raw: unknown,
  targets: PhotoTarget[],
  categories: GalleryCategory[],
): PhotoProposal | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const summary = cleanLine(value.summary, 300);
  const reply = cleanLine(value.reply, 500);
  if (summary === null || reply === null) return null;

  if (value.action === "question") return { kind: "question", reply, summary };
  if (value.action !== "add" && value.action !== "replace") return null;

  const target = targets.find((entry) => entry.key === value.target && entry.action === value.action);
  const caption = cleanLine(value.caption, 160);
  const altText = cleanLine(value.alt_text, 200);
  if (!target || caption === null || !altText) return null;

  const slug = typeof value.category === "string" ? value.category.trim() : null;
  if (slug === null) return null;
  const category = slug ? categories.find((entry) => entry.slug === slug) : undefined;
  if (slug && !category) return null;
  if (target.action === "add" && !category) return null;

  return {
    kind: "photo",
    plan: {
      action: target.action,
      altText,
      caption,
      categoryId: category?.id ?? null,
      categoryName: category?.name ?? null,
      targetKey: target.key,
      targetLabel: target.label,
    },
    reply,
    summary,
  };
}

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";
// Phones shrink photos before sending (see photo-flow), so real uploads are far below this.
export const MAX_ASSISTANT_PHOTO_BYTES = 4 * 1024 * 1024;
export const PHOTO_UPLOADS_PER_HOUR = 10;

/** Type from the file's first bytes, never from its name or the browser's claim. */
export function sniffImageType(bytes: Uint8Array): PhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)
  ) {
    return "image/png";
  }
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export const PHOTO_EXTENSIONS: Record<PhotoMime, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

/** What a stored log row's attachment must look like before Approve/Undo trust it. */
export type PhotoAttachment = {
  applied?: {
    addedAssignmentIds: string[];
    assetId: string;
    removedAssignments: Array<Record<string, unknown>>;
    storagePath: string;
  };
  beforeAssetIds: string[];
  bytes: number;
  kind: "photo";
  mime: PhotoMime;
  plan: PhotoPlan;
  sha256: string;
};

export function parsePhotoAttachment(value: unknown): PhotoAttachment | null {
  const first = Array.isArray(value) ? value[0] : null;
  if (!first || typeof first !== "object") return null;
  const entry = first as PhotoAttachment;
  return entry.kind === "photo" &&
    typeof entry.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(entry.sha256) &&
    entry.mime in PHOTO_EXTENSIONS &&
    Array.isArray(entry.beforeAssetIds) &&
    Boolean(entry.plan) &&
    typeof entry.plan.targetKey === "string"
    ? entry
    : null;
}
