/**
 * Small read-only tiles for figures the app works out from what was typed (KOR, SHOT, yields…): a label and its value, "-"
 * until the value can be worked out. Never an input, so nobody mistakes a worked-out figure for one to type.
 */
export function FigureTiles({ items }: { items: [label: string, value: string][] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-xl bg-warmstone-50 border border-warmstone-200 px-3 py-2">
          <span className="block text-[11px] font-semibold text-warmstone-500">{label}</span>
          <span className="block text-[13px] font-bold text-warmstone-900 tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  );
}
