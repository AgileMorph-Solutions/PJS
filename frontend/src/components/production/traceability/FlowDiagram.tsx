import { useState } from "react";
import { formatKg, formatTonnes } from "../batchUi";
import type { FlowKind, TraceFlow } from "@anagroci/contract/domain/traceability";

type Kind = FlowKind | "on";

/** One hue for what moves on; grey for what is taken out; amber waiting; red for kg recorded nowhere. */
const COLOR: Record<Kind, string> = {
  on: "var(--color-chart-primary)", out: "var(--color-chart-primary)", lost: "var(--color-warmstone-400)", waiting: "var(--color-ambernut-600)", missing: "var(--color-danger-700)",
};
const LEGEND: { kind: Kind; label: string }[] = [
  { kind: "on", label: "Moves to the next step" }, { kind: "lost", label: "Taken out" }, { kind: "waiting", label: "Still waiting" }, { kind: "missing", label: "Not accounted for" },
];

const WIDTH = 1160;
/** Above the bands: each step's name and kg. */
const TOP = 48;
/** The tallest step; every band is to its scale. */
const TALL = 210;
const NODE = 12;
const LABEL_SPACE = 142;
/** Room for a branch's two lines of text, however thin its band. */
const ROW = 40;

interface Part { key: string; label: string; kg: number; kind: Kind; stage: boolean }
interface Node extends Part { x: number; y: number; h: number }
interface Band { key: string; kind: Kind; x0: number; x1: number; y0: number; y1: number; h0: number; h1: number }

function layout(flow: TraceFlow) {
  const columns: Part[][] = flow.stages.map((s) => [{ key: s.key, label: s.label, kg: s.kg, kind: "on", stage: true }, ...s.branches.map((b) => ({ ...b, stage: false }))]);
  if (flow.out.length > 0) columns.push(flow.out.map((b) => ({ ...b, stage: false })));
  const step = columns.length > 1 ? (WIDTH - LABEL_SPACE - NODE) / (columns.length - 1) : 0;
  const scale = TALL / Math.max(...flow.stages.map((s) => s.kg), 1);

  const nodes: Node[] = [];
  const bands: Band[] = [];
  let bottom = TOP + ROW;
  let from: Node | undefined;
  columns.forEach((parts, i) => {
    let y = TOP;
    // Parts leave the step before from top to bottom, never from beyond its own height (two steps may disagree).
    let leaves = from?.y ?? 0;
    const placed = parts.map((p): Node => {
      const h = p.kg > 0 ? Math.max(p.kg * scale, 2) : 0;
      const n = { ...p, x: i * step, y, h };
      if (from && h > 0) {
        const end = from.y + from.h;
        const h0 = Math.max(Math.min(h, end - leaves), 1);
        bands.push({ key: p.key, kind: p.kind, x0: from.x + NODE, x1: n.x, y0: Math.min(leaves, end - h0), y1: y, h0, h1: h });
        leaves += h0;
      }
      bottom = Math.max(bottom, y + Math.max(h, ROW));
      y += p.stage ? h + 34 : Math.max(h, ROW) + 12;
      return n;
    });
    nodes.push(...placed);
    from = placed.find((n) => n.stage);
  });
  return { nodes, bands, height: bottom + 12 };
}

const bandPath = (b: Band) => {
  const m = (b.x0 + b.x1) / 2;
  return `M${b.x0},${b.y0} C${m},${b.y0} ${m},${b.y1} ${b.x1},${b.y1} L${b.x1},${b.y1 + b.h1} C${m},${b.y1 + b.h1} ${m},${b.y0 + b.h0} ${b.x0},${b.y0 + b.h0} Z`;
};

/** Keeps a name readable where a band passes behind it. */
const HALO = { stroke: "white", strokeWidth: 4, strokeLinejoin: "round", paintOrder: "stroke" } as const;

/**
 * The kg from step to step, each band as thick as its kg: the main band narrows as it goes, and what leaves it drops below with
 * its name. Point at a part to read its kg; StepsTable has the same figures as a table.
 */
export function FlowDiagram({ flow }: { flow: TraceFlow }) {
  const [on, setOn] = useState<string | null>(null);
  const { nodes, bands, height } = layout(flow);
  const base = flow.stages[0]?.kg ?? 0;
  const pct = (kg: number) => (base > 0 ? `${((kg / base) * 100).toFixed(1)} %` : "");
  const kinds = new Set(nodes.map((n) => n.kind));
  const picked = nodes.find((n) => n.key === on);
  const leave = () => setOn(null);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-4">
        {LEGEND.filter((l) => kinds.has(l.kind)).map((l) => (
          <span key={l.kind} className="inline-flex items-center gap-1.5 text-[12px] text-warmstone-700">
            <span aria-hidden="true" className="w-3 h-3 rounded-sm" style={{ background: COLOR[l.kind] }} />{l.label}
          </span>
        ))}
        <span className="ml-auto text-[12px] text-warmstone-500 tabular-nums">
          {picked ? <><b className="font-semibold text-warmstone-900">{picked.label}</b> · {formatKg(picked.kg)} · {pct(picked.kg)}</> : "Point at a part to see its kg"}
        </span>
      </div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${WIDTH} ${height}`} className="w-full min-w-[960px]" role="group" aria-label="Kg from step to step">
          {bands.map((b) => (
            <path key={b.key} d={bandPath(b)} fill={COLOR[b.kind]} fillOpacity={on === b.key ? 0.5 : on ? 0.14 : 0.26} onMouseEnter={() => setOn(b.key)} onMouseLeave={leave} />
          ))}
          {nodes.map((n) => {
            const textX = n.stage ? n.x : n.x + NODE + 8;
            const nameY = n.stage ? TOP - 27 : n.y + Math.max(n.h, 28) / 2 - 2;
            return (
              <g key={n.key} role="img" tabIndex={0} aria-label={`${n.label}: ${formatKg(n.kg)}, ${pct(n.kg)}`} onMouseEnter={() => setOn(n.key)} onMouseLeave={leave} onFocus={() => setOn(n.key)} onBlur={leave}>
                <rect x={n.x} y={n.stage ? 0 : n.y} width={LABEL_SPACE} height={n.stage ? TOP : ROW} fill="transparent" />
                <rect x={n.x} y={n.y} width={NODE} height={n.h} rx={Math.min(2, n.h / 2)} fill={COLOR[n.kind]} />
                <text x={textX} y={nameY} fontSize={12} fill="var(--color-warmstone-700)" {...HALO}>{n.label}</text>
                <text x={textX} y={nameY + 17} fontSize={n.stage ? 15 : 12} fontWeight={n.stage ? 700 : 600} fill="var(--color-warmstone-900)" {...HALO}>
                  {n.kg > 0 ? <>{formatTonnes(n.kg)}<tspan dx={6} fontSize={11} fontWeight={400} fill="var(--color-warmstone-500)">{pct(n.kg)}</tspan></> : "-"}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
