import { useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { formatTonnes } from "../../components/production/batchUi";
import { FlowDiagram } from "../../components/production/traceability/FlowDiagram";
import { StepsTable } from "../../components/production/traceability/StepsTable";
import { KgBars, RateCharts, TimelineCharts } from "../../components/production/traceability/TraceCharts";
import { TraceBinsTable, TraceLotsTable, tracePath } from "../../components/production/traceability/TraceTables";
import { Button } from "../../components/ui/Button";
import { Card, CardTitle } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilterBar } from "../../components/ui/FilterBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { StatBlock } from "../../components/ui/StatBlock";
import { ProductionFactorySwitcher } from "../../state/productionFactory";
import { useTraceability } from "../../state/productionBatches";
import { GRADING_GROUPS } from "@anagroci/contract/domain/machinePeeling";
import { traceBins, traceFlow, traceIssues, tracePeelingTotal, traceRates, type FlowStageKey, type TracePeeling, type TraceabilityData } from "@anagroci/contract/domain/traceability";

const ICON: Record<FlowStageKey, string> = { raw: "local_shipping", cooked: "skillet", shelled: "construction", into_borma: "mode_heat", dried: "check_circle", packed: "package_2", dispatched: "outbound" };

function Section({ title, hint, action, children }: { title: string; hint: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <div className="px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-3 border-b border-warmstone-100">
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          <p className="text-[12px] text-warmstone-500 mt-0.5">{hint}</p>
        </div>
        {action}
      </div>
      <div className="px-5 pt-4 pb-5">{children}</div>
    </Card>
  );
}

/**
 * The whole of production on one page, from the client's Traceability Document 2026: what came in, what each step made of it and
 * where the rest went. View only: every figure is one the steps recorded. A Lot opens its own story (LotTracePage).
 */
export function TraceabilityPage() {
  const { data, error } = useTraceability();
  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Production" title="Traceability" actions={<ProductionFactorySwitcher />}
        lede="Follow the cashew from the raw nuts that came in to the pouches sent out: how much reached each step, and where the rest went."
      />
      {error && <p role="alert" className="text-[13px] text-danger-700">{error}</p>}
      {!data && !error && <p className="text-[13px] text-warmstone-500">Loading…</p>}
      {data && <Overview data={data} />}
    </div>
  );
}

