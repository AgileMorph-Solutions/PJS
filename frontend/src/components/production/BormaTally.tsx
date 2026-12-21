import { formatKg } from "./batchUi";
import { PRODUCTION_PAGE_SIZE, inDetails, kgCol, pctCol, statusCol, textCol } from "./columns";
import { Card, CardTitle } from "../ui/Card";
import { DataTable, type Column } from "../ui/DataTable";
import { Pill } from "../ui/Pill";
import { TALLY_LABELS, bormaTally, tallyDifference, tallyNote, type BormaTally, type LotTallyState, type TallyLine } from "@anagroci/contract/domain/bormaTally";
import type { LotView } from "@anagroci/contract/types/lots";

const TONE: Record<LotTallyState, string> = { not_started: "system", tallied: "entry", left: "term", short: "decision", over: "decision", material: "decision" };

export const lotTally = (lot: LotView): BormaTally => bormaTally({ shellingDays: lot.shellingDays, before: lot.borma.before, finished: lot.status === "dried" });

export const TallyPill = ({ state }: { state: LotTallyState }) => <Pill tone={TONE[state]} label={TALLY_LABELS[state]} />;

const LINE_COLUMNS: Column<TallyLine>[] = [
  { label: "Kernels", nowrap: true, render: (l) => <span className={l.key === "total" ? "font-semibold" : ""}>{l.label}</span> },
  { label: "Out of Shelling", align: "right", nowrap: true, render: (l) => formatKg(l.shelledKg) },
  { label: "Into the Borma", align: "right", nowrap: true, render: (l) => formatKg(l.intoKg) },
  {
    label: "Difference", align: "right", nowrap: true,
    render: (l) => <span className={l.state === "over" || l.state === "short" ? "font-medium text-ambernut-700" : ""}>{tallyDifference(l)}</span>,
  },
];

/** One Lot: what Shelling's day records say came out, against the trolleys that went into the Borma. */
export function LotTallyCard({ lot }: { lot: LotView }) {
  const t = lotTally(lot);
  const note = tallyNote(t);
  return (
    <Card>
      <div className="px-5 pt-4 pb-3 flex items-center gap-3 border-b border-warmstone-100">
        <div className="min-w-0 flex-1">
          <CardTitle>Shelling to Borma tally</CardTitle>
          <p className="text-[12px] text-warmstone-500 mt-0.5">What came out of Shelling should all go into the Borma. Black rejection doesn't go in, so it is not counted.</p>
        </div>
        <TallyPill state={t.state} />
      </div>
      <div className="px-5 pt-4 pb-5">
        {note && <p className="mb-3 text-[13px] font-medium text-ambernut-700">{note}</p>}
        <DataTable columns={LINE_COLUMNS} rows={[...t.lines, t.total]} keyFn={(l) => l.key} />
      </div>
    </Card>
  );
}

type Row = { lot: LotView; tally: BormaTally };
const lineCols = (key: TallyLine["key"], label: string): Column<Row>[] => {
  const of = (r: Row) => r.tally.lines.find((l) => l.key === key)!;
  return [
    inDetails(kgCol(`${label} out of Shelling`, (r: Row) => of(r).shelledKg), label),
    inDetails(kgCol(`${label} into the Borma`, (r: Row) => of(r).intoKg), label),
    inDetails({ label: `${label} difference`, render: (r: Row) => tallyDifference(of(r)) }, label),
  ];
};

const LOT_COLUMNS: Column<Row>[] = [
  textCol("Lot", (r) => r.lot.code, { strong: true }),
  kgCol("Out of Shelling", (r) => r.tally.total.shelledKg),
  kgCol("Into the Borma", (r) => r.tally.total.intoKg, { zeroAsDash: true }),
  {
    label: "Difference", align: "right", nowrap: true, filter: { value: (r) => r.tally.total.differenceKg, kind: "number" },
    render: (r) => (r.tally.state === "not_started" ? "-" : tallyDifference(r.tally.total)),
  },
  statusCol("Tally", (r) => TALLY_LABELS[r.tally.state], (r) => <TallyPill state={r.tally.state} />),
  kgCol("After Borma", (r) => r.lot.borma.afterKg, { zeroAsDash: true }),
  pctCol("Dry loss %", (r) => r.lot.borma.lossPct),
  ...lineCols("wholes", "Wholes"),
  ...lineCols("pieces", "Pieces"),
  ...lineCols("rejection", "Rejection and oil"),
];

/** Every shelled Lot, newest first; one with no trolley yet is listed too, as its kernels are still waiting. */
export function LotsTallyTable({ lots }: { lots: LotView[] }) {
  const rows = lots.map((lot) => ({ lot, tally: lotTally(lot) })).reverse();
  return (
    <DataTable
      pageSize={PRODUCTION_PAGE_SIZE} columns={LOT_COLUMNS} rows={rows} keyFn={(r) => r.lot.code}
      details={{ title: (r) => `Shelling to Borma, Lot ${r.lot.code}` }}
      emptyTitle="No Lot shelled yet" emptyHint="A Lot is listed once its day record is entered in Shelling."
    />
  );
}
