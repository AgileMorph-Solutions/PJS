import { useState } from "react";
import { formatKg } from "./batchUi";
import { LotStatusPill } from "./CookingSection";
import { EntryList, type LotPermissions } from "./LotEntries";
import { LotPicker } from "./LotPicker";
import { NextStep } from "./NextStep";
import { StepCard } from "./StepCard";
import { openEntries } from "./OpenEntries";
import { PRODUCTION_PAGE_SIZE, grouped, inDetails, kgCol, numCol, pctCol, textCol } from "./columns";
import { LotTallyCard, LotsTallyTable, lotTally } from "./BormaTally";
import { DataTable, type Column } from "../ui/DataTable";
import { Pill } from "../ui/Pill";
import { BORMA_MATERIALS, BORMA_OVENS, bormaBlocks, bormaOvens, bormaRejectionKg, qc8Averages, type BormaBlock, type BormaOvenRow, type MaterialKg } from "@anagroci/contract/domain/borma";
import { canColourSort, type CoolingCheckState } from "@anagroci/contract/domain/cooking";
import type { BatchLots, LotView } from "@anagroci/contract/types/lots";

/** QC-8's state, in its own words: the chart's "No" sends the trolleys back into the Borma. */
const CHECK_LABEL: Record<CoolingCheckState, string> = { not_checked: "Not checked yet", waiting: "Waiting for approval", ok: "OK", wait: "Back to Borma" };
const CHECK_TONE: Record<CoolingCheckState, string> = { not_checked: "system", waiting: "decision", ok: "entry", wait: "gap" };

/**
 * Phase 6, the Borma ovens, as the client's files record it: each trolley weighed before and after (18. Borma Loss Tally
 * Sheet), each oven run (20. Borma Machine Monitoring), QC-8 after it (14. Final Borma Output Analysis), and the reports
 * worked out from them: 18's Packing, Peeling and Final report, 18 and 20's summary per Borma, 14's averages per Lot, and
 * 8. Borma Process Report. Above them, the Lot's trolleys are tallied with what Shelling recorded (BormaTally).
 */
