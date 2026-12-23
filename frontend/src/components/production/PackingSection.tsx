import { useState } from "react";
import { formatKg } from "./batchUi";
import { NextStep } from "./NextStep";
import { PackForm, SendOutForm } from "./PackingForms";
import { PackingStock } from "./PackingStock";
import { StepCard } from "./StepCard";
import { PRODUCTION_PAGE_SIZE, dateCol, kgCol, numCol, textCol } from "./columns";
import type { LotPermissions } from "./LotEntries";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import { StatBlock } from "../ui/StatBlock";
import { api, ApiError } from "../../repository/api";
import { formatDate, formatDateTime, todayIso } from "@anagroci/contract/domain/dateFormat";
import {
  PACKED_OUT_LABELS, contractRows, lineFigures, packingProduct, packingTotals, pouchesKg, productLabel, type ContractRow, type PackedLine, type PackedOut,
} from "@anagroci/contract/domain/packing";
import type { BatchLots } from "@anagroci/contract/types/lots";

const count = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;
const lotText = (l: PackedLine) => (l.lotCode ? `Lot ${l.lotCode}` : "several Lots");

const PACKED_COLUMNS: Column<PackedLine>[] = [
  dateCol("Packed on", (l) => l.date),
  textCol("Grade", (l) => productLabel(l.productCode), { strong: true }),
  textCol("From", (l) => l.source),
  textCol("Production bin", (l) => l.factoryBin),
  textCol("Lot", (l) => l.lotCode),
  numCol("Pouches", (l) => l.pouches),
  kgCol("Kg", (l) => lineFigures(l).packedKg, { strong: true }),
  numCol("In stock", (l) => lineFigures(l).left),
];

const CONTRACT_COLUMNS: Column<ContractRow>[] = [
  textCol("Contract", (c) => c.contractNo, { strong: true, wrap: true }),
  textCol("Grades", (c) => [...new Set(c.parts.map((p) => packingProduct(p.line.productCode)?.grade ?? p.line.productCode))].join(", "), { wrap: true }),
  numCol("Pouches", (c) => c.pouches),
  kgCol("Kg", (c) => c.kg, { strong: true }),
];

type Part = { out: PackedOut; line: PackedLine };

const partColumns = (onRemove?: (p: Part) => void): Column<Part>[] => [
  numCol("Pouches", (p) => p.out.pouches),
  kgCol("Kg", (p) => pouchesKg(p.line.productCode, p.out.pouches), { strong: true }),
  textCol("Recorded", (p) => `${formatDateTime(p.out.createdAt)} · ${p.out.createdBy}`, { wrap: true }),
  ...(onRemove ? [{ label: "", align: "right" as const, render: (p: Part) => <IconButton icon="delete" label="Put these pouches back in stock" onClick={() => onRemove(p)} /> }] : []),
];
const FROM_COLUMNS: Column<Part>[] = [
  textCol("Grade", (p) => productLabel(p.line.productCode), { strong: true }),
  textCol("From", (p) => `${p.line.factoryBin} · ${lotText(p.line)}`),
];
const WENT_COLUMN: Column<Part> = textCol("Where they went", (p) => p.out.contractNo ?? PACKED_OUT_LABELS[p.out.kind], { strong: true, wrap: true });

/**
 * Stage 7, from the client's FG Stock vs Aging Report: his Packing Traceability line split into the moments it is filled in
 * (packed, sent out on a contract, or opened again), then his stock report worked out from them. Its sales side (sold, unsold,
 * forecast) is the sales team's and not here.
 *
 * `lines` are every run's: this run's are shown, but a contract can take pouches of several runs.
 */
