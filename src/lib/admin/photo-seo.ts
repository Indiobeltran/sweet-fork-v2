// Pure helpers for descriptive photo filenames and fallback alt text. No server
// imports, so the node test runner can load this file directly.

const MAX_SLUG = 50;

/** "Three-tier lemon cake with fresh berries!" → "three-tier-lemon-cake-with-fresh-berries" (≤50 chars, cut on a word). */
export function buildSeoPhotoSlug(text: string | null | undefined, fallback = "sweet-fork-photo") {
  const words = (text ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > MAX_SLUG) break;
    slug = next;
  }
  return slug || (words[0]?.slice(0, MAX_SLUG) ?? "") || fallback;
}

/** marketing/2026-12-19/three-tier-lemon-cake-1a2b3c4d.webp */
export function buildSeoStoragePath(input: { dateKey: string; extension: string; id: string; text?: string | null }) {
  const shortId = input.id.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase();
  return `marketing/${input.dateKey}/${buildSeoPhotoSlug(input.text)}-${shortId}${input.extension}`;
}

/**
 * Alt text when Melissa leaves it blank: the caption if there is one, otherwise the spot's
 * subject ("Signature Offering - Custom Cakes" → "Custom Cakes from The Sweet Fork in Centerville, Utah").
 */
export function buildFallbackAltText(input: { caption?: string | null; placementLabel?: string | null }) {
  const caption = input.caption?.trim();
  if (caption) return caption;
  const label = input.placementLabel?.trim() ?? "";
  const subject = label.includes(" - ") ? label.slice(label.lastIndexOf(" - ") + 3).trim() : "";
  return `${subject || "Custom bakes"} from The Sweet Fork in Centerville, Utah`;
}