export function BormaSection({ data, can, onChanged }: { data: BatchLots; can: LotPermissions; onChanged: () => void }) {
  const [pickedCode, setPickedCode] = useState<string | null>(null);
  const lots = data.lots.filter((l) => canColourSort(l.status));
  // The oldest Lot not dried yet, else the newest.
  const lot = lots.find((l) => l.code === pickedCode) ?? lots.find((l) => l.status !== "dried") ?? lots.at(-1) ?? null;
  const of = (kind: string) => lot?.entries.filter((e) => e.kind === kind && e.status !== "rejected") ?? [];
  const waiting = lot?.entries.filter((e) => e.kind === "qc8" && e.status === "submitted") ?? [];
  const inOven = lot ? openEntries(lot, "borma_trolley").length : 0;
  const running = lot ? openEntries(lot, "borma_run").length : 0;
  const done = lot?.status === "dried" && waiting.length === 0;

  // Kernels out of Shelling that no trolley has taken in yet.
  const tally = lot ? lotTally(lot) : null;
  const toGoIn = tally?.state === "left" ? -tally.total.differenceKg : 0;

  const nextText = !lot ? "Nothing to dry yet. A Lot arrives here once its day record is entered in Shelling."
    : can.canReview && waiting.length > 0 ? `Next: approve or reject the QC-8 sample${waiting.length === 1 ? "" : "s"} waiting for you on Lot ${lot.code}.`
    : lot.borma.trolleys === 0 ? `Next: in step 1, record each trolley of Lot ${lot.code} as it goes into the Borma: empty, then with its kernels.`
    : inOven > 0 ? `${inOven} trolley${inOven === 1 ? " is" : "s are"} in the Borma. Next: weigh ${inOven === 1 ? "it" : "each"} when ${inOven === 1 ? "it comes" : "they come"} out, in step 1.`
    : lot.bormaCheck === "wait" ? `QC-8 sent Lot ${lot.code} back to the Borma. Next: run it again, then the QFS Officer takes a new sample in step 3.`
    : lot.bormaCheck === "not_checked" && toGoIn > 0 ? `${formatKg(toGoIn)} of Lot ${lot.code} is still to go into the Borma. Next: record its trolleys in step 1. If they are all in, the QFS Officer takes a sample in step 3 (QC-8).`
    : lot.bormaCheck === "not_checked" ? `Next: in step 3, the QFS Officer takes a sample of Lot ${lot.code} after the Borma (QC-8).`
    : done ? `Lot ${lot.code} is dried. ${formatKg(lot.borma.toPacking)} went to packing and ${formatKg(lot.borma.toPeeling)} to peeling.`
    : `Nothing for you to do on Lot ${lot.code} right now.`;

  // Every Lot's lines: a Borma, or a trolley, may be busy with another Lot.
  const runLines = lots.flatMap((l) => l.entries);

  return (
    <div className="space-y-4">
      <NextStep done={Boolean(done)}>{nextText}</NextStep>
      {lot && (
        <>
          <LotPicker lots={lots} value={lot.code} onChange={setPickedCode} kg={(l) => `${formatKg(l.shelledKg)} shelled`} />
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-warmstone-900">Lot {lot.code}{lot.factoryBin && ` · Bin ${lot.factoryBin}`} · {formatKg(lot.borma.beforeKg)} into the Borma <LotStatusPill status={lot.status} /></h3>
          <LotTallyCard lot={lot} />
          <StepCard n={1} title="Trolleys, before and after the Borma" status={`${lot.borma.trolleys} trolley${lot.borma.trolleys === 1 ? "" : "s"}${inOven ? ` · ${inOven} in the Borma` : ""}`} active={lot.borma.trolleys === 0 || inOven > 0} done={lot.borma.trolleys > 0 && inOven === 0}>
            <EntryList kind="borma_trolley" lot={lot} runLoads={runLines} can={can} onChanged={onChanged} />
          </StepCard>
          <StepCard n={2} title="Borma oven runs" status={`${of("borma_run").length} run${of("borma_run").length === 1 ? "" : "s"}${running ? ` · ${running} running` : ""}`} active={false} done={of("borma_run").length > 0 && running === 0}>
            <EntryList kind="borma_run" lot={lot} runLoads={runLines} can={can} onChanged={onChanged} />
            <OvenReport lot={lot} />
          </StepCard>
          <StepCard n={3} title="Quality after Borma (QC-8)" status={CHECK_LABEL[lot.bormaCheck]} active={lot.borma.trolleys > 0 && inOven === 0 && lot.bormaCheck !== "ok"} done={lot.bormaCheck === "ok"}>
            <div className="mb-3"><Pill tone={CHECK_TONE[lot.bormaCheck]} label={CHECK_LABEL[lot.bormaCheck]} /></div>
            <EntryList kind="qc8" lot={lot} can={can} onChanged={onChanged} />
            <Qc8Averages lot={lot} />
          </StepCard>
          <StepCard n={4} title="Borma loss report" status="Worked out by the app from the trolleys" active={false} done={false}>
            {lot.borma.trolleys > inOven ? <LossReport lot={lot} /> : <p className="text-[13px] text-warmstone-500">It fills in once a trolley of Lot {lot.code} is weighed after the Borma.</p>}
          </StepCard>
        </>
      )}
      <StepCard n={5} title="Borma process report" status="Every Lot, worked out by the app from the trolleys" active={false} done={false}>
        <BormaProcessReport lots={lots.filter((l) => l.borma.trolleys > 0)} />
      </StepCard>
      <StepCard n={6} title="Shelling to Borma, every Lot" status="Worked out by the app from the Shelling day records and the trolleys" active={false} done={false}>
        <LotsTallyTable lots={lots} />
      </StepCard>
    </div>
  );
}

const ofKind = (lot: LotView, kind: string) => lot.entries.filter((e) => e.kind === kind && e.status !== "rejected");

/** File 18's Sheet1 and file 20's summary, side by side: each Borma's trolleys, average loss, running hours and cycles. */
function OvenReport({ lot }: { lot: LotView }) {
  const rows = bormaOvens(ofKind(lot, "borma_trolley"), ofKind(lot, "borma_run"));
  if (rows.length === 0) return null;
  const columns: Column<BormaOvenRow>[] = [
    textCol("Borma no", (r) => r.bormaNo, { strong: true }),
    numCol("Trolleys", (r) => r.trolleys),
    pctCol("Average loss %", (r) => r.avgLossPct),
    numCol("Running hours", (r) => r.hours),
    numCol("Running cycles", (r) => r.runs),
  ];
  return (
    <div className="mt-5">
      <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">Each Borma on Lot {lot.code}</h4>
      <DataTable pageSize={BORMA_OVENS} columns={columns} rows={rows} keyFn={(r) => r.bormaNo} />
    </div>
  );
}

/** File 14's Sheet2: the Lot's samples averaged. */
function Qc8Averages({ lot }: { lot: LotView }) {
  const a = qc8Averages(ofKind(lot, "qc8"));
  if (!a) return null;
  const pct = (n: number) => `${n.toFixed(2)} %`;
  return (
    <p className="mt-4 text-[13px] tabular-nums text-warmstone-800">
      Average of {a.samples} sample{a.samples === 1 ? "" : "s"}: good kernels <b>{pct(a.goodKernelsPct)}</b> · scorched <b>{pct(a.scorchedPct)}</b> · spotted <b>{pct(a.spottedPct)}</b> · shrivelled / blemished <b>{pct(a.shrivelledPct)}</b> · rejection <b>{pct(a.rejectionPct)}</b> · dessert <b>{pct(a.dessertPct)}</b>
    </p>
  );
}

