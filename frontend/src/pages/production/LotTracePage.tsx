import { Link, useParams } from "react-router-dom";
import { LotStatusPill } from "../../components/production/CookingSection";
import { FlowDiagram } from "../../components/production/traceability/FlowDiagram";
import { LotJourney } from "../../components/production/traceability/LotJourney";
import { Card, CardTitle } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { PageHeader } from "../../components/ui/PageHeader";
import { useTraceability } from "../../state/productionBatches";
import { traceFlow } from "@anagroci/contract/domain/traceability";

/** One Lot's story, opened from Traceability: where its kg went, then every step with its dates, silos, gates and checks. */
export function LotTracePage() {
  const { code } = useParams();
  const { data, error } = useTraceability();
  const lot = data?.lots.find((l) => l.code === code);
  const run = data?.runs.find((r) => r.code === lot?.runCode);
  return (
    <div className="space-y-5">
      <PageHeader
        kicker={<Link to="/production/traceability" className="hover:text-brand-700">Back to Traceability</Link>} title={`Lot ${code}`}
        lede={lot && `Production run ${run?.name ?? lot.runCode}${lot.factoryBin ? ` · production bin ${lot.factoryBin}` : ""}`} actions={lot && <LotStatusPill status={lot.status} />}
      />
      {error && <p role="alert" className="text-[13px] text-danger-700">{error}</p>}
      {!data && !error && <p className="text-[13px] text-warmstone-500">Loading…</p>}
      {data && !lot && <EmptyState title={`Lot ${code} is not at this factory`} hint="Go back to Traceability and pick a Lot." />}
      {data && lot && (
        <>
          {lot.cookedKg > 0 && (
            <Card>
              <div className="px-5 pt-4 pb-3 border-b border-warmstone-100"><CardTitle>Where this Lot went</CardTitle></div>
              <div className="px-5 pt-4 pb-5"><FlowDiagram flow={traceFlow([], [lot], data.packed.filter((p) => p.lotCode === lot.code))} /></div>
            </Card>
          )}
          <Card>
            <div className="px-5 pt-4 pb-3 border-b border-warmstone-100"><CardTitle>Step by step</CardTitle></div>
            <div className="p-5"><LotJourney lot={lot} raw={data.raw} packed={data.packed} /></div>
          </Card>
        </>
      )}
    </div>
  );
}
