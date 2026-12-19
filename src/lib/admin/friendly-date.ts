// @ts-expect-error Node's strip-types test runner needs the .ts extension for shared pure helpers.
import { getBusinessDateKey } from "../business-time.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension for shared pure helpers.
import { getOrderRelativeDateLabel } from "./order-list-view.ts";

const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  weekday: "short",
});

/** "2026-12-19" or an ISO timestamp → the business (Mountain) date key. */
function toDateKey(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : getBusinessDateKey(new Date(value));
}

/** "Sat, Dec 19" — weekday + short date, no relative label. */
export function formatWeekdayDate(value: string) {
  const key = toDateKey(value);
  return weekdayFormatter.format(new Date(`${key}T12:00:00Z`));
}

/**
 * "Sat, Dec 19 · Tomorrow" — the one date format for Melissa's screens.
 * Pass an order status so finished orders read "Completed" instead of "47 days overdue".
 */
export function formatFriendlyDate(value: string, today = getBusinessDateKey(), status?: string) {
  const key = toDateKey(value);
  const relative = getOrderRelativeDateLabel(key, today, status);
  return `${formatWeekdayDate(key)} · ${relative.charAt(0).toUpperCase()}${relative.slice(1)}`;
}
