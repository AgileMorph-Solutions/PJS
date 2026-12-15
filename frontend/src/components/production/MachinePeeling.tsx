import { useState, type FormEvent, type ReactNode } from "react";
import { formatKg } from "./batchUi";
import { StepCard } from "./StepCard";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, pctCol, textCol } from "./columns";
import { Notes, type LotPermissions } from "./LotEntries";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { Field, Input, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { api, ApiError } from "../../repository/api";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import {
  GRADING_GROUPS, PEELED_KERNELS, PEELED_PARTS, machinePeelingFieldNotes, machinePeelingFigures, machinePeelingNotes, machinePeelingProblems, type MachinePeelingDayView,
} from "@anagroci/contract/domain/machinePeeling";

/** The half of a day's record being filled in: what the peeler gave, or what the colour sorter graded. */
type Part = "peeling" | "grading";

/**
 * Phase 7's machine steps, as the Daily production report's "11. High Care Process" tab: the peeling report and the colour
 * sorter report, one record a day. A day is peeled and graded at different times, so each step fills in its own half.
 */
export function MachinePeeling({ batchCode, days, can, onChanged }: { batchCode: string; days: MachinePeelingDayView[]; can: LotPermissions; onChanged: () => void }) {
  const [form, setForm] = useState<{ part: Part; day?: MachinePeelingDayView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const graded = days.filter((d) => d.figures.gradedKg > 0).length;
  const last = days.at(-1);

  async function remove(d: MachinePeelingDayView, close: () => void) {
    if (!window.confirm(`Remove ${formatDate(d.date)}, its peeling and its grading?`)) return;
    setError(null);
    try {
      await api.deleteMachinePeelingDay(d.id);
      close();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  const peelingColumns: Column<MachinePeelingDayView>[] = [
    dateCol("Date", (d) => d.date),
    kgCol("Peeling input", (d) => d.figures.inputKg, { strong: true, zeroAsDash: true }),
    ...PEELED_PARTS.map((p) => kgCol(p, (d: MachinePeelingDayView) => Number(d.peeled[p]) || 0, { zeroAsDash: true })),
    pctCol("HUSK %", (d) => d.figures.huskPct),
    kgCol("Total", (d) => d.figures.peeledKg, { strong: true, zeroAsDash: true }),
    inDetails(textCol("Recorded by", (d) => d.createdBy)),
  ];
  const gradingColumns: Column<MachinePeelingDayView>[] = [
    dateCol("Date", (d) => d.date),
    grouped(kgCol("Input", (d) => d.figures.gradingInputKg, { strong: true, zeroAsDash: true }), "Input"),
    inDetails(kgCol("Peeled that day", (d) => d.figures.gradingInputKg - d.figures.wipBeforeKg, { zeroAsDash: true }), "Input"),
    inDetails(kgCol("WIP of the day before", (d) => d.figures.wipBeforeKg, { zeroAsDash: true }), "Input"),
    // A group no day of the sheet has filled (DOM-WH, SHELL) stays in the details, so the Total and WIP are in view.
    ...GRADING_GROUPS.flatMap((g) => [
      { ...grouped(kgCol(g.id, (d: MachinePeelingDayView) => d.figures.groups[g.id], { zeroAsDash: true }), g.label), detail: g.used.length === 0 },
      ...(g.grades.length > 1 ? g.grades.map((grade) => inDetails(kgCol(grade, (d: MachinePeelingDayView) => Number(d.graded[grade]) || 0, { zeroAsDash: true }), g.label)) : []),
    ]),
    grouped(kgCol("Total", (d) => d.figures.gradedKg, { strong: true, zeroAsDash: true }), "Total"),
    grouped(kgCol("WIP", (d) => d.figures.wipKg), "Total"),
  ];

  return (
    <>
      <StepCard n={1} title="Machine peeling" status={`${days.length} day${days.length === 1 ? "" : "s"}`} active={can.canFloor && days.length === 0} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">One record a day: the kg put into the peeler, and what came out of it. The total and HUSK % are worked out.</p>
          {can.canFloor && <Button icon="add" onClick={() => setForm({ part: "peeling" })}>Record a day's peeling</Button>}
          {days.length > 0 && (
            <DataTable
              pageSize={PRODUCTION_PAGE_SIZE} columns={peelingColumns} rows={[...days].reverse()} keyFn={(d) => String(d.id)}
              details={{
                title: (d) => `Machine peeling · ${formatDate(d.date)}`,
                actions: can.canFloor ? (d, close) => (
                  <>
                    <Button variant="danger" icon="delete" onClick={() => remove(d, close)}>Remove this day</Button>
                    <Button icon="edit" onClick={() => { close(); setForm({ part: "peeling", day: d }); }}>Change the peeling</Button>
                  </>
                ) : undefined,
              }}
            />
          )}
          {last && <Notes notes={last.notes} />}
          {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        </div>
      </StepCard>
      <StepCard n={2} title="Grading (colour sorter)" status={`${graded} day${graded === 1 ? "" : "s"} graded${last ? ` · ${formatKg(last.figures.wipKg)} waiting (WIP)` : ""}`} active={can.canFloor && days.length > 0 && graded === 0} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">The peeled kernels, kg by grade. What isn't graded the same day stays as WIP and is added to the next day's input. M_PEELING goes on to manual peeling, step 3.</p>
          {can.canFloor && <Button icon="add" onClick={() => setForm({ part: "grading" })}>Record a day's grading</Button>}
          {days.length > 0 && (
            <DataTable
              pageSize={PRODUCTION_PAGE_SIZE} columns={gradingColumns} rows={[...days].reverse()} keyFn={(d) => String(d.id)}
              details={{
                title: (d) => `Grading · ${formatDate(d.date)}`,
                actions: can.canFloor ? (d, close) => <Button icon="edit" onClick={() => { close(); setForm({ part: "grading", day: d }); }}>Change the grading</Button> : undefined,
              }}
            />
          )}
        </div>
      </StepCard>
      {form && (
        <Modal wide title={form.part === "peeling" ? "A day's machine peeling" : "A day's grading"} onClose={() => setForm(null)}>
          <MachinePeelingForm batchCode={batchCode} part={form.part} editing={form.day} days={days} onSaved={() => { setForm(null); onChanged(); }} onClose={() => setForm(null)} />
        </Modal>
      )}
    </>
  );
}

type Kg = Record<string, string>;
const isFilled = (v: string | undefined) => Boolean((v ?? "").trim());

/**
 * One half of a day. Opened for a new day, choosing a date already recorded brings that day up, so its grading lands on the
 * record its peeling made. Opened from a day, the date can be corrected.
 */
function MachinePeelingForm({ batchCode, part, editing, days, onSaved, onClose }: {
  batchCode: string; part: Part; editing?: MachinePeelingDayView; days: MachinePeelingDayView[]; onSaved: () => void; onClose: () => void;
}) {
  const today = todayIso();
  const opened = editing ?? days.find((d) => d.date === today);
  const [record, setRecord] = useState<MachinePeelingDayView | undefined>(opened);
  const [date, setDate] = useState(opened?.date ?? today);
  const [inputKg, setInputKg] = useState(opened?.inputKg ?? "");
  const [peeled, setPeeled] = useState<Kg>(opened?.peeled ?? {});
  const [graded, setGraded] = useState<Kg>(opened?.graded ?? {});
  const [allGrades, setAllGrades] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pickDate(next: string) {
    setDate(next);
    if (editing) return;
    const found = days.find((d) => d.date === next);
    // Between two dates not recorded yet, what was typed stays.
    if (!found && !record) return;
    setRecord(found);
    setInputKg(found?.inputKg ?? "");
    setPeeled(found?.peeled ?? {});
    setGraded(found?.graded ?? {});
  }

  const day = { batchCode, date, inputKg, peeled, graded };
  const wipBefore = days.filter((d) => d.id !== record?.id && d.date < date).at(-1)?.figures.wipKg ?? 0;
  const figures = machinePeelingFigures(day, wipBefore);
  const problems = machinePeelingProblems(day, today);
  const unusual = machinePeelingFieldNotes(day);
  const shown = (key: string) => (problems[key] ? { message: problems[key]!, soft: false } : unusual[key] ? { message: unusual[key]!, soft: true } : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (Object.keys(problems).length) return;
    setSaving(true);
    setError(null);
    try {
      await (record ? api.updateMachinePeelingDay(record.id, day) : api.addMachinePeelingDay(day));
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  const gradeField = (g: string) => (
    <Field key={g} label={g} problem={shown(`graded:${g}`)}>
      <Input numeric value={graded[g] ?? ""} onChange={(e) => setGraded((p) => ({ ...p, [g]: e.target.value }))} />
    </Field>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="max-w-xs">
        <Field label="Date *" problem={shown("date")} hint={record && !editing ? "This day is already recorded: you are adding to it." : undefined}>
          <DateInput value={date} onChange={pickDate} className={inputClass} />
        </Field>
      </div>
      {part === "peeling" ? (
        <>
          <div className="max-w-xs">
            <Field label="Peeling input (kg)" problem={shown("inputKg")}><Input numeric value={inputKg} onChange={(e) => setInputKg(e.target.value)} /></Field>
          </div>
          <Block title="Kg out of the peeler">
            {PEELED_PARTS.map((p) => (
              <Field key={p} label={p} problem={shown(`peeled:${p}`)}>
                <Input numeric value={peeled[p] ?? ""} onChange={(e) => setPeeled((x) => ({ ...x, [p]: e.target.value }))} />
              </Field>
            ))}
          </Block>
          <p className="text-[13px] tabular-nums text-warmstone-800">
            Total: <b>{formatKg(figures.peeledKg)}</b> · HUSK %: <b>{figures.huskPct === null ? "-" : `${figures.huskPct.toFixed(2)} %`}</b> · Goes to grading: <b>{formatKg(figures.gradingInputKg - figures.wipBeforeKg)}</b>
          </p>
        </>
      ) : (
        <>
          <p className="text-[13px] tabular-nums text-warmstone-800">
            Input: <b>{formatKg(figures.gradingInputKg)}</b>, that is {formatKg(figures.gradingInputKg - figures.wipBeforeKg)} peeled that day ({PEELED_KERNELS.join(", ")}) and {formatKg(figures.wipBeforeKg)} WIP from the day before.
          </p>
          {GRADING_GROUPS.map((g) => {
            const used: readonly string[] = g.used;
            const grades = (g.grades as readonly string[]).filter((x) => allGrades || used.includes(x) || isFilled(graded[x]));
            return grades.length > 0 && <Block key={g.id} title={g.label}>{grades.map(gradeField)}</Block>;
          })}
          {!allGrades && <Button variant="secondary" icon="add" onClick={() => setAllGrades(true)}>Show every grade of the sheet</Button>}
          <p className="text-[13px] tabular-nums text-warmstone-800">
            Total graded: <b>{formatKg(figures.gradedKg)}</b> · To manual peeling: <b>{formatKg(figures.groups.M_PEELING)}</b> · WIP: <b>{formatKg(figures.wipKg)}</b>
          </p>
        </>
      )}
      <Notes notes={machinePeelingNotes(figures)} />
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving || Object.keys(problems).length > 0}>Save the day</Button>
      </div>
    </form>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">{title}</h4>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">{children}</div>
    </div>
  );
}
