import { useState, type FormEvent } from "react";
import { binMoveProblems, type BinMove } from "@anagroci/contract/domain/binMove";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import { formatKg } from "../production/batchUi";
import { Button } from "../ui/Button";
import { CollapsibleCard } from "../ui/CollapsibleCard";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { Field, Input, inputClass } from "../ui/Input";
import { SearchSelect } from "../ui/SearchSelect";

interface Props {
  binCode: string;
  /** What the Bin holds now: no more than this can be moved out. */
  binKg: number;
  /** This warehouse's Bins. */
  bins: string[];
  onBinsOpen: () => void;
  moves: BinMove[];
  canEdit: boolean;
  /** Rejects with the server's reason. A saved move can't be undone. */
  onMove: (draft: { toBin: string; kg: string; bags: string; date: string }) => Promise<void>;
}

const blank = () => ({ toBin: "", kg: "", bags: "", date: todayIso() });

/** Moves RCN from this Bin to another of the same warehouse, and lists the moves in and out of it (14 Dec 2026, user). */
export function BinMoveCard({ binCode, binKg, bins, onBinsOpen, moves, canEdit, onMove }: Props) {
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problems = binMoveProblems(binCode, binKg, draft, todayIso());
  // An empty field isn't a mistake yet: only what was typed is marked wrong; the button waits for the rest.
  const shown = (key: "toBin" | "kg" | "bags" | "date") => (draft[key].trim() && problems[key] ? { message: problems[key], soft: false } : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await onMove(draft); setDraft(blank()); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }
  const columns: Column<BinMove>[] = [
    { label: "Date", nowrap: true, render: (m) => formatDate(m.date) },
    { label: "From Bin", nowrap: true, render: (m) => m.fromBin },
    { label: "To Bin", nowrap: true, render: (m) => m.toBin },
    { label: "Kg", align: "right", nowrap: true, render: (m) => formatKg(m.kg) },
    { label: "Bags", align: "right", nowrap: true, render: (m) => m.bags?.toLocaleString() ?? "-" },
    { label: "Recorded by", render: (m) => m.movedBy ?? "-" },
  ];

  return (
    <CollapsibleCard title="Transfer to another Bin" meta={`RCN moved between this warehouse's Bins · ${moves.length} move${moves.length === 1 ? "" : "s"}`} defaultOpen>
      <div className="pt-3 space-y-5">
        {canEdit && (
          <form onSubmit={(e) => void submit(e)} className="rounded-xl border border-warmstone-200 bg-warmstone-50/60 p-4 space-y-4">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Field label="To Bin" problem={shown("toBin")}>
                <SearchSelect id="bin-move-to" value={draft.toBin} options={bins.filter((b) => b !== binCode)} onOpen={onBinsOpen} onChange={(toBin) => setDraft((d) => ({ ...d, toBin }))} />
              </Field>
              <Field label="Kg moved" hint={`Bin ${binCode} holds ${formatKg(binKg)}`} problem={shown("kg")}>
                <Input numeric value={draft.kg} onChange={(e) => setDraft((d) => ({ ...d, kg: e.target.value }))} />
              </Field>
              <Field label="Number of bags" hint="Leave empty if not counted" problem={shown("bags")}>
                <Input numeric value={draft.bags} onChange={(e) => setDraft((d) => ({ ...d, bags: e.target.value }))} />
              </Field>
              <Field label="Date" problem={shown("date")}>
                <DateInput value={draft.date} max={todayIso()} onChange={(date) => setDraft((d) => ({ ...d, date }))} className={inputClass} />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12px] text-warmstone-500">A transfer can't be undone once saved.</p>
              <Button type="submit" icon="swap_horiz" disabled={busy || Object.keys(problems).length > 0}>{busy ? "Saving…" : "Transfer RCN"}</Button>
            </div>
          </form>
        )}
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <DataTable columns={columns} rows={moves} keyFn={(m) => String(m.id)} emptyTitle="No transfers between Bins yet" pageSize={10} />
      </div>
    </CollapsibleCard>
  );
}
