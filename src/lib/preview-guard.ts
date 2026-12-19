// Deploy previews share the production database (DECISIONS.md, Dec 3).
// Any of these three signals means "preview": writes must dry-run.

function isPreviewDeployContext(value: string | undefined): boolean {
  return value === "deploy-preview" || value === "branch-deploy";
}

export function normalizeHostname(rawHost: string | null | undefined): string | null {
  if (!rawHost) {
    return null;
  }

  const firstEntry = rawHost.split(",")[0]?.trim().toLowerCase();

  if (!firstEntry) {
    return null;
  }

  if (firstEntry.startsWith("[")) {
    const closingBracketIndex = firstEntry.indexOf("]");
    return closingBracketIndex > 0 ? firstEntry.slice(1, closingBracketIndex) : null;
  }

  const colonIndex = firstEntry.indexOf(":");
  const hostname = colonIndex >= 0 ? firstEntry.slice(0, colonIndex) : firstEntry;

  return hostname.length > 0 ? hostname : null;
}

/** True when the deploy context or any of the given hosts marks a Netlify preview. */
export function isPreviewDeployment(hosts: Array<string | null | undefined>): boolean {
  return (
    isPreviewDeployContext(process.env.CONTEXT) ||
    isPreviewDeployContext(process.env.NEXT_PUBLIC_DEPLOY_CONTEXT) ||
    hosts.some((host) => Boolean(normalizeHostname(host)?.endsWith(".netlify.app")))
  );
}

export const PREVIEW_DRY_RUN_MESSAGE = "Preview test only. Your site was not changed.";
