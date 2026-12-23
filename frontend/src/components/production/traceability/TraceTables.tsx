import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, numCol, pctCol, statusCol, textCol } from "../columns";
import { LotStatusPill } from "../CookingSection";
import { DataTable, type Column } from "../../ui/DataTable";
import { LOT_STATUS_LABELS } from "@anagroci/contract/domain/cooking";
import { traceRates, type TraceBinRow, type TraceLot, type TraceRaw } from "@anagroci/contract/domain/traceability";

export const tracePath = (lotCode: string) => `/production/traceability/${encodeURIComponent(lotCode)}`;
const NO_BIN = "No bin given";

const BIN_COLUMNS: Column<TraceBinRow>[] = [
  grouped(textCol("Bin", (r) => r.factoryBin ?? NO_BIN, { strong: true }), "Bin"),
  inDetails(numCol("Lots", (r) => r.lots.length), "Bin"),
  grouped(kgCol("Raw in", (r) => r.rawKg, { zeroAsDash: true }), "Kg"),
  inDetails(kgCol("Dust and voids", (r) => r.dustVoidsKg, { zeroAsDash: true }), "Kg"),
  grouped(kgCol("Cooked", (r) => r.cookedKg, { zeroAsDash: true }), "Kg"),
  grouped(kgCol("Shelled", (r) => r.shelledKg, { zeroAsDash: true }), "Kg"),
  inDetails(kgCol("Kernels out of Shelling", (r) => r.kernelsKg, { zeroAsDash: true }), "Kg"),
  inDetails(kgCol("Into the Borma", (r) => r.intoBormaKg, { zeroAsDash: true }), "Kg"),
  grouped(kgCol("After Borma", (r) => r.driedKg, { strong: true, zeroAsDash: true }), "Kg"),
  inDetails(kgCol("Packed", (r) => r.packedKg, { zeroAsDash: true }), "Kg"),
  inDetails(kgCol("Dispatched", (r) => r.dispatchedKg, { zeroAsDash: true }), "Kg"),
  grouped(pctCol("Yield %", (r) => r.rates.kernelYieldPct), "Rates"),
  inDetails(pctCol("Wholes %", (r) => r.rates.wholesPct), "Rates"),
  inDetails(pctCol("Dry loss %", (r) => r.rates.dryLossPct), "Rates"),
];

/** The client's "Grading Output" sheet, a line per production bin, newest first. */
export const TraceBinsTable = ({ rows }: { rows: TraceBinRow[] }) => (
  <DataTable
    pageSize={PRODUCTION_PAGE_SIZE} columns={BIN_COLUMNS} rows={[...rows].reverse()} keyFn={(r) => r.factoryBin ?? NO_BIN}
    details={{ title: (r) => (r.factoryBin ? `Production bin ${r.factoryBin}` : NO_BIN) }} emptyTitle="No production bin used yet"
  />
);

const LOT_COLUMNS: Column<TraceLot>[] = [
  textCol("Lot", (l) => l.code, { strong: true }),
  statusCol("Where it is", (l) => LOT_STATUS_LABELS[l.status], (l) => <LotStatusPill status={l.status} />),
  textCol("Bin", (l) => l.factoryBin),
  dateCol("Cooked on", (l) => l.date),
  kgCol("Cooked", (l) => l.cookedKg, { zeroAsDash: true }),
  kgCol("Shelled", (l) => l.shelledKg, { zeroAsDash: true }),
  kgCol("After Borma", (l) => l.borma.afterKg, { strong: true, zeroAsDash: true }),
  pctCol("Yield %", (l) => traceRates([l]).kernelYieldPct),
];

/** The client's "Cooking - Borma" sheet, a line per Lot, newest first; each opens its own story. */
export const TraceLotsTable = ({ lots }: { lots: TraceLot[] }) => (
  <DataTable
    pageSize={PRODUCTION_PAGE_SIZE} columns={LOT_COLUMNS} rows={[...lots].reverse()} keyFn={(l) => l.code} rowHref={(l) => tracePath(l.code)}
    emptyTitle="No Lot yet" emptyHint="A Lot is listed once it is started in Cooking."
  />
);

const RAW_COLUMNS: Column<TraceRaw>[] = [
  dateCol("Date", (r) => r.date),
  textCol("BTM no", (r) => r.btmNo, { strong: true }),
  textCol("Warehouse bin", (r) => r.warehouseBin, { mono: true }),
  textCol("Load", (r) => r.loadId, { mono: true }),
  kgCol("Raw cashew", (r) => r.netKg, { strong: true }),
];

/** The loads weighed into a production bin, newest first; each opens its own page. */
export const RawLoadsTable = ({ rows }: { rows: TraceRaw[] }) => (
  <DataTable
    pageSize={PRODUCTION_PAGE_SIZE} columns={RAW_COLUMNS} rows={[...rows].sort((a, b) => b.date.localeCompare(a.date))} keyFn={(r) => r.loadId}
    rowHref={(r) => `/production/runs/${encodeURIComponent(r.runCode)}/loads/${encodeURIComponent(r.loadId)}`}
    emptyTitle="No load recorded for this production bin"
  />
);
