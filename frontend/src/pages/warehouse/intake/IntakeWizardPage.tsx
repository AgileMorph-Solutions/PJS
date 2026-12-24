import { useNavigate, useParams, Navigate, Link } from "react-router-dom";
import { stages, stageById, rejectStage, RECEPTION_STEPS } from "../../../data/stages";
import { computeDerivedFields } from "../../../domain/receiptMath";
import { StageForm } from "../../../components/StageForm";
import { DecisionBranch } from "../../../components/DecisionBranch";
import { decisionBranchesFor, stageForSite } from "../../../domain/decisions";
import { productionReadinessGaps, productionReadinessNotice } from "@anagroci/contract/domain/productionBatch";
import { siteTypeOf } from "@anagroci/contract/domain/siteType";
import { useReceiptLinks, useTracking } from "../../../state/TrackingContext";
import { useSite } from "../../../state/SiteContext";
import { useMe } from "../../../state/AuthContext";
import { canSeeField } from "@anagroci/contract/data/roles";
import { hiddenOnRecord } from "@anagroci/contract/domain/transferReception";
import { originFieldProps } from "../../../components/receipt/originPicker";
import { warehouseFieldChoices } from "../../../components/receipt/warehousePicker";
import { arrivalFieldChoices } from "../../../components/receipt/arrivalPickers";
import { useFieldRules } from "../../../components/receipt/useFieldRules";
import { useFicheField } from "../../../state/useFicheField";
import { FICHE_STAGE } from "@anagroci/contract/domain/fiche";

const btnPrimary =
  "inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-[13px] font-bold transition-all shadow-sm disabled:opacity-40 disabled:pointer-events-none";
const btnSecondary =
  "inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-warmstone-200 text-warmstone-700 text-[13px] font-semibold hover:bg-warmstone-50 transition-all";
const btnDanger =
  "inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-danger-700 hover:bg-danger-800 text-white text-[13px] font-bold transition-all shadow-sm";

/** Guided "new RCN receipt" intake — one stage at a time, in order, scoped to a single receipt id.
 * The receipt detail page is the canonical record view; this is just a friendlier on-ramp for a
 * gate operator entering a brand-new truck arrival end to end. Lives under /:site/* so every
 * navigate() stays inside the section the receipt was created from (see
 * ReceiptsListPage.handleNewReceipt, which passes the site's own warehouseName to createReceipt). */
