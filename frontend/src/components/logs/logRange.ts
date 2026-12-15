import type { DateRange } from "../ui/DateRangeInputs";

/** The last 30 days, so a Logs page opens on recent work instead of the whole campaign. */
export function lastThirtyDays(): DateRange {
  const to = new Date();
  const from = new Date(to.getTime() - 29 * 86400000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(from), to: iso(to) };
}
