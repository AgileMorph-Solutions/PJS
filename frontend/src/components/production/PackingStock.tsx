import { useState } from "react";
import { PRODUCTION_PAGE_SIZE, grouped, inDetails, kgCol, numCol, textCol } from "./columns";
import { StockScopeSelect, type StockScope } from "./StockScopeSelect";
import { KgBars } from "./traceability/TraceCharts";
import { DataTable, type Column } from "../ui/DataTable";
import { todayIso } from "@anagroci/contract/domain/dateFormat";
import { AGE_BUCKETS, fgStock, packingTotals, type PackedLine, type StockRow } from "@anagroci/contract/domain/packing";

const COLUMNS: Column<StockRow>[] = [
  grouped(textCol("Grade", (r) => r.product.label, { strong: true }), "Product"),
  inDetails(textCol("Material code", (r) => r.product.code), "Product"),
  inDetails(textCol("Category", (r) => r.product.category), "Product"),
  grouped(numCol("Packed", (r) => r.packed), "Pouches"),
  inDetails(numCol("Dispatched", (r) => r.dispatched), "Pouches"),
  inDetails(numCol("Opened again", (r) => r.opened), "Pouches"),
  grouped(numCol("In stock", (r) => r.left), "Pouches"),
  grouped(kgCol("Stock kg", (r) => r.leftKg, { strong: true, zeroAsDash: true }), "Pouches"),
  ...AGE_BUCKETS.map((b) => inDetails(numCol<StockRow>(b.label, (r) => r.ages[b.key]), "Pouches in stock, by age")),
  grouped(numCol("Oldest (days)", (r) => r.oldestDays), "Pouches in stock, by age"),
];

/** The client's FG stock and Aging report, a line a grade. His is the whole factory's; "This production run" is the run's own part. */
export function PackingStock({ runLines, allLines }: { runLines: PackedLine[]; allLines: PackedLine[] }) {
  const [scope, setScope] = useState<StockScope>("run");
  const today = todayIso();
  const lines = scope === "run" ? runLines : allLines;
  const totals = packingTotals(lines, today);
  return (
    <div className="space-y-5">
      <DataTable
        toolbar={<StockScopeSelect id="packing-stock-scope" value={scope} onChange={setScope} />}
        pageSize={PRODUCTION_PAGE_SIZE} columns={COLUMNS} rows={fgStock(lines, today)} keyFn={(r) => r.product.code}
        details={{ title: (r) => r.product.label }} emptyTitle="No pouches yet" emptyHint="Each grade appears here once its first pouches are packed."
      />
      {totals.leftKg > 0 && (
        <div>
          <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">Stock by age, since it was packed</h4>
          <KgBars rows={AGE_BUCKETS.map((b) => ({ label: b.label, kg: Math.max(totals.ageKg[b.key], 0) }))} />
        </div>
      )}
    </div>
  );
}
