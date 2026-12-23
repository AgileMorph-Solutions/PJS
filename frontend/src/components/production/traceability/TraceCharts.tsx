import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatKg, formatTonnes } from "../batchUi";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { traceRates, traceTimeline, type TraceLot, type TracePeriod } from "@anagroci/contract/domain/traceability";

const TICK = { fontSize: 11, fill: "var(--color-warmstone-500)" };
const GRID = "var(--color-warmstone-200)";
const AXIS = { stroke: "var(--color-warmstone-300)" };
const FILL = "var(--color-chart-primary)";
/** "11/12": the day and month of a date, for an axis. */
const dayMonth = (iso: string) => formatDate(iso).split("/").slice(0, 2).join("/");

/** Recharts passes the point under the pointer; `text` says it in words. */
function Tip<T>({ active, payload, text }: { active?: boolean; payload?: { payload: T }[]; text: (point: T) => { value: string; label: string } }) {
  if (!active || !payload?.length) return null;
  const t = text(payload[0]!.payload);
  return (
    <div className="bg-white border border-warmstone-200 rounded-lg px-3 py-2 shadow-sm">
      <div className="text-[15px] font-bold text-warmstone-900 tabular-nums">{t.value}</div>
      <div className="text-[12px] text-warmstone-500">{t.label}</div>
    </div>
  );
}

function ChartTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <figcaption className="flex items-baseline justify-between gap-2 mb-2">
      <span className="text-[13px] font-bold text-warmstone-900">{title}</span>
      <span className="text-[12px] text-warmstone-500">{hint}</span>
    </figcaption>
  );
}

const SERIES = [
  { key: "cookedKg", title: "Cooked" }, { key: "shelledKg", title: "Shelled" }, { key: "driedKg", title: "Dried in the Borma" },
] as const satisfies readonly { key: keyof TracePeriod; title: string }[];

/** Three small charts, not one: dried kernels are a quarter of the RCN cooked, and would lie flat on the same axis. */
export function TimelineCharts({ lots }: { lots: TraceLot[] }) {
  const { by, periods } = traceTimeline(lots);
  if (periods.length === 0) return <p className="text-[13px] text-warmstone-500">Nothing is cooked yet.</p>;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {SERIES.map((s) => (
        <figure key={s.key} className="min-w-0">
          <ChartTitle title={s.title} hint={`tonnes a ${by}`} />
          <ResponsiveContainer width="100%" height={190}>
            <BarChart data={periods} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="start" tickFormatter={dayMonth} tick={TICK} tickLine={false} axisLine={AXIS} minTickGap={18} />
              <YAxis tickFormatter={(v: number) => (v / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} tick={TICK} tickLine={false} axisLine={false} width={42} />
              <Tooltip
                cursor={{ fill: "var(--color-warmstone-100)" }}
                content={<Tip text={(p: TracePeriod) => ({ value: formatKg(p[s.key]), label: `${s.title} · ${by === "week" ? "week from " : ""}${formatDate(p.start)}` })} />}
              />
              <Bar dataKey={s.key} fill={FILL} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </figure>
      ))}
    </div>
  );
}

interface LotPoint { code: string; kernelYieldPct: number | null; dryLossPct: number | null }
const RATES = [
  { key: "kernelYieldPct", title: "Kernel yield by Lot", hint: "wholes and pieces out of the RCN shelled", empty: "No Lot is shelled yet." },
  { key: "dryLossPct", title: "Dry loss by Lot", hint: "weight lost in the Borma", empty: "No trolley is weighed after the Borma yet." },
] as const;

/** Each Lot against the average, so one out of line stands out. */
export function RateCharts({ lots }: { lots: TraceLot[] }) {
  const average = traceRates(lots);
  const points: LotPoint[] = lots.map((l) => ({ code: l.code, ...traceRates([l]) }));
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {RATES.map((r) => {
        const data = points.filter((p) => p[r.key] !== null);
        const avg = average[r.key];
        return (
          <figure key={r.key} className="min-w-0">
            <ChartTitle title={r.title} hint={avg === null ? r.hint : `${r.hint} · average ${avg.toFixed(2)} %`} />
            {data.length === 0 || avg === null ? <p className="text-[13px] text-warmstone-500">{r.empty}</p> : (
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="code" tick={TICK} tickLine={false} axisLine={AXIS} minTickGap={24} padding={{ left: 12, right: 12 }} />
                  <YAxis tickFormatter={(v: number) => `${Math.round(v * 10) / 10} %`} tick={TICK} tickLine={false} axisLine={false} width={58} domain={["auto", "auto"]} />
                  <Tooltip cursor={AXIS} content={<Tip text={(p: LotPoint) => ({ value: `${p[r.key]!.toFixed(2)} %`, label: `Lot ${p.code} · average ${avg.toFixed(2)} %` })} />} />
                  <ReferenceLine y={avg} stroke="var(--color-warmstone-500)" strokeWidth={1.5} strokeDasharray="6 4" ifOverflow="extendDomain" />
                  <Line dataKey={r.key} stroke={FILL} strokeWidth={2} dot={data.length <= 40 ? { r: 4, fill: FILL, stroke: "white", strokeWidth: 2 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </figure>
        );
      })}
    </div>
  );
}

/** Bars side by side on one scale: a name, its bar, its kg. */
export function KgBars({ rows }: { rows: { label: string; kg: number }[] }) {
  const max = Math.max(...rows.map((r) => r.kg), 1);
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,220px)_1fr_auto] items-center gap-3 text-[13px]" title={`${r.label}: ${formatKg(r.kg)}`}>
          <span className="text-warmstone-700 truncate">{r.label}</span>
          <span className="h-4"><span className="block h-full rounded-r" style={{ width: `${(r.kg / max) * 100}%`, background: FILL }} /></span>
          <span className="tabular-nums font-medium text-warmstone-900">{formatTonnes(r.kg)}</span>
        </li>
      ))}
    </ul>
  );
}
