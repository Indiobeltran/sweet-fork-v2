// Login return path. Dependency-free so middleware, pages, and node tests can all use it.

// Only same-site admin paths. Rejects protocol-relative, backslash, and encoded tricks.
export function getSafeAdminNextPath(raw: string | null | undefined) {
  if (!raw || raw.length > 500 || !raw.startsWith("/admin/")) {
    return null;
  }

  if (raw.startsWith("//") || raw.includes("\\") || /[\u0000-\u001f]/.test(raw)) {
    return null;
  }

  try {
    const base = "https://studio.invalid";
    const url = new URL(raw, base);

    if (url.origin !== base || !url.pathname.startsWith("/admin/") || url.pathname.startsWith("/admin/login")) {
      return null;
    }

    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}