function Overview({ data }: { data: TraceabilityData }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const run = params.get("run") ?? "";
  const bin = params.get("bin") ?? "";
  // Kept in the address, so a filtered view can be shared.
  const filterBy = (next: { run: string; bin: string }) => setParams(Object.entries(next).filter(([, v]) => v), { replace: true });

  const inRun = <T extends { runCode: string }>(rows: T[]) => rows.filter((r) => !run || r.runCode === run);
  const inBin = <T extends { factoryBin: string | null }>(rows: T[]) => rows.filter((r) => !bin || r.factoryBin === bin);
  const raw = inBin(inRun(data.raw));
  const lots = inBin(inRun(data.lots));
  const packed = inBin(inRun(data.packed));
  const bins = traceBins(inRun(data.raw), inRun(data.lots), inRun(data.packed));
  const peeling = bin ? null : tracePeelingTotal(inRun(data.peeling));
  const flow = traceFlow(raw, lots, packed, peeling);
  const issues = traceIssues(raw, lots, packed);
  const { wholesPct } = traceRates(lots);
  const first = flow.stages[0]!;

  return (
    <>
      <FilterBar>
        <div className="w-full sm:w-64">
          <SearchSelect
            id="trace-run" aria-label="Production run" placeholder="Every production run" value={run}
            options={data.runs.map((r) => ({ value: r.code, label: r.name ?? r.code }))} onChange={(v) => filterBy({ run: v, bin: "" })}
          />
        </div>
        <div className="w-full sm:w-64">
          <SearchSelect id="trace-bin" aria-label="Production bin" placeholder="Every production bin" value={bin} options={bins.flatMap((b) => b.factoryBin ?? [])} onChange={(v) => filterBy({ run, bin: v })} />
        </div>
        <div className="w-full sm:w-64 sm:ml-auto">
          <SearchSelect id="trace-lot" aria-label="Trace a Lot" placeholder="Trace a Lot…" value="" options={[...data.lots].reverse().map((l) => l.code)} onChange={(v) => v && navigate(tracePath(v))} />
        </div>
      </FilterBar>

      {flow.stages.every((s) => s.kg === 0) ? <EmptyState title="Nothing to trace yet" hint="The page fills in once a load is weighed in or a Lot is cooked." /> : (
        <>
          <div className={`grid gap-3 grid-cols-2 ${flow.stages.length > 5 ? "lg:grid-cols-4" : "lg:grid-cols-5"}`}>
            {flow.stages.map((s) => (
              <StatBlock
                key={s.key} icon={ICON[s.key]} label={s.label} value={formatTonnes(s.kg)}
                sub={s === first ? `${lots.length} Lot${lots.length === 1 ? "" : "s"}` : first.kg > 0 ? `${((s.kg / first.kg) * 100).toFixed(1)} % of the ${first.key === "raw" ? "raw cashew" : "RCN cooked"}` : undefined}
              />
            ))}
          </div>

          <FlowCard flow={flow} />

          {issues.length > 0 && (
            <Section title="Figures to check" hint="These steps don't agree yet. Every figure is shown as it was recorded.">
              <ul className="space-y-3">
                {issues.map((i) => (
                  <li key={i.title} className="flex gap-2.5 text-[13px]">
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-ambernut-700">warning</span>
                    <span className="text-warmstone-800"><b className="font-semibold text-warmstone-900">{i.title}.</b> {i.detail}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="Production over time" hint="What each step handled. Point at a column for its kg."><TimelineCharts lots={lots} /></Section>

          <Section
            title="Yield and loss" hint="Each Lot against the average (dashed), oldest first."
            action={wholesPct !== null && <p className="text-[13px] text-warmstone-800">Wholes in the good kernels: <b className="font-semibold tabular-nums">{wholesPct.toFixed(2)} %</b></p>}
          >
            <RateCharts lots={lots} />
          </Section>

          {!bin && <Section title="Each production bin" hint="Newest first. Open a line for its other figures."><TraceBinsTable rows={bins} /></Section>}
          {peeling && <PeelingCard peeling={peeling} />}
          <Section title="Each Lot" hint="Newest first. Open a Lot to follow it from its loads to its dried kernels."><TraceLotsTable lots={lots} /></Section>
        </>
      )}
    </>
  );
}

function FlowCard({ flow }: { flow: ReturnType<typeof traceFlow> }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Section
      title="Where the cashew went" hint="Read it left to right. Each band is as thick as its kg; what drops below left the process or is still waiting."
      action={<Button variant="secondary" icon={asTable ? "account_tree" : "table_rows"} onClick={() => setAsTable(!asTable)}>{asTable ? "Show the diagram" : "Show the table"}</Button>}
    >
      {asTable ? <StepsTable flow={flow} /> : <FlowDiagram flow={flow} />}
    </Section>
  );
}

function PeelingCard({ peeling }: { peeling: Omit<TracePeeling, "runCode"> }) {
  return (
    <Section title="Peeling and grading" hint="Recorded per day for a production run, not per Lot or production bin.">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        <StatBlock icon="input" label="Into the peeler" value={formatTonnes(peeling.machineInputKg)} sub={`${peeling.days} day${peeling.days === 1 ? "" : "s"}`} />
        <StatBlock icon="delete_sweep" label="Husk" value={formatTonnes(peeling.huskKg)} sub={peeling.machineInputKg > 0 ? `${((peeling.huskKg / peeling.machineInputKg) * 100).toFixed(1)} % of the input` : undefined} />
        <StatBlock icon="category" label="Graded" value={formatTonnes(peeling.gradedKg)} />
        <StatBlock icon="hourglass_top" label="Not graded yet" value={formatTonnes(peeling.wipKg)} />
        <StatBlock icon="front_hand" label="Peeled by hand" value={formatTonnes(peeling.manualKg)} />
      </div>
      {peeling.gradedKg > 0 && (
        <div className="mt-5">
          <h4 className="text-[13px] font-bold text-warmstone-900 mb-3">What the grading gave</h4>
          <KgBars rows={GRADING_GROUPS.map((g) => ({ label: g.label, kg: peeling.groups[g.id] })).filter((g) => g.kg > 0)} />
        </div>
      )}
    </Section>
  );
}
