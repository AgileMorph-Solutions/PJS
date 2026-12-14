import { useState, type FormEvent } from "react";
import { formatKg } from "./batchUi";
import { NextStep } from "./NextStep";
import { StepCard } from "./StepCard";
import { MachinePeeling } from "./MachinePeeling";
import { PRODUCTION_PAGE_SIZE, dateCol, inDetails, kgCol, numCol, statusCol, textCol } from "./columns";
import type { LotPermissions } from "./LotEntries";
import { Notes } from "./LotEntries";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { IconButton } from "../ui/IconButton";
import { Field, Input, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { SearchSelect } from "../ui/SearchSelect";
import { StatBlock } from "../ui/StatBlock";
import { api, ApiError } from "../../repository/api";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import {
  PEELER_BANDS, PEELING_GRADES, PRESENCE_BANDS, peelerSummary, peelingDayFieldNotes, peelingDayNotes, peelingDayProblems, peelingFigures, peelingOverview,
  type PeelerBand, type PeelerSummary, type PeelingMonth, type PeelingDayView, type PeelingGrade, type PeelingWorker,
} from "@anagroci/contract/domain/peeling";
import { sentToManualPeelingKg } from "@anagroci/contract/domain/machinePeeling";
import type { BatchLots } from "@anagroci/contract/types/lots";

const BAND_TONE: Record<PeelerBand, string> = { Good: "entry", Average: "system", "Need improvement": "decision", Poor: "gap", "V. poor": "gap" };

/**
 * Phase 7, peeling and grading, in the factory's order: the peeling machine and the colour sorter (MachinePeeling, the Daily
 * report's High Care Process tab), then manual peeling, the client's "Manual Peeling Individual peformance" workbook: a day's
 * kg per grade (its Online Sheet) and each worker's kg (its Database), the workers' bands (its Summary) and its Overview.
 */
export function PeelingSection({ batchCode, data, can, onChanged }: { batchCode: string; data: BatchLots; can: LotPermissions; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = data.peelingDays;
  const machineDays = data.machinePeelingDays;
  const sentKg = data.lots.reduce((n, l) => n + l.borma.toPeeling, 0);
  const machineKg = machineDays.reduce((n, d) => n + d.figures.inputKg, 0);
  const wipKg = machineDays.at(-1)?.figures.wipKg ?? 0;
  const toManualKg = sentToManualPeelingKg(machineDays, sentKg);
  const peeledKg = days.reduce((n, d) => n + d.figures.totalKg, 0);
  const leftKg = toManualKg - peeledKg;
  const workers = peelerSummary(days);

  const nextText = sentKg === 0 && days.length === 0 && machineDays.length === 0
    ? "Nothing to peel yet. Kernels arrive here when a Borma trolley is weighed after and sent To Peeling."
    : !can.canFloor ? `${formatKg(machineKg)} peeled by machine so far, ${formatKg(peeledKg)} by hand.`
    : machineDays.length === 0 ? `Next: record the day's machine peeling in step 1. The Borma has sent ${formatKg(sentKg)} to peeling.`
    : `Next, each day: the machine's kg in step 1, the kg graded in step 2, and the manual peelers' kg in step 3. ${formatKg(wipKg)} is waiting to be graded.`;

  async function remove(d: PeelingDayView, close: () => void) {
    if (!window.confirm(`Remove the peeling day of ${formatDate(d.date)}?`)) return;
    setError(null);
    try {
      await api.deletePeelingDay(d.id);
      close();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  const columns: Column<PeelingDayView>[] = [
    dateCol("Date", (d) => d.date),
    ...PEELING_GRADES.map((g) => inDetails(kgCol(g, (d: PeelingDayView) => Number(d.grades[g]) || 0, { zeroAsDash: true }), "Kg per grade")),
    kgCol("Total", (d) => d.figures.totalKg, { strong: true }),
    kgCol("Rejection", (d) => d.figures.rejectionKg, { zeroAsDash: true }),
    numCol("Manpower", (d) => d.figures.manpower),
    kgCol("Avg per head", (d) => d.figures.avgPerHead),
    inDetails(textCol("Workers", (d) => d.workers.map((w) => `${w.name} ${w.kg} kg`).join(" · "), { wrap: true })),
    inDetails(textCol("Recorded by", (d) => d.createdBy)),
  ];
  const workerColumns: Column<PeelerSummary>[] = [
    textCol("Worker", (w) => w.name, { strong: true }),
    textCol("FR No", (w) => w.frNo),
    numCol("Days", (w) => w.days),
    kgCol("Kg peeled", (w) => w.kg),
    kgCol("Kg per day", (w) => w.kgPerDay),
    statusCol("Band", (w) => w.band, (w) => <Pill tone={BAND_TONE[w.band]} label={w.band} />),
  ];

  return (
    <div className="space-y-4">
      <NextStep done={false}>{nextText}</NextStep>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock icon="call_received" label="From the Borma" value={formatKg(sentKg)} sub="Trolleys To Peeling, weighed after" />
        <StatBlock icon="settings" label="Peeled by machine" value={formatKg(machineKg)} sub={`${machineDays.length} day${machineDays.length === 1 ? "" : "s"}`} />
        <StatBlock icon="hourglass_top" label="Waiting to be graded" value={formatKg(wipKg)} sub="WIP of the last day recorded" />
        <StatBlock icon="back_hand" label="Left to peel by hand" value={formatKg(leftKg)} sub={leftKg < 0 ? "More peeled than sent: check the days" : `${formatKg(toManualKg)} sent, ${formatKg(peeledKg)} peeled`} />
      </div>
      <MachinePeeling batchCode={batchCode} days={machineDays} can={can} onChanged={onChanged} />
      <StepCard n={3} title="Manual peeling" status={`${days.length} day${days.length === 1 ? "" : "s"}`} active={false} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">One record a day for what grading sent to manual peeling: the kg peeled into each grade, and each worker's kg. Total, manpower and kg per head are worked out.</p>
          {can.canFloor && <Button icon="add" onClick={() => setAdding(true)}>Record a manual peeling day</Button>}
          {days.length > 0 && (
            <DataTable
              pageSize={PRODUCTION_PAGE_SIZE} columns={columns} rows={[...days].reverse()} keyFn={(d) => String(d.id)}
              details={{
                title: (d) => `Manual peeling day · ${formatDate(d.date)}`,
                actions: can.canFloor ? (d, close) => <Button variant="danger" icon="delete" onClick={() => remove(d, close)}>Remove this day</Button> : undefined,
              }}
            />
          )}
          {days.length > 0 && <Notes notes={days.at(-1)!.notes} />}
          {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        </div>
      </StepCard>
      <StepCard n={4} title="Workers' performance" status="Worked out by the app from the days" active={false} done={false}>
        <p className="text-[13px] text-warmstone-800 mb-3">Each worker's kg per day on the days present, in the workbook's bands: Good above 11 kg, Average 9–11, Need improvement 7–9, Poor 5–7, V. poor below 5.</p>
        <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={workerColumns} rows={workers} keyFn={(w) => w.name} emptyTitle="No worker yet" emptyHint="Workers are listed as peeling days are recorded." />
      </StepCard>
      <StepCard n={5} title="Monthly overview" status="Worked out by the app from the manual peeling days" active={false} done={false}>
        <p className="text-[13px] text-warmstone-800 mb-3">Open a month for its workers per band, and by days present.</p>
        <DataTable
          pageSize={PRODUCTION_PAGE_SIZE} columns={MONTH_COLUMNS} rows={peelingOverview(days).reverse()} keyFn={(m) => m.month}
          emptyTitle="No month yet" emptyHint="A month appears with its first manual peeling day." details={{ title: (m) => `Manual peeling · ${monthText(m.month)}` }}
        />
      </StepCard>
      {adding && (
        <Modal wide title="Record a manual peeling day" onClose={() => setAdding(false)}>
          <PeelingDayForm batchCode={batchCode} leftKg={leftKg} recorded={days.map((d) => d.date)} known={workers} onSaved={() => { setAdding(false); onChanged(); }} onClose={() => setAdding(false)} />
        </Modal>
      )}
    </div>
  );
}

const monthText = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;
const share = (r: { workers: number; share: number }) => (r.workers ? `${r.workers} (${(r.share * 100).toFixed(0)} %)` : "-");

/** The workbook's Overview sheet, a line a month: the month's figures, then its workers per band (the Performance Ratio). */
const MONTH_COLUMNS: Column<PeelingMonth>[] = [
  textCol("Month", (m) => monthText(m.month), { strong: true }),
  kgCol("Processed volume", (m) => m.volumeKg, { strong: true }),
  numCol("Working days", (m) => m.workingDays),
  numCol("FTE per day", (m) => m.ftePerDay),
  numCol("FTE in the month", (m) => m.fte),
  kgCol("Avg per worker", (m) => m.kgPerFte),
  numCol("Workers", (m) => m.workers),
  ...PEELER_BANDS.map((b, i) => inDetails(textCol(b.label, (m: PeelingMonth) => share(m.bands[i]!)), "Workers per band (performance ratio)")),
  ...PRESENCE_BANDS.map((b, i) => inDetails(textCol(b.label, (m: PeelingMonth) => share(m.presence[i]!)), "Workers by days present")),
];

const blankWorker = (): PeelingWorker => ({ name: "", frNo: "", kg: "" });

function PeelingDayForm({ batchCode, leftKg, recorded, known, onSaved, onClose }: { batchCode: string; leftKg: number; recorded: string[]; known: PeelerSummary[]; onSaved: () => void; onClose: () => void }) {
  const [date, setDate] = useState(todayIso());
  const [grades, setGrades] = useState<Partial<Record<PeelingGrade, string>>>({});
  const [workers, setWorkers] = useState<PeelingWorker[]>([blankWorker()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const day = { batchCode, date, grades, workers };
  const problems = peelingDayProblems(day, todayIso());
  const unusual = peelingDayFieldNotes(day);
  const figures = peelingFigures(day);
  // The workbook has one row a day, so a second record of the same day is most likely a slip.
  const again = recorded.includes(date) ? [`${formatDate(date)} already has a manual peeling record. Check the date, or remove the other one.`] : [];
  const notes = [...again, ...peelingDayNotes(day, leftKg)];
  const shown = (key: string) => (problems[key] ? { message: problems[key]!, soft: false } : unusual[key] ? { message: unusual[key]!, soft: true } : undefined);
  // Names already on this form, so a worker isn't offered twice.
  const taken = new Set(workers.map((w) => w.name.trim().toUpperCase()));
  const setWorker = (i: number, w: Partial<PeelingWorker>) => setWorkers((p) => p.map((x, j) => (j === i ? { ...x, ...w } : x)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (Object.keys(problems).length) return;
    setSaving(true);
    setError(null);
    try {
      await api.addPeelingDay(day);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="max-w-xs">
        <Field label="Date *" problem={shown("date")}><DateInput value={date} onChange={setDate} className={inputClass} /></Field>
      </div>
      <div>
        <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">Kg per grade</h4>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {PEELING_GRADES.map((g) => (
            <Field key={g} label={g} problem={shown(g)}>
              <Input numeric value={grades[g] ?? ""} onChange={(e) => setGrades((p) => ({ ...p, [g]: e.target.value }))} />
            </Field>
          ))}
        </div>
        {problems.grades && Object.values(grades).some((v) => (v ?? "").trim()) && <p role="alert" className="text-[12px] text-danger-700 mt-1">{problems.grades}</p>}
      </div>
      <div>
        <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">Workers</h4>
        <ul className="space-y-2">
          {workers.map((w, i) => (
            <li key={i} className="grid grid-cols-[1fr_6rem_7rem_auto] gap-2 items-start">
              <Field label={i === 0 ? "Name" : ""} problem={shown(`worker:${i}`)}>
                <SearchSelect
                  id={`peeler-${i}`} value={w.name} options={known.map((k) => k.name).filter((n) => n === w.name || !taken.has(n.toUpperCase()))} clearable={false}
                  placeholder="Choose a worker…" aria-label={`Worker ${i + 1}`} onChange={(name) => setWorker(i, { name, frNo: known.find((k) => k.name === name)?.frNo ?? "" })}
                  onCreate={(typed) => setWorker(i, { name: typed.trim().toUpperCase() })} createLabel="Add a new worker"
                />
              </Field>
              <Field label={i === 0 ? "FR No" : ""}>
                <Input value={w.frNo ?? ""} onChange={(e) => setWorker(i, { frNo: e.target.value })} aria-label={`FR No, worker ${i + 1}`} />
              </Field>
              <Field label={i === 0 ? "Kg" : ""}>
                <Input numeric value={w.kg} onChange={(e) => setWorker(i, { kg: e.target.value })} aria-label={`Kg, worker ${i + 1}`} />
              </Field>
              <div className={i === 0 ? "pt-6" : ""}>
                <IconButton icon="close" label={`Remove worker ${i + 1}`} onClick={() => setWorkers((p) => (p.length === 1 ? [blankWorker()] : p.filter((_, j) => j !== i)))} />
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-2"><Button variant="secondary" icon="person_add" onClick={() => setWorkers((p) => [...p, blankWorker()])}>Add a worker</Button></div>
      </div>
      <p className="text-[13px] tabular-nums text-warmstone-800">
        Total: <b>{formatKg(figures.totalKg)}</b> · Manpower: <b>{figures.manpower}</b> · Avg per head: <b>{figures.avgPerHead === null ? "-" : formatKg(figures.avgPerHead)}</b> · Workers' kg: <b>{formatKg(figures.workersKg)}</b>
      </p>
      <Notes notes={notes} />
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving || Object.keys(problems).length > 0}>Save the day</Button>
      </div>
    </form>
  );
}
