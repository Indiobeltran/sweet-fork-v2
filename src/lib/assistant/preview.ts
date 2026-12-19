import "server-only";

import { headers } from "next/headers";

import { isPreviewDeployment } from "@/lib/preview-guard";

/** For server actions: true on a Netlify deploy preview, where writes must dry-run. */
export async function isPreviewServerAction() {
  const list = await headers();
  return isPreviewDeployment([list.get("x-forwarded-host"), list.get("host")]);
}
