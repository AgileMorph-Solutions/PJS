import { useState, type FormEvent, type ReactNode } from "react";
import { formatKg } from "./batchUi";
import { ProductionBinSelect } from "./ProductionBinSelect";
import { Button } from "../ui/Button";
import { DateInput } from "../ui/DateInput";
import { EmptyState } from "../ui/EmptyState";
import { Field, Input, Select, inputClass } from "../ui/Input";
import { SearchSelect } from "../ui/SearchSelect";
import { api, ApiError } from "../../repository/api";
import { PACKING_PRODUCTS } from "@anagroci/contract/data/packingProducts";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import {
  PACKED_OUT_KINDS, PACKED_OUT_LABELS, PACKING_SOURCES, contractRows, lineFigures, packedOutError, packingProblems, pouchCount, pouchesKg, productLabel,
  type PackedLine, type PackedOutKind, type PackingField, type PackingInput,
} from "@anagroci/contract/domain/packing";
import type { LotView } from "@anagroci/contract/types/lots";
import type { StockScope } from "./StockScopeSelect";

const PRODUCT_OPTIONS = PACKING_PRODUCTS.map((p) => ({ value: p.code, label: p.label, detail: p.code }));

function Footer({ error, saving, saveLabel, onClose, children }: { error: string | null; saving: boolean; saveLabel: string; onClose: () => void; children?: ReactNode }) {
  return (
    <>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {children}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving}>{saveLabel}</Button>
      </div>
    </>
  );
}

