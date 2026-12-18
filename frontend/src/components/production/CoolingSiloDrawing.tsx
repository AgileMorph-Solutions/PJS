import { formatKg } from "./batchUi";
import { COOLING_GATES } from "@anagroci/contract/domain/lotEntries";
import type { LotCoolingSilo } from "@anagroci/contract/domain/cooking";

const loadsText = (n: number) => `${n} load${n === 1 ? "" : "s"}`;

/** Where each gate sits on the drawing's roof, left to right. */
const GATE_X: Record<string, number> = { "1": 60, "2": 100, "3": 140 };

/**
 * One cooling silo as a drawing: its 3 gates on top, an arrow into each gate the Lot's loads went in by (file 17's Gate No),
 * and under it the kg and loads by gate. No fill level is drawn: nothing records a silo's capacity.
 */
function SiloDrawing({ silo }: { silo: LotCoolingSilo }) {
  const used = new Set(silo.gates.map((g) => g.gate).filter((g) => GATE_X[g]));
  const label = used.size
    ? `Cooling silo ${silo.silo}: loads went in by gate ${[...used].join(" and ")}`
    : `Cooling silo ${silo.silo}: no gate recorded yet`;
  return (
    <svg viewBox="0 0 200 230" role="img" aria-label={label} className="w-full max-w-40 mx-auto">
      {/* Body, cone and outlet. */}
      <rect x="30" y="70" width="140" height="100" rx="6" className="fill-warmstone-50 stroke-warmstone-400" strokeWidth="2" />
      <polygon points="30,168 170,168 112,212 88,212" className="fill-warmstone-50 stroke-warmstone-400" strokeWidth="2" strokeLinejoin="round" />
      <rect x="88" y="212" width="24" height="10" rx="2" className="fill-warmstone-200 stroke-warmstone-400" strokeWidth="2" />
      {COOLING_GATES.map((g) => {
        const x = GATE_X[g]!;
        const on = used.has(g);
        return (
          <g key={g}>
            {on && (
              <>
                <line x1={x} y1="6" x2={x} y2="48" className="stroke-brand-700" strokeWidth="4" strokeLinecap="round" />
                <polygon points={`${x - 9},44 ${x + 9},44 ${x},58`} className="fill-brand-700" />
              </>
            )}
            <rect x={x - 14} y="60" width="28" height="12" rx="2" strokeWidth="2"
              className={on ? "fill-brand-100 stroke-brand-700" : "fill-warmstone-100 stroke-warmstone-300"} />
            <text x={x} y="92" textAnchor="middle" className={`text-[13px] font-bold ${on ? "fill-brand-700" : "fill-warmstone-400"}`}>{g}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** A Lot's cooling silos, each drawn with the gates its cooker loads went in by. */
export function CoolingSiloDrawings({ silos }: { silos: LotCoolingSilo[] }) {
  return (
    <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {silos.map((s) => (
        <li key={s.silo} className="rounded-xl border border-warmstone-200 bg-white p-3">
          <div className="flex items-baseline justify-between gap-2">
            <h4 className="text-[13px] font-bold text-warmstone-900">{s.silo ? `Silo ${s.silo}` : "No silo given"}</h4>
            <span className="text-[12px] text-warmstone-500 tabular-nums">{loadsText(s.loads)}</span>
          </div>
          <p className="text-[13px] font-medium text-warmstone-900 tabular-nums">{formatKg(s.kg)}</p>
          <SiloDrawing silo={s} />
          <ul className="mt-2 space-y-0.5 text-[12px] tabular-nums">
            {s.gates.map((g) => (
              <li key={g.gate} className={g.gate ? "text-warmstone-800" : "text-ambernut-700"}>
                {g.gate ? <><b>Gate {g.gate}</b> · </> : "No gate yet · "}{loadsText(g.loads)} · {formatKg(g.kg)}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
