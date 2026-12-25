import type { ReactNode } from "react";

/**
 * Many short facts about one thing, each value right under its label, as many to a row as fit. For a wide card, where a label at
 * one edge and its value at the other (InfoRow) are hard to read together. An empty value stays as a quiet dash.
 */
export function FactGrid({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-5 gap-y-4">
      {items.map(([label, value]) => {
        const empty = value === undefined || value === null || value === "";
        return (
          <div key={label} className="min-w-0">
            <dt className="text-[12px] text-warmstone-500">{label}</dt>
            <dd className={`mt-0.5 break-words text-[13px] font-semibold tabular-nums ${empty ? "text-warmstone-400" : "text-warmstone-900"}`}>{empty ? "-" : value}</dd>
          </div>
        );
      })}
    </dl>
  );
}
