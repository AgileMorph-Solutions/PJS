import type { ReactNode } from "react";
import { formatKg } from "../batchUi";
import { TallyPill } from "../BormaTally";
import { Pill } from "../../ui/Pill";
import { RawLoadsTable } from "./TraceTables";
import { COOLING_HOURS, type CoolingCheckState } from "@anagroci/contract/domain/cooking";
import { formatDate, formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { kernelsKg, traceRates, type TraceDay, type TraceLot, type TracePacked, type TraceRaw } from "@anagroci/contract/domain/traceability";

type State = "done" | "now" | "todo";
const DOT: Record<State, string> = {
  done: "bg-success-100 text-success-700 border-success-200", now: "bg-ambernut-100 text-ambernut-800 border-ambernut-200", todo: "bg-warmstone-100 text-warmstone-400 border-warmstone-200",
};

/** One step of the Lot's life, joined to the next by a line. */
function Step({ icon, title, when, state, last, children }: { icon: string; title: string; when?: string; state: State; last?: boolean; children: ReactNode }) {
  return (
    <li className="relative flex gap-4 pb-7 last:pb-0">
      {!last && <span aria-hidden="true" className="absolute left-5 top-10 bottom-0 w-px bg-warmstone-300" />}
      <span aria-hidden="true" className={`relative shrink-0 w-10 h-10 rounded-full border flex items-center justify-center ${DOT[state]}`}>
        <span className="material-symbols-outlined text-[20px]">{icon}</span>
      </span>
      <div className="min-w-0 flex-1 pt-2">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h3 className="text-[15px] font-bold text-warmstone-900">{title}</h3>
          {when && <span className="text-[12px] text-warmstone-500">{when}</span>}
          {state === "now" && <Pill tone="decision" label="In progress" />}
          {state === "todo" && <Pill tone="system" label="Not started" />}
        </div>
        {children}
      </div>
    </li>
  );
}

interface Fact { label: string; value: ReactNode }
function Facts({ items }: { items: Fact[] }) {
  return (
    <dl className="grid gap-3 grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
      {items.map((f) => (
        <div key={f.label} className="bg-warmstone-50 border border-warmstone-200 rounded-xl px-4 py-3">
          <dt className="text-[12px] text-warmstone-500 mb-0.5">{f.label}</dt>
          <dd className="text-[13px] font-semibold text-warmstone-900 tabular-nums">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const CHECK: Record<CoolingCheckState, { tone: string; label: string }> = {
  not_checked: { tone: "system", label: "Not checked yet" }, waiting: { tone: "decision", label: "Waiting for approval" }, ok: { tone: "entry", label: "OK" }, wait: { tone: "gap", label: "Not OK" },
};
const Check = ({ state }: { state: CoolingCheckState }) => <Pill tone={CHECK[state].tone} label={CHECK[state].label} />;

const daysText = (days: TraceDay[]) => (days.length === 0 ? undefined : days.length === 1 ? formatDate(days[0]!.date) : `${formatDate(days[0]!.date)} to ${formatDate(days.at(-1)!.date)}`);
const Muted = ({ children }: { children: ReactNode }) => <p className="text-[13px] text-warmstone-500">{children}</p>;
const pct = (n: number | null) => (n === null ? "-" : `${n.toFixed(2)} %`);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** A Lot from the loads its production bin was filled with to the pouches sent out, top to bottom. */
export function LotJourney({ lot, raw, packed }: { lot: TraceLot; raw: TraceRaw[]; packed: TracePacked[] }) {
  const s = lot.shelling;
  const b = lot.borma;
  const rates = traceRates([lot]);
  const lastCook = lot.cookDays.at(-1)?.date ?? lot.date;
  // A load weighed in after the Lot was cooked can't be in it.
  const from = raw.filter((r) => r.runCode === lot.runCode && r.factoryBin === lot.factoryBin && r.date <= lastCook);
  const left = r2(lot.cookedKg - lot.shelledKg);
  const silos = lot.coolingSilos.filter((c) => c.silo);
  const mine = packed.filter((p) => p.lotCode === lot.code);
  const sumKg = (rows: TracePacked[], kg: (p: TracePacked) => number) => r2(rows.reduce((n, p) => n + kg(p), 0));
  const mixedKg = sumKg(packed.filter((p) => p.lotCode === null && p.runCode === lot.runCode && p.factoryBin === lot.factoryBin), (p) => p.packedKg);
  const products = [...new Set(mine.map((p) => p.product))];
  const contracts = [...new Set(mine.flatMap((p) => p.contracts))];
  const inStock = sumKg(mine, (p) => p.leftKg);

  const cooked: Fact[] = [{ label: "Total cooked", value: formatKg(lot.cookedKg) }, ...lot.sizes.map((z) => ({ label: `Size ${z.size}`, value: formatKg(z.kg) }))];
  const cooled: Fact[] = [
    { label: `Check after ${COOLING_HOURS} h (QC-4)`, value: <Check state={lot.coolingCheck} /> },
    ...silos.map((c) => {
      const gates = c.gates.map((g) => g.gate).filter(Boolean);
      return { label: `Cooling silo ${c.silo}${gates.length > 0 ? ` · gate ${gates.join(", ")}` : ""}`, value: formatKg(c.kg) };
    }),
  ];
  const shelled: Fact[] = [
    { label: "Shelled", value: formatKg(lot.shelledKg) },
    ...(left > 1 ? [{ label: "Not shelled yet", value: formatKg(left) }] : []),
    { label: "Wholes", value: formatKg(s.wholesKg) }, { label: "Pieces", value: formatKg(s.piecesKg) }, { label: "Rejection and oil", value: formatKg(r2(s.rejectionKg + s.oilKg)) },
    { label: "Black rejection", value: formatKg(s.blackRejectionKg) }, { label: "Shell and shell dust", value: formatKg(r2(s.shellKg + s.shellDustKg)) }, { label: "Kernel yield", value: pct(rates.kernelYieldPct) },
  ];
  const dried: Fact[] = [
    { label: "Out of Shelling", value: formatKg(kernelsKg(s)) },
    { label: `Into the Borma · ${b.trolleys} trolley${b.trolleys === 1 ? "" : "s"}`, value: formatKg(b.intoKg) },
    { label: "Shelling to Borma", value: <TallyPill state={lot.tally} /> },
    ...(b.inOvenKg > 0 ? [{ label: "In the Borma now", value: formatKg(b.inOvenKg) }] : []),
    { label: "After the Borma", value: formatKg(b.afterKg) }, { label: "Dry loss", value: `${formatKg(b.lossKg)} · ${pct(rates.dryLossPct)}` },
    { label: "To packing", value: formatKg(b.toPackingKg) }, { label: "To peeling", value: formatKg(b.toPeelingKg) }, { label: "Check after the Borma (QC-8)", value: <Check state={lot.bormaCheck} /> },
  ];

  return (
    <ol>
      <Step icon="local_shipping" title={lot.factoryBin ? `Raw cashew from production bin ${lot.factoryBin}` : "Raw cashew"} state="done">
        {lot.factoryBin === null ? <Muted>No production bin is recorded on this Lot.</Muted> : (
          <>
            <p className="text-[13px] text-warmstone-800 mb-3">Every load weighed into this bin up to the day the Lot was cooked. They are mixed in the silos, so a Lot traces back to all of them, not to one.</p>
            <RawLoadsTable rows={from} />
          </>
        )}
      </Step>
      <Step icon="skillet" title="Cooked" when={daysText(lot.cookDays)} state={lot.status === "cooking" ? "now" : "done"}>
        {lot.cookedKg > 0 ? <Facts items={cooked} /> : <Muted>No cooker load recorded yet.</Muted>}
      </Step>
      <Step icon="ac_unit" title="Cooled" when={lot.coolingAt ? `from ${formatDateTime(lot.coolingAt)}` : undefined} state={lot.status === "cooking" ? "todo" : lot.status === "cooling" ? "now" : "done"}>
        {silos.length > 0 ? <Facts items={cooled} /> : <Muted>No cooling silo recorded.</Muted>}
      </Step>
      <Step icon="construction" title="Shelled" when={daysText(lot.shellDays)} state={lot.shelledKg === 0 ? "todo" : left > 1 ? "now" : "done"}>
        {lot.shelledKg > 0 ? <Facts items={shelled} /> : <Muted>Nothing of this Lot is shelled yet.</Muted>}
      </Step>
      <Step icon="mode_heat" title="Dried in the Borma" when={daysText(lot.driedDays)} state={b.trolleys === 0 ? "todo" : lot.status === "dried" ? "done" : "now"}>
        {lot.tallyNote && <p className="mb-3 text-[13px] font-medium text-ambernut-700">{lot.tallyNote}</p>}
        {b.trolleys > 0 ? <Facts items={dried} /> : <Muted>No trolley of this Lot has gone into the Borma yet.</Muted>}
      </Step>
      <Step icon="package_2" title="Packed and dispatched" when={daysText([...new Set(mine.map((p) => p.date))].sort().map((date) => ({ date, kg: 0 })))} state={mine.length === 0 ? "todo" : inStock > 0 ? "now" : "done"} last>
        {mine.length > 0 ? (
          <Facts
            items={[
              ...products.map((p) => ({ label: `Packed · ${p}`, value: formatKg(sumKg(mine.filter((x) => x.product === p), (x) => x.packedKg)) })),
              { label: "Dispatched", value: formatKg(sumKg(mine, (p) => p.dispatchedKg)) }, { label: "In stock", value: formatKg(inStock) },
              ...(contracts.length > 0 ? [{ label: `Contract${contracts.length === 1 ? "" : "s"}`, value: contracts.join(", ") }] : []),
            ]}
          />
        ) : <Muted>No pouch is recorded for this Lot alone.</Muted>}
        {mixedKg > 0 && <p className="mt-3 text-[13px] text-warmstone-800">Another {formatKg(mixedKg)} was packed from production bin {lot.factoryBin} with its Lots mixed, and may hold kernels of this Lot.</p>}
      </Step>
    </ol>
  );
}