export function IntakeWizardPage() {
  const { id = "", stageId = "" } = useParams();
  const site = useSite();
  const navigate = useNavigate();
  const me = useMe();
  const { getReceipt, setStageField, setBranch, flushStage, masters } = useTracking();
  const receipt = getReceipt(id);
  const rules = useFieldRules(receipt, (s, label, value) => setStageField(id, s, label, value));
  // The Lot's drying rounds: "Ready for production" waits for what came back from drying, which the rounds record.
  const { links } = useReceiptLinks(stageId === "n-xferdec" ? id : undefined);

  const holdsFiche = stageId === FICHE_STAGE;
  // As on the truck's page: a duplicate fiche number is marked invalid and never saved.
  const ficheField = useFicheField(receipt?.id, receipt?.stageData[FICHE_STAGE]?.["FICHE"], holdsFiche, (rid, value) => setStageField(rid, FICHE_STAGE, "FICHE", value));

  const base = `/${site.slug}/receipts`;

  if (!receipt) return <Navigate to={base} replace />;

  if (stageId === "n-reject") {
    const values = receipt.stageData["n-reject"] ?? {};
    return (
      <div className="space-y-5">
        <div>
          <p className="text-[11px] font-bold text-warmstone-500 uppercase tracking-wider mb-1.5">
            New RCN receipt · {id} · Branch outcome
          </p>
          <h1 className="text-2xl font-bold text-warmstone-900 tracking-tight">{rejectStage.title}</h1>
        </div>
        <div className="bg-white border border-warmstone-200 rounded-2xl p-5 shadow-xs">
          <StageForm
            stage={rejectStage}
            values={values}
            onFieldChange={(fieldName, value) => setStageField(id, "n-reject", fieldName, value)}
            onFieldBlur={() => flushStage(id, "n-reject")}
          />
        </div>
        <div className="flex items-center justify-between">
          <button className={btnSecondary} onClick={() => navigate(`${base}/new/${id}/n-qfs`)}>
            <span className="material-symbols-outlined text-[16px]">arrow_back</span>
            Back to Quality analysis
          </button>
          <button className={btnDanger} onClick={() => navigate(`${base}/${id}`)}>
            Confirm rejection
            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </button>
        </div>
      </div>
    );
  }

  const siteType = siteTypeOf(masters.warehouses, masters.aliases, receipt.warehouse);
  const rawStage = stageById[stageId];
  if (!rawStage) return <Navigate to={`${base}/new/${id}/${stages[0].id}`} replace />;
  const stage = stageForSite(rawStage, siteType);
  const readinessGaps = stageId === "n-xferdec" && siteType === "CENTRAL" ? productionReadinessGaps(receipt, links?.dryingBatches) : [];

  const idx = stages.findIndex((s) => s.id === stageId);
  const prev = idx > 0 ? stages[idx - 1] : null;
  const next = idx >= 0 && idx < stages.length - 1 ? stages[idx + 1] : null;
  const branchOptions = decisionBranchesFor(stageId, siteType);
  const chosen = receipt.branches[stageId];
  const values = rules.valuesOf(stageId);
  const gate = rules.gateOf(stageId);
  // The next step opens only once this one is complete; the button says what is missing instead of opening a locked page.
  const nextGate = next && !(stageId === "n-qfs" && chosen === "fail") && stageId !== "n-xferdec" ? rules.gateOf(next.id) : undefined;
  // Calculated fields show what the readings so far add up to, before the server has saved them.
  const derived = computeDerivedFields(receipt.stageData)[stageId];
  const stepIndex = RECEPTION_STEPS.findIndex((st) => st.stageIds.includes(stageId));
  const stepLabel = stepIndex >= 0 ? `Step ${stepIndex + 1} of ${RECEPTION_STEPS.length} · ${RECEPTION_STEPS[stepIndex]!.title}` : "After reception";

  function handleNext() {
    if (stageId === "n-qfs" && chosen === "fail") {
      navigate(`${base}/new/${id}/n-reject`);
      return;
    }
    if (stageId === "n-xferdec") {
      navigate(`${base}/${id}`);
      return;
    }
    if (next) navigate(`${base}/new/${id}/${next.id}`);
  }

  const nextDisabled = (Boolean(branchOptions) && !chosen) || (nextGate !== undefined && !nextGate.open);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[11px] font-bold text-warmstone-500 uppercase tracking-wider mb-1.5">
          New RCN receipt · {id} · {stepLabel}
        </p>
        <h1 className="text-2xl font-bold text-warmstone-900 tracking-tight">{stage.title}</h1>
      </div>

      <div className="bg-white border border-warmstone-200 rounded-2xl p-5 shadow-xs">
        <StageForm
          stage={stage}
          values={holdsFiche ? { ...values, FICHE: ficheField.value } : values}
          errors={holdsFiche && ficheField.error ? { FICHE: ficheField.error } : undefined}
          derived={derived}
          warnings={{ ...originFieldProps(stageId, values, masters.origins).warnings, ...(holdsFiche && ficheField.warning ? { FICHE: ficheField.warning } : {}) }}
          choices={{ ...warehouseFieldChoices(stageId, masters.warehouses), ...arrivalFieldChoices(stageId, values, masters), ...originFieldProps(stageId, values, masters.origins).choices }}
          issues={rules.issuesOf(stageId)}
          lockedMessage={gate.open ? undefined : gate.message}
          onFieldChange={(fieldName, value) => (holdsFiche && fieldName === "FICHE" ? ficheField.change(value) : rules.change(stageId, fieldName, value))}
          onFieldBlur={() => void (holdsFiche ? ficheField.commit() : Promise.resolve()).then(() => flushStage(id, stageId))}
          hidden={[...stage.fields.filter((f) => !canSeeField(me.role, stageId, f.n)).map((f) => f.n), ...hiddenOnRecord({}, stageId)]}
        />
        {branchOptions && (
          <div className="mt-4">
            <DecisionBranch
              branches={branchOptions} chosen={chosen} onChoose={(b) => setBranch(id, stageId, b)}
              readOnly={!gate.open}
              unavailable={readinessGaps.length ? ["production"] : stageId === "n-qfs" && rules.passBlocked ? ["pass"] : undefined}
              notice={readinessGaps.length ? productionReadinessNotice(readinessGaps) : stageId === "n-qfs" && gate.open ? rules.passBlocked : undefined}
            />
          </div>
        )}
      </div>

      {nextGate && !nextGate.open && (
        <p role="status" className="flex items-start gap-2 rounded-xl border border-ambernut-200 bg-ambernut-50 px-3 py-2 text-[13px] text-ambernut-900">
          <span className="material-symbols-outlined text-[18px]">lock</span>
          {nextGate.message}
        </p>
      )}

      <div className="flex items-center justify-between">
        {prev ? (
          <button className={btnSecondary} onClick={() => navigate(`${base}/new/${id}/${prev.id}`)}>
            <span className="material-symbols-outlined text-[16px]">arrow_back</span>
            Back
          </button>
        ) : (
          <span />
        )}
        <button className={btnPrimary} onClick={handleNext} disabled={nextDisabled}>
          {stageId === "n-xferdec" ? "Finish - open record" : "Continue"}
          <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
        </button>
      </div>

      <p className="text-xs text-warmstone-400">
        <Link to={`${base}/${id}`} className="text-brand-700 hover:text-brand-800 font-medium">
          Open full record
        </Link>
      </p>
    </div>
  );
}
