// Daily Netlify Scheduled Function (14:00 UTC = 7:00 AM MST / 8:00 AM MDT)
// Triggers the fail-closed /api/cron/square-sync endpoint with CRON_SECRET.

export const config = {
  schedule: "0 14 * * *",
};

export default async function handler(): Promise<Response> {
  const siteUrl = (process.env.URL || process.env.DEPLOY_PRIME_URL || "").replace(/\/+$/, "");
  const cronSecret = process.env.CRON_SECRET?.trim();

  if (!siteUrl || !cronSecret) {
    console.warn("daily-square-sync skipped: URL or CRON_SECRET is not configured.");
    return new Response("Skipped: missing URL or CRON_SECRET", { status: 200 });
  }

  const res = await fetch(`${siteUrl}/api/cron/square-sync`, {
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });

  const text = await res.text();
  return new Response(text, { status: res.status });
}
