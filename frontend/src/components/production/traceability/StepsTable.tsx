import { formatKg } from "../batchUi";
import { DataTable, type Column } from "../../ui/DataTable";
import type { FlowKind, TraceFlow } from "@anagroci/contract/domain/traceability";

interface Row { key: string; name: string; kg: number; pct: number | null; what: string; stage: boolean }
const WHAT: Record<FlowKind, string> = { lost: "Taken out", waiting: "Still waiting", out: "Finished kernels", missing: "Not accounted for" };

const COLUMNS: Column<Row>[] = [
  { label: "Step", render: (r) => (r.stage ? <b className="font-semibold">{r.name}</b> : <span className="pl-5">{r.name}</span>) },
  { label: "What it is", render: (r) => r.what },
  { label: "Kg", align: "right", nowrap: true, render: (r) => (r.stage ? <b className="font-semibold">{formatKg(r.kg)}</b> : formatKg(r.kg)) },
  { label: "Share of the start", align: "right", nowrap: true, render: (r) => (r.pct === null ? "-" : `${r.pct.toFixed(2)} %`) },
];

/** The flow diagram's figures to the kg, each step under what left before it. */
export function StepsTable({ flow }: { flow: TraceFlow }) {
  const base = flow.stages[0]?.kg ?? 0;
  const row = (key: string, name: string, kg: number, what: string, stage: boolean): Row => ({ key, name, kg, what, stage, pct: base > 0 ? (kg / base) * 100 : null });
  const rows = [
    ...flow.stages.flatMap((s) => [...s.branches.map((b) => row(b.key, b.label, b.kg, WHAT[b.kind], false)), row(s.key, s.label, s.kg, "Step", true)]),
    ...flow.out.map((b) => row(b.key, b.label, b.kg, WHAT[b.kind], false)),
  ];
  return <DataTable columns={COLUMNS} rows={rows} keyFn={(r) => r.key} />;
}
