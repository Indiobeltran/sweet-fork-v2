import "server-only";

export type WebPhoto = { bytes: Buffer; extension: string; mime: string };

const MAX_WIDTH = 1600;
const QUALITY = 82;

const EXTENSIONS: Record<string, string> = {
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

/**
 * Resizes to at most 1600px wide and re-encodes as WebP (quality 82). sharp drops EXIF/GPS
 * metadata unless asked to keep it, and .rotate() applies the phone's orientation first.
 * GIFs are kept as-is (may be animated). If sharp can't load or the image can't be read,
 * the original bytes are used so the upload still works.
 */
export async function toWebPhoto(input: Uint8Array | Buffer, mime: string): Promise<WebPhoto> {
  const original: WebPhoto = { bytes: Buffer.from(input), extension: EXTENSIONS[mime] ?? "", mime };
  if (mime === "image/gif") return original;

  try {
    const { default: sharp } = await import("sharp");
    const bytes = await sharp(original.bytes, { failOn: "error" })
      .rotate()
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toBuffer();
    return { bytes, extension: ".webp", mime: "image/webp" };
  } catch (error) {
    console.error("[web-photo] WebP conversion skipped", error instanceof Error ? error.message : "unknown error");
    return original;
  }
}
