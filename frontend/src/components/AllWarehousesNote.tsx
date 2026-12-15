import { Button } from "./ui/Button";
import { useSites, useSwitchSite } from "../state/SiteContext";

/**
 * Stands where a form or an "add" button would be, in the All warehouses view. Every plan, truck, lot and BKT belongs
 * to one warehouse, so nothing is added there (user, 14 Dec 2026: read only). The form isn't just gone without a word:
 * this says why, and opens the same page at one warehouse in a click.
 */
export function AllWarehousesNote({ toAdd, title = "Viewing all warehouses: nothing can be added here" }: {
  /** What the hidden form does, after "To": "add a delivery plan". */
  toAdd: string;
  title?: string;
}) {
  const sites = useSites();
  const switchSite = useSwitchSite();
  return (
    <div role="note" className="flex items-start gap-3 rounded-2xl border border-dashed border-warmstone-300 bg-warmstone-50/60 px-5 py-4">
      <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-warmstone-500">info</span>
      <div className="flex-1 space-y-1">
        <p className="text-[13px] font-bold text-warmstone-900">{title}</p>
        <p className="text-[12px] text-warmstone-500">To {toAdd}, pick one warehouse in the box at the top right, or open it here:</p>
        <div className="flex flex-wrap gap-2 pt-2">
          {sites.map((s) => (
            <Button key={s.slug} variant="secondary" icon="warehouse" onClick={() => switchSite(s.slug)}>{s.sublabel}</Button>
          ))}
        </div>
      </div>
    </div>
  );
}
