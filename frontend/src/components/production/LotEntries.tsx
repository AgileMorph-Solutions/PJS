import { useState, type FormEvent } from "react";
import { ReviewBar } from "./ReviewBar";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { Field, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { SearchSelect, type SearchSelectOption } from "../ui/SearchSelect";
import { Callout } from "../ui/Callout";
import { Pill } from "../ui/Pill";
import { api, ApiError } from "../../repository/api";
import { SILO_SIZES, siloLabel, type SiloSize } from "@anagroci/contract/domain/calibration";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import { ENTRY_DEFS, ONE_AT_A_TIME, entryDateAhead, entryFieldProblems, entryFieldNotes, entryFieldText, entryFigures, busyMachines, entryFollows, entryNotes, entryStarts, isOpenEntry, stopAhead, cookerBusy, type EntryDef, type EntryField, type EntryKind, type EntryProblems } from "@anagroci/contract/domain/lotEntries";
import type { LotEntryView, LotView } from "@anagroci/contract/types/lots";
import { PRODUCTION_PAGE_SIZE, dateCol, statusCol, textCol } from "./columns";
import { OpenEntries } from "./OpenEntries";
import { FieldControl, numberedOptions } from "./EntryFieldControl";

export interface LotPermissions {
  /** The floor's own records (the Production Incharge / Admin). */
  canFloor: boolean;
  /** Enter a quality check (the QFS Officer, or the Incharge / Admin directly). */
  canCheck: boolean;
  /** Approve or reject a submitted check. */
  canReview: boolean;
}

export const decisionText = (kind: EntryKind, decision: string | null): string => {
  const d = ENTRY_DEFS[kind].decision;
  return !d || !decision ? "-" : decision === "ok" ? d.ok : d.no;
};

/** Up to this many waiting checks are shown one by one; a shift's machine samples can run to hundreds. */
const WAITING_SHOWN = 5;

/**
 * A Lot's records of one kind: what it is, the button to add one, what waits for approval, and the list. Every kind
 * goes through this one component, driven by its definition in the contract.
 */
/** A Lot the form may save to, with what it fills in for that Lot (its production bin on a cooker load). */
export interface LotChoice {
  code: string;
  startValues?: Record<string, string>;
}

/**
 * `closed`: the step is over (a Lot's cooker log once its cooking has finished), so its lines stay as they are.
 * `choices`: a field whose options come from the page (the run's production bins), drawn as a searchable dropdown.
 * `lots`: the Lots the form may save to, shown as a Lot field at its top; `lot` is the one chosen to start with.
 */
export function EntryList({ kind, lot, can, startValues, choices, lots, runLoads, closed, hideHelp, onChanged }: {
  kind: EntryKind; lot: LotView; can: LotPermissions; startValues?: Record<string, string>; choices?: Record<string, string[]>; lots?: LotChoice[]; closed?: boolean;
  /** Every Lot's lines of the run: a cooker is in use whichever Lot's load is in it (9 Dec 2026). */
  runLoads?: LotEntryView[];
  /** The page already says what the record is for (a timeline stage), so the list doesn't repeat it. */
  hideHelp?: boolean;
  onChanged: () => void;
}) {
  const def = ENTRY_DEFS[kind];
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entries = lot.entries.filter((e) => e.kind === kind);
  const waiting = entries.filter((e) => e.status === "submitted");
  const mayAdd = !closed && (def.who === "floor" ? can.canFloor : can.canCheck);
  // QC-4 is one reading of the Lot: a second one while the first waits would leave two results (ONE_AT_A_TIME, contract).
  const oneAtATime = ONE_AT_A_TIME.includes(kind);
  const shownFields = def.fields.filter((f) => f.type !== "number" || f.required || f.section || !def.figures);
  const sections = sectionsOf(shownFields);

  async function removeEntry(e: LotEntryView, close: () => void) {
    if (!window.confirm(`Remove this ${def.title.toLowerCase()} line?`)) return;
    setError(null);
    try {
      await api.deleteLotEntry(e.id);
      close();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  async function approveAll() {
    setError(null);
    try {
      await api.approveAllLotEntries(lot.code, kind);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  const canRemove = def.who === "floor" && can.canFloor && !closed;
  const columns: Column<LotEntryView>[] = [
    textCol("Lot", (e) => e.lotCode, { strong: true }),
    dateCol("Date", (e) => e.date),
    // Each recorded field filters the way it reads: a number by range, a size, line or shift by checklist. The row keeps
    // to the main things; the rest is in the line's details.
    ...shownFields.map((f): Column<LotEntryView> => ({
      label: f.label, nowrap: f.type !== "text", detail: f.detail, group: f.section,
      filter: { value: (e) => (f.type === "number" ? Number(e.values[f.key]) : entryFieldText(f, e.values[f.key])), kind: f.type === "number" ? "number" : undefined },
      render: (e) => entryFieldText(f, e.values[f.key]),
    })),
    ...(def.figures ? entryFigures(kind, {}).map((fig, i): Column<LotEntryView> => ({
      label: fig.label, align: "right", nowrap: true,
      render: (e) => {
        const shown = entryFigures(kind, e.values)[i]!;
        return <span className={shown.alert ? "font-semibold text-danger-700" : ""}>{shown.value}</span>;
      },
    })) : []),
    ...(def.decision ? [statusCol<LotEntryView>("Result", (e) => decisionText(kind, e.decision), (e) => <Pill tone={e.decision === "ok" ? "entry" : "gap"} label={decisionText(kind, e.decision)} />)] : []),
    ...(def.who === "qfs" ? [statusCol<LotEntryView>("Approval", (e) => e.status, (e) => <StatusPill status={e.status} />)] : []),
  ];

  return (
    <div className="space-y-3">
      {!hideHelp && <p className="text-[13px] text-warmstone-800">{def.help}</p>}
      {mayAdd && !(oneAtATime && waiting.length) && <Button icon="add" onClick={() => setAdding(true)}>Add {def.title.toLowerCase()}</Button>}
      {mayAdd && oneAtATime && waiting.length > 0 && <p className="text-[12px] text-warmstone-500">A check is waiting for approval: approve or reject it before adding another.</p>}
      {def.open && <OpenEntries kind={kind} lot={lot} canFinish={can.canFloor} onChanged={onChanged} />}
      {waiting.length > WAITING_SHOWN && can.canReview && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-ambernut-300 bg-ambernut-50 p-4">
          <p className="text-[13px] text-ambernut-900"><b>{waiting.length} waiting for your approval.</b> The first {WAITING_SHOWN} are below; all of them are in the list.</p>
          <Button icon="check" onClick={approveAll}>Approve all {waiting.length}</Button>
        </div>
      )}
      {waiting.slice(0, WAITING_SHOWN).map((e) => (
        can.canReview ? (
          // The check as sent, field by field, with its approval right under it (user, 10 Dec 2026: no trip to Approvals).
          <div key={e.id} className="rounded-xl border border-warmstone-200 bg-white p-4 space-y-3">
            <h4 className="text-[13px] font-bold text-warmstone-900">{def.check ? `${def.check} · ` : ""}{def.title}, sent by {e.submittedBy}</h4>
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <Fact label="Date" value={formatDate(e.date)} />
              {shownFields.filter((f) => !f.section).map((f) => <Fact key={f.key} label={f.label} value={entryFieldText(f, e.values[f.key])} />)}
              {sections.length > 0 && entryFigures(kind, e.values).map((f) => <Fact key={f.label} label={f.label} value={f.value} />)}
              {def.decision && (
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">Result</dt>
                  <dd><Pill tone={e.decision === "ok" ? "entry" : "gap"} label={decisionText(kind, e.decision)} /></dd>
                </div>
              )}
            </dl>
            {/* A check in blocks (QC-8): the officer's own grams, block by block, under the figures worked out from them. */}
            {sections.map((s) => (
              <div key={s}>
                <h5 className="text-[13px] font-bold text-warmstone-900 mb-2">{s}</h5>
                <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {shownFields.filter((f) => f.section === s).map((f) => <Fact key={f.key} label={f.label} value={entryFieldText(f, e.values[f.key])} />)}
                </dl>
              </div>
            ))}
            <Notes notes={e.notes} />
            <ReviewBar
              applies={def.decision ? `the result "${decisionText(kind, e.decision)}" counts.` : "the sample goes on record."}
              onApprove={() => api.approveLotEntry(e.id)}
              onReject={(reason) => api.rejectLotEntry(e.id, reason)}
              onDone={onChanged}
            />
          </div>
        ) : null
      ))}
      {entries.length > 0 && (
        <DataTable
          pageSize={PRODUCTION_PAGE_SIZE} columns={columns} rows={[...entries].reverse()} keyFn={(e) => String(e.id)}
          details={{
            title: (e) => `${def.title}, Lot ${e.lotCode} · ${formatDate(e.date)}`,
            // A wrong line is removed from its details, not from the row, so it isn't one click away.
            actions: canRemove ? (e, close) => <Button variant="danger" icon="delete" onClick={() => removeEntry(e, close)}>Remove this line</Button> : undefined,
          }}
        />
      )}
      {entries.flatMap((e) => (e.status === "rejected" && e.rejectReason ? [e] : [])).map((e) => (
        <p key={e.id} className="text-[12px] text-danger-700">Rejected ({formatDate(e.date)}): {e.rejectReason}</p>
      ))}
      {/* A note on each row would crowd the table: the newest row's alerts are what the person acts on. */}
      {entries.length > 0 && waiting.length === 0 && <Notes notes={entries.at(-1)!.notes} />}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      {adding && (
        <Modal wide title={`${def.check ? `${def.check} · ` : ""}${def.title}, Lot ${lot.code}${!lots && lot.factoryBin ? ` · Bin ${lot.factoryBin}` : ""}`} onClose={() => setAdding(false)}>
          <EntryForm kind={kind} lot={lot} direct={can.canReview} startValues={startValues} choices={choices} lots={lots} runLoads={runLoads} onSaved={onChanged} onClose={() => setAdding(false)} />
        </Modal>
      )}
    </div>
  );
}

const sectionsOf = (fields: EntryField[]): string[] => [...new Set(fields.flatMap((f) => f.section ?? []))];

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{label}</dt>
      <dd className="text-[13px] font-medium text-warmstone-900 tabular-nums">{value || "-"}</dd>
    </div>
  );
}

function StatusPill({ status }: { status: LotEntryView["status"] }) {
  return <Pill tone={status === "approved" ? "entry" : status === "submitted" ? "decision" : "gap"} label={status === "approved" ? "Approved" : status === "submitted" ? "Waiting for approval" : "Rejected"} />;
}

export function Notes({ notes }: { notes: string[] }) {
  // A note may run over several lines (a load typed twice lists the loads), so each is a box with a title and a list.
  return <>{notes.map((n) => <Callout key={n} text={n} />)}</>;
}

export function EntryForm({ kind, lot, direct, startValues: pageStart, choices, lots, runLoads, onSaved, onClose }: {
  kind: EntryKind; lot: LotView; direct: boolean; startValues?: Record<string, string>; choices?: Record<string, string[]>; lots?: LotChoice[]; runLoads?: LotEntryView[]; onSaved: () => void; onClose: () => void;
}) {
  const def = ENTRY_DEFS[kind];
  const [lotCode, setLotCode] = useState(lot.code);
  // What the page fills in (a cooker picked on the board), then what the chosen Lot fills in (its production bin).
  const startValues = { ...pageStart, ...lots?.find((l) => l.code === lotCode)?.startValues };
  // What a new line starts with: the kind's own defaults from the Lot's newest line and the clock (a cooker load's next
  // cooker no, start time, pressure), then what the page fills in. Every value stays editable.
  const lastLine = lot.entries.filter((e) => e.kind === kind && e.status !== "rejected").at(-1)?.values;
  // The cookers (or Borma ovens) with a line still open: the next one goes into a free one, and a busy one is warned about.
  const cooking = busyMachines(kind, runLoads ?? lot.entries);
  // The run's other loads of this kind, for the "already in use" warning; and the machines, each with what it holds now.
  const others = (runLoads ?? []).filter((e) => e.kind === kind && e.status !== "rejected");
  const machine = def.open?.machine;
  const machineChoices = machine && runLoads ? machineOptions(machine, others.filter(isOpenEntry)) : undefined;
  // A trolley's Borma: how many trolleys are in each one now, so the person sees where the kernels are.
  const bormaChoices = kind === "borma_trolley" ? numberedOptions(def.fields.find((f) => f.key === "bormaNo")!.machines!, (n) => {
    const inside = others.filter((e) => isOpenEntry(e) && (e.values.bormaNo ?? "").trim() === n).length;
    return { note: inside ? `${inside} trolley${inside === 1 ? "" : "s"} in it` : "Empty" };
  }) : undefined;
  // A machine picked on the page (a cooker clicked on the board) starts the line in it, with what it is for (its size).
  const picked = machine ? pageStart?.[machine.key] : undefined;
  const defaults = { ...(def.fields.some((f) => f.key === "sampleG") ? { sampleG: "1000" } : {}), ...entryStarts(kind, new Date(), lastLine, cooking, picked), ...startValues };
  const [date, setDate] = useState(todayIso());
  const [values, setValues] = useState<Record<string, string>>(defaults);
  const [decision, setDecision] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  // A cooker load can be any size (it is how the Lot's kg per size become known), and so can a line; the rest are about
  // what this Lot cooked.
  // A line's size or a machine's material is any of the 9: the sheets cut every size of a Lot on its lines.
  const sizes = kind === "line_run" || kind === "cooker_log" || kind === "qc5_frequency" ? SILO_SIZES.map((s) => s.key) : lot.cookedSizes;
  const canRepeat = def.fields.some((f) => f.keep);
  const figures = entryFigures(kind, values);
  // A field's own warning shows under its box, so it isn't listed again with the rest.
  const fieldNotes = entryFieldNotes(kind, values);
  const notes = entryNotes(kind, values, { date, coolingAt: lot.coolingAt, busy: cooking, loads: runLoads ? others : undefined }).filter((n) => !Object.values(fieldNotes).includes(n));
  const ahead = entryDateAhead(kind, date, todayIso());
  const stopLater = stopAhead(kind, date, values, new Date());
  // A cooker with another load in it at this time is refused, not only warned about (user, 16 Dec 2026).
  const busyNow = machine && runLoads ? cookerBusy(kind, date, values, others) : null;
  const fieldProblems = entryFieldProblems(kind, { date, values, decision }, lot.cookedSizes);
  const problems: EntryProblems = {
    ...fieldProblems, ...(ahead ? { date: ahead } : {}), ...(stopLater && !fieldProblems.stop ? { stop: stopLater } : {}),
    ...(busyNow && machine && !fieldProblems[machine.key] ? { [machine.key]: busyNow } : {}),
  };
  const blank = (key: string) => !(key === "date" ? date : key === "decision" ? decision ?? "" : values[key] ?? "").trim();
  // A wrong value is said under its box as it is typed; what is still blank is listed beside Save, which waits for it.
  const shown = (key: string) => (problems[key] && !blank(key) ? { message: problems[key]!, soft: false } : fieldNotes[key] ? { message: fieldNotes[key]!, soft: true } : undefined);
  const missing = Object.keys(problems).filter(blank).map((k) => (k === "date" ? "Date" : k === "decision" ? "the decision" : def.fields.find((f) => f.key === k)?.label ?? k));
  const blocked = Object.keys(problems).length > 0;

  async function save(again: boolean) {
    const input = { date, values, decision };
    if (blocked) return;
    setSaving(true);
    setError(null);
    try {
      await api.addLotEntry(lotCode, { kind, ...input });
      onSaved();
      if (!again) return onClose();
      // The same line and shift, the next machine: only what stays the same from one sample to the next is kept.
      // What the page fills in for every line (the Lot's production bin on a cooker load) stays filled in too, and the
      // kind's defaults follow on from the line just saved (the cooker no goes up by one, the start time is now).
      setValues({ ...startValues, ...Object.fromEntries(def.fields.filter((f) => f.keep && values[f.key]).map((f) => [f.key, values[f.key]!])), ...entryStarts(kind, new Date(), values, [...cooking, ...(def.open?.machine && def.open.isOpen(values) ? [(values[def.open.machine.key] ?? "").trim()] : [])]) });
      setDecision(undefined);
      setSaved((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  // What finishing the line fills in (a trolley's weight after) isn't "optional", only later: its hint says when.
  const fieldBox = (f: EntryField) => (
    <Field key={f.key} label={f.required ? `${f.label} *` : def.open?.keys.includes(f.key) ? f.label : `${f.label} (optional)`} hint={f.hint} problem={shown(f.key)}>
      <FieldControl field={f} sizes={sizes} choices={f.key === machine?.key && machineChoices ? machineChoices : f.key === "bormaNo" && bormaChoices ? bormaChoices : choices?.[f.key]} value={values[f.key] ?? ""} line={values.line}
        // A Stop later than the clock can't be picked (user, 16 Dec 2026), as it can't be saved.
        timeAllowed={f.key === "stop" ? (t) => !stopAhead(kind, date, { ...values, stop: t }, new Date()) : undefined}
        onChange={(v) => setValues((p) => ({ ...p, [f.key]: v, ...entryFollows(kind, f.key, v, p, cooking) }))} />
    </Field>
  );

  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void save(false); }} className="space-y-3">
      <p className="text-[13px] text-warmstone-800">{def.help}</p>
      {/* The sheets write the Lot and its BIN No on every row: the Lot gives the bin, so the modal's title shows both, not asked (11 Dec 2026, user). */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {lots && (
          <div>
            <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Lot</span>
            <SearchSelect
              id="entry-lot" value={lotCode} options={lots.map((l) => l.code)} clearable={false} aria-label="Lot"
              // Another Lot fills in its own values (its production bin); what was typed for the load stays.
              onChange={(code) => { const before = startValues ?? {}; const next = lots.find((l) => l.code === code)?.startValues ?? {}; setLotCode(code); setValues((p) => ({ ...p, ...Object.fromEntries(Object.keys(next).filter((k) => !p[k] || p[k] === before[k]).map((k) => [k, next[k]])) })); }}
            />
          </div>
        )}
        <Field label="Date *" problem={shown("date")}><DateInput value={date} onChange={setDate} className={inputClass} /></Field>
        {def.fields.filter((f) => !f.section).map(fieldBox)}
      </div>
      {sectionsOf(def.fields).map((s) => (
        <div key={s}>
          <h4 className="text-[13px] font-bold text-warmstone-900 mb-1.5">{s}</h4>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">{def.fields.filter((f) => f.section === s).map(fieldBox)}</div>
        </div>
      ))}
      {/* What the app works out from the boxes above, one small tile each (user, 17 Dec 2026: "present neatly"). */}
      {figures.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {figures.map((f) => (
            <div key={f.label} className="rounded-xl border border-warmstone-200 bg-warmstone-50 px-3 py-2">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{f.label}</dt>
              <dd className={`text-[13px] font-bold tabular-nums ${f.alert ? "text-danger-700" : "text-warmstone-900"}`}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <Notes notes={notes} />
      {def.decision && (
        <div>
          <span className="block text-[13px] font-bold text-warmstone-900 mb-3">What is your decision?</span>
          <div className="grid sm:grid-cols-2 gap-3">
            {(["ok", def.decision.noValue] as const).map((d) => {
              const on = decision === d;
              const ok = d === "ok";
              return (
                <label key={d} className={`flex items-start gap-3 rounded-xl border px-4 py-3 cursor-pointer ${on ? (ok ? "border-success-600 bg-success-50" : "border-danger-600 bg-danger-50") : "border-warmstone-200 bg-white hover:bg-warmstone-50"}`}>
                  <input type="radio" name={`decision-${kind}`} className="mt-0.5" checked={on} onChange={() => setDecision(d)} />
                  <span>
                    <span className="block font-semibold text-[13px] text-warmstone-900">{ok ? def.decision!.ok : def.decision!.no}</span>
                    <span className="block text-[12px] text-warmstone-500">{ok ? def.decision!.okHint : def.decision!.noHint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
      {error && <Callout tone="danger" text={error} />}
      <div className="flex items-center justify-end gap-3 flex-wrap">
        {saved > 0 && <span className="text-[12px] text-success-700 mr-auto">{saved} saved. Enter the next one.</span>}
        {def.who === "qfs" && !direct && <span className="text-[12px] text-warmstone-500">The Production Incharge will approve it.</span>}
        {missing.length > 0 && <span className="text-[12px] text-warmstone-500 mr-auto">Still to fill in: {missing.join(", ")}.</span>}
        {canRepeat && <Button variant="secondary" disabled={saving || blocked} onClick={() => void save(true)}>Save and add another</Button>}
        <Button type="submit" icon={def.who === "qfs" && !direct ? "send" : "check"} disabled={saving || blocked}>{def.who === "qfs" && !direct ? "Send for approval" : "Save"}</Button>
      </div>
    </form>
  );
}

/**
 * The machines to pick from: "Cooker 2 (A)", and under it what it holds now ("In use: A (24mm), Lot ANG26L02, since 20:01") or "Free".
 * A machine that takes one line at a time (a cooker) is greyed out and can't be picked while it is in use (user, 16 Dec 2026).
 */
function machineOptions({ count, word, key, label, oneAtATime }: NonNullable<NonNullable<EntryDef["open"]>["machine"]>, open: LotEntryView[]): SearchSelectOption[] {
  return Array.from({ length: count }, (_, i) => {
    const n = String(i + 1);
    const inIt = open.filter((e) => (e.values[key] ?? "").trim() === n);
    const what = inIt.map((e) => `${e.values.size ? siloLabel(e.values.size as SiloSize) : "running"}, Lot ${e.lotCode}, since ${e.values.start ?? "?"}`).join("; ");
    const forWhat = label?.(n);
    const name = `${word[0]!.toUpperCase()}${word.slice(1)} ${n}${forWhat ? ` (${forWhat})` : ""}`;
    return { value: n, label: name, note: inIt.length ? `In use: ${what}` : "Free", noteTone: inIt.length ? "busy" : undefined, disabled: oneAtATime && inIt.length > 0 };
  });
}