export function PackingSection({ batchCode, data, lines, can, onChanged }: { batchCode: string; data: BatchLots; lines: PackedLine[]; can: LotPermissions; onChanged: () => void }) {
  const [form, setForm] = useState<"pack" | "dispatch" | "open" | null>(null);
  const [open, setOpen] = useState<{ line: number } | { contract: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = lines.filter((l) => l.batchCode === batchCode);
  const totals = packingTotals(mine, todayIso());
  const contracts = contractRows(mine);
  const opened: Part[] = mine.flatMap((line) => line.outs.filter((o) => o.kind !== "dispatch").map((out) => ({ out, line })));
  const sentKg = data.lots.reduce((n, l) => n + l.borma.toPacking, 0);
  const overdrawn = mine.filter((l) => lineFigures(l).left < 0);
  const anyLeft = lines.some((l) => lineFigures(l).left > 0);

  // Read from the fresh data, so removing a part while the window is open updates it.
  const line = open && "line" in open ? mine.find((l) => l.id === open.line) : undefined;
  const contract = open && "contract" in open ? contracts.find((c) => c.contractNo === open.contract) : undefined;
  const elsewhere = contract ? contractRows(lines).find((c) => c.contractNo === contract.contractNo)!.pouches - contract.pouches : 0;

  async function remove(question: string, run: () => Promise<void>) {
    if (!window.confirm(question)) return;
    setError(null);
    try {
      await run();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }
  const show = (o: typeof open) => { setError(null); setOpen(o); };
  const putBack = can.canFloor ? (p: Part) => void remove(`Put ${count(p.out.pouches, "pouch", "pouches")} back in stock?`, () => api.deletePackedOut(p.out.id)) : undefined;
  const saved = () => { setForm(null); onChanged(); };
  const problem = error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>;

  const waiting = `${totals.leftPouches.toLocaleString("en-US")} pouches (${formatKg(totals.leftKg)})`;
  const nextText = mine.length === 0
    ? sentKg === 0
      ? "Nothing to pack yet. Kernels arrive here when a Borma trolley is weighed after and sent To Packing, or once peeled kernels are graded."
      : `${can.canFloor ? "Next: record the pouches packed in step 1. " : ""}The Borma has sent ${formatKg(sentKg)} to packing.`
    : totals.leftPouches > 0
      ? `${can.canFloor ? "Next: send the pouches out on their contract in step 2. " : ""}${waiting} in stock.`
      : "Every pouch packed so far has left.";

  return (
    <div className="space-y-4">
      <NextStep done={mine.length > 0 && totals.leftPouches <= 0}>{nextText}</NextStep>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock icon="call_received" label="From the Borma" value={formatKg(sentKg)} sub="Trolleys To Packing, weighed after" />
        <StatBlock icon="package_2" label="Packed" value={formatKg(totals.packedKg - totals.openedKg)} sub={totals.openedKg > 0 ? `Without ${formatKg(totals.openedKg)} opened again` : undefined} />
        <StatBlock icon="outbound" label="Dispatched" value={formatKg(totals.dispatchedKg)} sub={count(contracts.length, "contract")} />
        <StatBlock icon="inventory" label="In stock" value={formatKg(totals.leftKg)} sub={`${totals.leftPouches.toLocaleString("en-US")} pouches`} />
      </div>
      {overdrawn.length > 0 && (
        <p role="status" className="text-[13px] font-medium text-ambernut-700">
          More pouches sent out than were packed: {overdrawn.slice(0, 5).map((l) => `${productLabel(l.productCode)} in ${l.factoryBin}, packed ${formatDate(l.date)}`).join("; ")}{overdrawn.length > 5 ? ` and ${overdrawn.length - 5} more` : ""}. Check the pouches.
        </p>
      )}

      <StepCard n={1} title="Pack the pouches" status={mine.length === 0 ? "Nothing packed yet" : count(mine.length, "line")} active={can.canFloor && mine.length === 0} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">One line for each grade packed in a day: where its kernels came from, the production bin and the pouches. The kg is worked out from the pouch.</p>
          {can.canFloor && <Button icon="add" onClick={() => setForm("pack")}>Record pouches packed</Button>}
          {mine.length > 0 && <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={PACKED_COLUMNS} rows={[...mine].reverse()} keyFn={(l) => String(l.id)} onRowClick={(l) => show({ line: l.id })} />}
        </div>
      </StepCard>

      <StepCard n={2} title="Dispatch on a contract" status={contracts.length === 0 ? "Nothing dispatched yet" : count(contracts.length, "contract")} active={can.canFloor && totals.leftPouches > 0 && contracts.length === 0} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">Give the contract number, then tick the pouches that go. One contract can take several grades, and pouches of other runs.</p>
          {can.canFloor && <Button icon="outbound" disabled={!anyLeft} onClick={() => setForm("dispatch")}>Dispatch pouches</Button>}
          {contracts.length > 0 && <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={CONTRACT_COLUMNS} rows={contracts} keyFn={(c) => c.contractNo} onRowClick={(c) => show({ contract: c.contractNo })} />}
        </div>
      </StepCard>

      <StepCard n={3} title="Open pouches again" status={opened.length === 0 ? "Only when needed" : `${formatKg(totals.openedKg)} opened`} active={false} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">Only when pouches go back into the process, to be packed again or peeled by hand. They leave the stock without a contract; what is packed again is a new line in step 1, from Repacking.</p>
          {can.canFloor && <Button variant="secondary" icon="unarchive" disabled={!anyLeft} onClick={() => setForm("open")}>Open pouches again</Button>}
          {opened.length > 0 && <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={[WENT_COLUMN, ...FROM_COLUMNS, ...partColumns(putBack)]} rows={[...opened].reverse()} keyFn={(p) => String(p.out.id)} />}
          {!open && problem}
        </div>
      </StepCard>

      <StepCard n={4} title="Finished goods stock" status="Worked out by the app from steps 1 to 3" active={false} done={false}>
        <PackingStock runLines={mine} allLines={lines} />
      </StepCard>

      {form === "pack" && <Modal wide title="Record pouches packed" onClose={() => setForm(null)}><PackForm batchCode={batchCode} lots={data.lots} onSaved={saved} onClose={() => setForm(null)} /></Modal>}
      {(form === "dispatch" || form === "open") && (
        <Modal wide title={form === "dispatch" ? "Dispatch pouches" : "Open pouches again"} onClose={() => setForm(null)}>
          <SendOutForm batchCode={batchCode} lines={lines} opening={form === "open"} onSaved={saved} onClose={() => setForm(null)} />
        </Modal>
      )}
      {line && (
        <Modal wide title={`${productLabel(line.productCode)} · ${line.factoryBin}`} onClose={() => show(null)}>
          <div className="space-y-4">
            <p className="text-[13px] text-warmstone-800">
              Packed {formatDate(line.date)} by {line.createdBy} · {lotText(line)} · {line.pouches.toLocaleString("en-US")} pouches · {formatKg(lineFigures(line).packedKg)} · {lineFigures(line).left.toLocaleString("en-US")} in stock
            </p>
            {problem}
            {line.outs.length === 0
              ? <p className="text-[13px] text-warmstone-500">No pouch has left yet.</p>
              : <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={[WENT_COLUMN, ...partColumns(putBack)]} rows={line.outs.map((out) => ({ out, line }))} keyFn={(p) => String(p.out.id)} />}
            {can.canFloor && line.outs.length === 0 && (
              <div className="flex justify-end"><Button variant="danger" icon="delete" onClick={() => void remove("Remove this packed line?", () => api.deletePackedLine(line.id))}>Remove this line</Button></div>
            )}
          </div>
        </Modal>
      )}
      {contract && (
        <Modal wide title={`Contract ${contract.contractNo}`} onClose={() => show(null)}>
          <div className="space-y-4">
            <p className="text-[13px] text-warmstone-800">
              {contract.pouches.toLocaleString("en-US")} pouches · {formatKg(contract.kg)}{elsewhere > 0 ? ` from this run. Other runs gave ${elsewhere.toLocaleString("en-US")} more pouches.` : ""}
            </p>
            {problem}
            <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={[...FROM_COLUMNS, ...partColumns(putBack)]} rows={contract.parts} keyFn={(p) => String(p.out.id)} />
          </div>
        </Modal>
      )}
    </div>
  );
}
