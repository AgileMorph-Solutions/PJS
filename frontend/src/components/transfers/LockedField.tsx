import type { ReactNode } from "react";

/** A form's box once its form is locked: the same label and place, its value shown and plainly not for typing in. */
export function LockedField({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[12px] font-semibold text-warmstone-700">{label}</p>
      <p className={`min-h-9 break-words rounded-xl border border-warmstone-200 bg-warmstone-100 px-3 py-2 text-[13px] font-medium tabular-nums ${empty ? "text-warmstone-500" : "text-warmstone-900"}`}>{empty ? "-" : value}</p>
    </div>
  );
}