/** One line of the client's Packing Traceability: the kg, material code and stock follow from it. */
export function PackForm({ batchCode, lots, onSaved, onClose }: { batchCode: string; lots: LotView[]; onSaved: () => void; onClose: () => void }) {
  const [d, setD] = useState<Required<PackingInput>>({ batchCode, date: todayIso(), productCode: "", source: "", factoryBin: "", lotCode: "", pouches: "" });
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (next: Partial<PackingInput>) => setD((p) => ({ ...p, ...next }));
  const lotBin = lots.find((l) => l.code === d.lotCode)?.factoryBin ?? null;
  const input = { ...d, factoryBin: lotBin ?? d.factoryBin };
  const problems = packingProblems(input, todayIso());
  const problem = (f: PackingField) => (tried && problems[f] ? { message: problems[f], soft: false } : undefined);
  const count = pouchCount(d.pouches);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    setError(null);
    try {
      await api.addPackedLine(input);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date packed" problem={problem("date")}><DateInput className={`${inputClass} w-full`} max={todayIso()} value={d.date} onChange={(date) => set({ date })} /></Field>
        <Field label="Grade and pouch" problem={problem("productCode")}><SearchSelect id="pack-product" value={d.productCode} options={PRODUCT_OPTIONS} onChange={(productCode) => set({ productCode })} placeholder="Choose a grade…" /></Field>
        <Field label="Where the kernels came from" problem={problem("source")}>
          <Select value={d.source} onChange={(e) => set({ source: e.target.value })}>
            <option value="">Choose…</option>
            {PACKING_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Lot (optional)" hint="Leave empty when the pouches mix several Lots.">
          <SearchSelect id="pack-lot" value={d.lotCode} options={lots.map((l) => ({ value: l.code, label: l.code, detail: l.factoryBin ?? undefined }))} onChange={(lotCode) => set({ lotCode })} placeholder="Several Lots" />
        </Field>
        <Field label="Production bin" hint={lotBin ? "From the Lot." : undefined} problem={problem("factoryBin")}>
          {lotBin ? <Input value={lotBin} disabled /> : <ProductionBinSelect id="pack-bin" value={d.factoryBin} onChange={(factoryBin) => set({ factoryBin })} canAdd={false} />}
        </Field>
        <Field label="Pouches packed" hint={count !== null && d.productCode ? `${formatKg(pouchesKg(d.productCode, count))} in all` : "Tins count here too."} problem={problem("pouches")}>
          <Input numeric value={d.pouches} onChange={(e) => set({ pouches: e.target.value })} />
        </Field>
      </div>
      <Footer error={error} saving={saving} saveLabel="Save the pouches" onClose={onClose} />
    </form>
  );
}

/**
 * Pouches leaving the stock: on one contract, or `opening` them again. Any number of grades and packed lines, of any run. The person picks which pouches go: the app never
 * chooses the oldest for them, or a Lot would trace to a contract it was not on.
 */
export function SendOutForm({ batchCode, lines, opening, onSaved, onClose }: { batchCode: string; lines: PackedLine[]; opening: boolean; onSaved: () => void; onClose: () => void }) {
  const [kind, setKind] = useState<PackedOutKind>(opening ? "repack" : "dispatch");
  const inRun = (l: PackedLine) => l.batchCode === batchCode;
  // A run with nothing left still gets its contract's pouches from the others.
  const [scope, setScope] = useState<StockScope>(lines.some((l) => inRun(l) && lineFigures(l).left > 0) ? "run" : "factory");
  const [contractNo, setContractNo] = useState("");
  const [product, setProduct] = useState("");
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inStock = lines.filter((l) => lineFigures(l).left > 0 && (scope === "factory" || inRun(l)));
  const products = [...new Set(inStock.map((l) => l.productCode))];
  const shown = inStock.filter((l) => l.productCode === product);
  const chosen = lines.filter((l) => picked[l.id] !== undefined);
  const grades = new Set(chosen.map((l) => l.productCode)).size;
  const counts = chosen.map((l) => ({ code: l.productCode, n: pouchCount(picked[l.id]) ?? 0 }));
  const pouches = counts.reduce((t, c) => t + c.n, 0);
  const kg = counts.reduce((t, c) => t + pouchesKg(c.code, c.n), 0);
  const pick = (id: number, v: string | undefined) => setPicked((p) => {
    const next = { ...p };
    if (v === undefined) delete next[id];
    else next[id] = v;
    return next;
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = { kind, contractNo, lines: chosen.map((l) => ({ packedId: l.id, pouches: picked[l.id]! })) };
    const problem = packedOutError(input);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      await api.addPackedOut(input);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        {opening ? (
          <Field label="Why they are opened">
            <Select value={kind} onChange={(e) => setKind(e.target.value as PackedOutKind)}>
              {PACKED_OUT_KINDS.filter((k) => k !== "dispatch").map((k) => <option key={k} value={k}>{PACKED_OUT_LABELS[k]}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label="Contract number">
            <Input list="packing-contracts" value={contractNo} onChange={(e) => setContractNo(e.target.value)} placeholder="e.g. PG/IVC/RC-KN/2026/004" />
            <datalist id="packing-contracts">{contractRows(lines).map((c) => <option key={c.contractNo} value={c.contractNo} />)}</datalist>
          </Field>
        )}
        <Field label="Whose pouches">
          <Select value={scope} onChange={(e) => { setScope(e.target.value as StockScope); setProduct(""); }}>
            <option value="run">This production run</option>
            <option value="factory">Every run of the factory</option>
          </Select>
        </Field>
        <Field label="Grade and pouch" hint="Pick a grade, tick its pouches, then pick the next grade.">
          <SearchSelect id="out-product" value={product} options={products.map((c) => ({ value: c, label: productLabel(c) }))} onChange={setProduct} placeholder="Choose a grade in stock…" />
        </Field>
      </div>

      {inStock.length === 0 && <EmptyState title="Nothing in stock" hint={scope === "run" ? "Record the pouches packed first, or choose every run of the factory." : "Record the pouches packed first."} />}
      {shown.length > 0 && (
        <ul className="border border-warmstone-200 rounded-xl divide-y divide-warmstone-100 max-h-80 overflow-y-auto scrollbar-visible">
          {shown.map((l) => {
            const { left } = lineFigures(l);
            const v = picked[l.id];
            const over = (pouchCount(v) ?? 0) > left;
            return (
              <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
                <label className="flex flex-1 min-w-0 items-center gap-3">
                  <input type="checkbox" className="accent-brand-700 w-4 h-4" checked={v !== undefined} onChange={(e) => pick(l.id, e.target.checked ? String(left) : undefined)} />
                  <span className="min-w-0">
                    <span className="block font-medium text-warmstone-900">{l.factoryBin} · {l.lotCode ? `Lot ${l.lotCode}` : "several Lots"}</span>
                    <span className="block text-[12px] text-warmstone-500">Packed {formatDate(l.date)} · {left.toLocaleString("en-US")} in stock{inRun(l) ? "" : ` · run ${l.batchCode}`}</span>
                  </span>
                </label>
                {v !== undefined && (
                  <span className="w-40">
                    <Input numeric aria-label={`Pouches from ${l.factoryBin}, packed ${formatDate(l.date)}`} value={v} onChange={(e) => pick(l.id, e.target.value)} />
                    {over && <span role="status" className="block text-[12px] text-ambernut-700 mt-1">Only {left.toLocaleString("en-US")} in stock.</span>}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Footer error={error} saving={saving} saveLabel={opening ? "Save the pouches opened" : "Save the dispatch"} onClose={onClose}>
        <span className="mr-auto text-[13px] text-warmstone-800 tabular-nums">
          {chosen.length === 0 ? "No pouch picked yet" : <><b className="font-semibold">{pouches.toLocaleString("en-US")} pouches</b> · {formatKg(kg)}{grades > 1 ? ` · ${grades} grades` : ""}</>}
        </span>
      </Footer>
    </form>
  );
}