type LossRow = BormaBlock & { name: string };
const LOSS_COLUMNS: Column<LossRow>[] = [
  textCol("Report", (r) => r.name, { strong: true }),
  numCol("Trolleys", (r) => r.trolleys),
  grouped(kgCol("Gross before", (r) => r.grossBeforeKg, { zeroAsDash: true }), "Before Borma"),
  ...BORMA_MATERIALS.map((m) => inDetails(kgCol(`${m} before`, (r: LossRow) => r.before[m], { zeroAsDash: true }), "Before Borma")),
  grouped(kgCol("Net before", (r) => r.netBeforeKg, { zeroAsDash: true }), "Before Borma"),
  grouped(kgCol("Gross after", (r) => r.grossAfterKg, { zeroAsDash: true }), "After Borma"),
  ...BORMA_MATERIALS.map((m) => inDetails(kgCol(`${m} after`, (r: LossRow) => r.after[m], { zeroAsDash: true }), "After Borma")),
  grouped(kgCol("Net after", (r) => r.netAfterKg, { zeroAsDash: true }), "After Borma"),
  grouped(kgCol("Total loss", (r) => r.lossKg, { strong: true, zeroAsDash: true }), "Loss"),
  grouped(pctCol("Loss %", (r) => r.lossPct), "Loss"),
];

/** File 18's "Borma to Packing", "Borma to Peeling" and "Final Report", one under the other. */
function LossReport({ lot }: { lot: LotView }) {
  const b = bormaBlocks(ofKind(lot, "borma_trolley"));
  const rows = [{ name: "Borma to packing", ...b.packing }, { name: "Borma to peeling", ...b.peeling }, { name: "Final report", ...b.final }];
  return (
    <>
      <p className="text-[13px] text-warmstone-800 mb-3">Lot {lot.code}, only the trolleys weighed after. Open a line for each material's kg, before and after the Borma.</p>
      <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={LOSS_COLUMNS} rows={rows} keyFn={(r) => r.name} details={{ title: (r) => `${r.name}, Lot ${lot.code}` }} />
    </>
  );
}

/** File 8's three materials, before and after: its Rejection is file 18's Reject and Oil together. */
const REPORT_KG: { before: string; after: string; kg: (m: MaterialKg) => number }[] = [
  { before: "Wholes", after: "BK_Wholes", kg: (m) => m.Wholes },
  { before: "Pieces", after: "BK_Pieces", kg: (m) => m.Pieces },
  { before: "Rejection", after: "BK_Reject", kg: bormaRejectionKg },
];

/** The client's "8. Borma Process Report": a line per Lot, each material before and after, and the dry loss. */
function BormaProcessReport({ lots }: { lots: LotView[] }) {
  const columns: Column<LotView>[] = [
    grouped(textCol("Lot", (l) => l.code, { strong: true }), "Lot"),
    grouped(textCol("BIN No", (l) => l.factoryBin, { mono: true }), "Lot"),
    ...REPORT_KG.map((r) => grouped(kgCol(r.before, (l: LotView) => r.kg(l.borma.before), { zeroAsDash: true }), "Before Borma")),
    grouped(kgCol("Before Borma", (l) => l.borma.beforeKg, { strong: true }), "Before Borma"),
    ...REPORT_KG.map((r) => grouped(kgCol(r.after, (l: LotView) => r.kg(l.borma.after), { zeroAsDash: true }), "After Borma")),
    grouped(kgCol("After Borma", (l) => l.borma.afterKg, { strong: true }), "After Borma"),
    grouped(kgCol("Loss", (l) => l.borma.lossKg), "Loss"),
    grouped(pctCol("Dry loss %", (l) => l.borma.lossPct), "Loss"),
    grouped(kgCol("To packing", (l) => l.borma.toPacking, { zeroAsDash: true }), "Where it went"),
    grouped(kgCol("To peeling", (l) => l.borma.toPeeling, { zeroAsDash: true }), "Where it went"),
  ];
  return (
    <>
      <p className="text-[13px] text-warmstone-800 mb-3">After Borma counts only the trolleys weighed after; one still in the Borma is left out of the loss until it is weighed. Rejection is the Reject and Oil trolleys together.</p>
      <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={columns} rows={[...lots].reverse()} keyFn={(l) => l.code} emptyTitle="No trolley yet" emptyHint="The report fills in as trolleys are recorded." />
    </>
  );
}
