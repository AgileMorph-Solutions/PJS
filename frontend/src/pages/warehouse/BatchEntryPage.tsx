import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/ui/PageHeader";
import { useTracking, useDeliveryPlans } from "../../state/TrackingContext";
import { useSite } from "../../state/SiteContext";
import { api } from "../../repository/api";
import { normalizeSupplierName } from "@anagroci/contract/domain/supplierCode";
import { isOpenPlan, supplierOpenPlans } from "@anagroci/contract/domain/deliveryPlan";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { BATCH_TRUCK_COLUMNS, BATCH_REQUIRED_LABEL, BATCH_MAX_ROWS, type BatchTruckRow } from "../../data/batchEntry";
import { todayIso } from "@anagroci/contract/domain/dateFormat";
import { DateInput } from "../../components/ui/DateInput";
import { isUnlistedOrigin } from "@anagroci/contract/domain/origin";
import { UNLISTED_ORIGIN } from "../../components/receipt/originPicker";
import { checkValue, isNoFutureDate } from "@anagroci/contract/domain/fieldRules";
import { fieldChoices } from "@anagroci/contract/data/fieldChoices";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { Input, inputClass } from "../../components/ui/Input";
import { Button, buttonClass } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";

/** A truck's values, keyed by the stage field label (so it maps straight onto the API payload). */
type Values = Record<string, string>;
interface Row { key: number; v: Values }

/** Grid layout. Supplier is one picker that fills both SUPPLIERS NAME and LBA CODE, so the two can
 * never disagree; every other column is one stage field, looked up by its label. */
const SUPPLIER = "SUPPLIER";
/** Which delivery plan the truck is for. Not a stage field: it travels beside the rows (see save()). */
const PLAN = "DELIVERY PLAN";
/** Set when the person chose "No plan · unplanned truck" themselves, so a plan made later isn't linked over it. Never sent. */
const UNPLANNED = "UNPLANNED";
/** The origin a delivery plan filled in, so changing the plan can take it back out. Never sent. */
const PLAN_ORIGIN = "PLAN_ORIGIN";

/**
 * The row with `plan` as its delivery plan (or none). The plan's origin comes along — but only into an origin the
 * person hasn't typed: an origin that came from the previous plan is replaced (or cleared when there is no plan now),
 * one they typed themselves is left alone.
 */
function withPlan(v: Values, plan: { id: string; expectedOrigin: string | null } | undefined): Values {
  const origin = (v["ORIGIN"] ?? "").trim();
  const typed = origin !== "" && origin !== (v[PLAN_ORIGIN] ?? "");
  const fromPlan = plan?.expectedOrigin ?? "";
  return {
    ...v,
    [PLAN]: plan?.id ?? "",
    ORIGIN: typed ? v["ORIGIN"]! : fromPlan,
    [PLAN_ORIGIN]: typed ? "" : fromPlan,
  };
}
const COLUMNS: { key: string; label: string }[] = [
  { key: "DATE OF ARRIVAL", label: "Date of arrival" },
  { key: BATCH_REQUIRED_LABEL, label: "Vehicle no." },
  { key: SUPPLIER, label: "Supplier" },
  { key: PLAN, label: "Delivery plan" },
  { key: "CREDIT/CASH", label: "Credit / cash" },
  { key: "ORIGIN", label: "Origin" },
  { key: "REMARKS", label: "Remarks" },
];

/**
 * One truck per block, laid out by the screen: its fields under their labels, one to four across, until the screen is wide enough
 * for every truck to be one line under shared headings. The wide layout has a minimum width per column and starts only where
 * those fit beside the menu: as a table the columns shrank with the screen instead, until a picked supplier was hidden behind the
 * box's own buttons (24 Dec 2026, user). The markup is the same at every size, so nothing typed is lost when a tablet is turned.
 */
const WIDE_ROW =
  "min-[1680px]:grid min-[1680px]:items-start min-[1680px]:gap-x-2 min-[1680px]:gap-y-0 min-[1680px]:grid-cols-[1.5rem_9rem_8.5rem_minmax(13rem,1.4fr)_minmax(13rem,1.4fr)_8rem_minmax(9.5rem,1fr)_minmax(9rem,1fr)_4.5rem]";
/** The id of one box, tying its label to it. */
const boxId = (key: number, col: string) => `batch-${key}-${col.toLowerCase().replace(/[^a-z]+/g, "-")}`;

const today = todayIso;

/** The step each grid column's field lives in, so a typed value gets the same warning as on the truck's page. */
const STAGE_OF = new Map(BATCH_TRUCK_COLUMNS.map((c) => [c.label, c.stageId]));
/** A warning for a typed cell, or nothing. Only warns: the row still saves. */
const cellWarning = (col: string, value: string | undefined) => {
  const stageId = STAGE_OF.get(col);
  return stageId ? checkValue(stageId, col, value)?.message : undefined;
};
const Warn = ({ text }: { text?: string }) => (text ? <span className="block mt-1 text-[12px] font-semibold text-ambernut-700">{text}</span> : null);
const INITIAL_ROWS = 5;

let nextKey = 1;
const newRow = (date: string): Row => ({ key: nextKey++, v: { "DATE OF ARRIVAL": date } });

/** Only the date is pre-filled, so a row counts as untouched until something else is typed. */
const isBlank = (v: Values) => Object.entries(v).every(([k, val]) => k === "DATE OF ARRIVAL" || !val.trim());

function toPayload(v: Values): BatchTruckRow {
  const row: BatchTruckRow = {};
  for (const { stageId, label } of BATCH_TRUCK_COLUMNS) {
    const val = (v[label] ?? "").trim();
    if (val) (row[stageId] ??= {})[label] = val;
  }
  return row;
}

/**
 * Warehouse Incharge: open several trucks at once. One entry per truck (the fields known at the gate),
 * one Save creates every receipt — all or nothing. Anything further (weights, lot, bin, …) is filled
 * on each receipt afterwards, exactly as for a truck opened one at a time.
 */
export function BatchEntryPage() {
  const site = useSite();
  const { masters, refresh } = useTracking();
  const { plans, refetch: refetchPlans } = useDeliveryPlans(site.warehouseName);
  // A truck can be linked to a plan that is still expecting trucks. Trucks with no plan are fine too (unplanned).
  const openPlans = plans.filter(isOpenPlan);
  // "Create a delivery plan" opens in another tab, so the rows typed here stay; coming back reads the plans again.
  useEffect(() => {
    const onFocus = () => void refetchPlans();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetchPlans]);
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: INITIAL_ROWS }, () => newRow(today())));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string[] | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // A row whose supplier had no plan picks up the one just created — unless the person chose "unplanned" themselves.
  useEffect(() => {
    setRows((prev) => {
      let changed = false;
      const next = prev.map((r) => {
        const code = r.v["LBA CODE"];
        if (!code || r.v[PLAN] || r.v[UNPLANNED] === "1") return r;
        const latest = supplierOpenPlans(openPlans, code)[0];
        if (!latest) return r;
        changed = true;
        return { ...r, v: withPlan(r.v, latest) };
      });
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans]);

  const filled = rows.filter((r) => !isBlank(r.v));
  const missingVehicle = filled.filter((r) => !(r.v[BATCH_REQUIRED_LABEL] ?? "").trim());
  const tooMany = filled.length > BATCH_MAX_ROWS;
  const canSave = filled.length > 0 && missingVehicle.length === 0 && !tooMany && !saving;

  function setValue(key: number, col: string, value: string) {
    setRows((prev) => prev.map((r) => {
      if (r.key !== key) return r;
      // Picking a supplier sets both stage fields, and links the truck to that supplier's latest open delivery plan —
      // the plan already names the supplier, so it is the one the truck most likely came under. A plan already picked
      // for this same supplier is kept; with no open plan the truck goes in unplanned (the row says so).
      if (col === SUPPLIER) {
        const s = masters.suppliers.find((x) => x.code === value);
        const current = openPlans.find((p) => p.id === r.v[PLAN]);
        const keep = current && s && current.supplierCode === s.code;
        const latest = s ? supplierOpenPlans(openPlans, s.code)[0] : undefined;
        const v = { ...r.v, "LBA CODE": s?.code ?? "", "SUPPLIERS NAME": s?.name ?? "", [UNPLANNED]: "" };
        return { ...r, v: keep ? v : withPlan(v, latest) };
      }
      // Picking a plan brings along what it already knows (its supplier and origin) so they aren't typed again; the
      // person still sees them in the row and can change them before saving. Choosing no plan takes a plan's origin out.
      if (col === PLAN) {
        const plan = openPlans.find((p) => p.id === value);
        const s = plan?.supplierCode ? masters.suppliers.find((x) => x.code === plan.supplierCode) : undefined;
        const v = { ...r.v, [UNPLANNED]: value || !r.v["LBA CODE"] ? "" : "1", ...(s ? { "LBA CODE": s.code, "SUPPLIERS NAME": s.name } : {}) };
        return { ...r, v: withPlan(v, plan) };
      }
      return { ...r, v: { ...r.v, [col]: value } };
    }));
  }

  const lastDate = (list: Row[]) => list[list.length - 1]?.v["DATE OF ARRIVAL"] || today();
  // New rows copy the previous row's date: trucks in one sitting usually arrived the same day.
  const addRows = (n: number) => setRows((prev) => [...prev, ...Array.from({ length: n }, () => newRow(lastDate(prev)))]);
  const duplicate = (key: number) =>
    setRows((prev) => prev.flatMap((r) => (r.key === key ? [r, { key: nextKey++, v: { ...r.v, "VEHICLE NO.": "" } }] : [r])));
  const remove = (key: number) => setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.key !== key) : prev));

  /** Enter moves down the column (adding a row at the bottom), like a spreadsheet. */
  function onEnter(e: KeyboardEvent<HTMLElement>, rowIndex: number, colKey: string) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const focusNext = () =>
      gridRef.current?.querySelector<HTMLElement>(`[data-row="${rowIndex + 1}"][data-col="${colKey}"]`)?.focus();
    if (rowIndex + 1 >= rows.length) {
      addRows(1);
      setTimeout(focusNext, 0);
    } else {
      focusNext();
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // The server numbers "Row N" over what we send, so blank rows are dropped first and the
      // message is mapped back to the row on screen below.
      const { ids } = await api.createReceiptsBatch(site.warehouseName, filled.map((r) => toPayload(r.v)), filled.map((r) => r.v[PLAN] || null));
      await refresh();
      setCreated(ids);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const m = /^Row (\d+):/.exec(msg);
      const shown = m ? rows.indexOf(filled[Number(m[1]) - 1]) + 1 : 0;
      setError(m && shown ? msg.replace(/^Row \d+/, `Truck ${shown}`) : msg);
    } finally {
      setSaving(false);
    }
  }

  /** One box of one truck. */
  function cell(r: Row, i: number, c: { key: string; label: string }) {
    const id = boxId(r.key, c.key);
    const value = r.v[c.key] ?? "";
    const at = { "data-row": i, "data-col": c.key };
    if (c.key === SUPPLIER) {
      return (
        <>
          <SearchSelect
            id={id} dataAttrs={at} value={r.v["LBA CODE"] ?? ""} onChange={(v) => setValue(r.key, SUPPLIER, v)}
            options={masters.suppliers.filter((s) => s.active !== false).map((s) => ({ value: s.code, label: s.name, detail: `${s.code}${s.status === "suspended" ? " · suspended" : ""}` }))}
          />
          {/* Suspended is a warning, not a block (client decision): the truck can still be entered. */}
          <Warn text={masters.suppliers.find((s) => s.code === r.v["LBA CODE"])?.status === "suspended" ? "Supplier is suspended" : undefined} />
        </>
      );
    }
    if (c.key === PLAN) {
      return (
        <PlanCell
          id={id} at={at} supplierCode={r.v["LBA CODE"] ?? ""} value={r.v[PLAN] ?? ""} openPlans={openPlans}
          createHref={`/${site.slug}/delivery-plans?new=1${r.v["LBA CODE"] ? `&supplier=${encodeURIComponent(r.v["LBA CODE"])}` : ""}`}
          onChange={(v) => setValue(r.key, PLAN, v)}
        />
      );
    }
    if (c.key === "ORIGIN") {
      // Picked from Masters › Origins, never typed (Nov 2026); a plan's town the master lacks stays listed first.
      return (
        <>
          <SearchSelect id={id} dataAttrs={at} value={value} onChange={(v) => setValue(r.key, c.key, v)} options={masters.origins} />
          <Warn text={isUnlistedOrigin(value, masters.origins) ? UNLISTED_ORIGIN : undefined} />
        </>
      );
    }
    if (c.key === "CREDIT/CASH") {
      return <SearchSelect id={id} dataAttrs={at} value={value} onChange={(v) => setValue(r.key, c.key, v)} options={fieldChoices("n-gate", c.key) ?? []} />;
    }
    if (c.key === "DATE OF ARRIVAL") {
      return (
        <DateInput
          id={id} {...at} value={value} onChange={(d) => setValue(r.key, c.key, d)} max={isNoFutureDate("n-gate", c.key) ? today() : undefined}
          onKeyDown={(e) => onEnter(e, i, c.key)} className={inputClass}
        />
      );
    }
    return (
      <>
        <Input id={id} {...at} value={value} onChange={(e) => setValue(r.key, c.key, e.target.value)} onKeyDown={(e) => onEnter(e, i, c.key)} />
        <Warn text={cellWarning(c.key, value)} />
      </>
    );
  }

  if (created) {
    return (
      <div className="space-y-5">
        <PageHeader kicker={`${site.label} · ${site.sublabel}`} title={`${created.length} receipt${created.length === 1 ? "" : "s"} created`} lede="Open each one to continue with weights, lot and bin." />
        <div className="bg-white border border-warmstone-200 rounded-2xl shadow-xs p-5 flex flex-wrap gap-2">
          {created.map((id) => (
            <Link key={id} to={`/${site.slug}/receipts/${id}`} className="text-[12.5px] font-bold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-md hover:bg-brand-100">
              {id}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" icon="add" onClick={() => { setRows(Array.from({ length: INITIAL_ROWS }, () => newRow(today()))); setCreated(null); }}>Add more entries</Button>
          <Link to={`/${site.slug}/receipts`} className={buttonClass("secondary")}>Back to Reception</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        kicker={`${site.label} · ${site.sublabel}`}
        title="Add entries"
        lede="One entry per truck. Picking a supplier links the truck to that supplier's latest open delivery plan (change it, or choose no plan for an unplanned truck). Save creates all of them together - if one is wrong, none are created. Weights, lot and bin are filled on each receipt afterwards."
        actions={<Link to={`/${site.slug}/receipts`} className={buttonClass("secondary")}>Cancel</Link>}
      />

      <div ref={gridRef} className="space-y-3 min-[1680px]:space-y-0 min-[1680px]:bg-white min-[1680px]:border min-[1680px]:border-warmstone-200 min-[1680px]:rounded-2xl min-[1680px]:shadow-xs">
        {/* The shared headings of the one-line layout; on smaller screens every box carries its own label instead. */}
        <div aria-hidden="true" className={`hidden px-4 py-3 border-b border-warmstone-200 text-[11px] font-bold uppercase tracking-wider text-warmstone-500 ${WIDE_ROW}`}>
          <span>#</span>
          {COLUMNS.map((c) => <span key={c.key} className="px-1">{c.label}{c.key === BATCH_REQUIRED_LABEL && <span className="text-danger-700"> *</span>}</span>)}
          <span />
        </div>
        {rows.map((r, i) => {
          const bad = !isBlank(r.v) && !(r.v[BATCH_REQUIRED_LABEL] ?? "").trim();
          return (
            <div
              key={r.key} role="group" aria-label={`Truck ${i + 1}`}
              className={`border rounded-2xl shadow-xs p-4 min-[1680px]:border-0 min-[1680px]:border-b min-[1680px]:border-warmstone-100 min-[1680px]:last:border-b-0 min-[1680px]:rounded-none min-[1680px]:last:rounded-b-2xl min-[1680px]:shadow-none min-[1680px]:py-2 ${WIDE_ROW} ${bad ? "border-danger-200 bg-danger-50" : "border-warmstone-200 bg-white"}`}
            >
              <div className="flex items-center justify-between gap-3 mb-3 min-[1680px]:contents">
                <span className="text-[13px] font-bold text-warmstone-900 tabular-nums min-[1680px]:pt-2 min-[1680px]:font-medium min-[1680px]:text-warmstone-500">
                  <span className="min-[1680px]:hidden">Truck </span>{i + 1}
                </span>
                <span className="flex items-center gap-1 min-[1680px]:order-last min-[1680px]:justify-end min-[1680px]:pt-1">
                  <IconButton icon="content_copy" label={`Duplicate truck ${i + 1} (keeps the supplier, date and the rest; clears the vehicle)`} onClick={() => duplicate(r.key)} />
                  <IconButton icon="delete" label={`Remove truck ${i + 1}`} disabled={rows.length === 1} onClick={() => remove(r.key)} />
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-3 min-[1680px]:contents">
                {COLUMNS.map((c) => (
                  <div key={c.key} className="min-w-0">
                    <label htmlFor={boxId(r.key, c.key)} className="block text-[12px] font-semibold text-warmstone-700 mb-1.5 min-[1680px]:sr-only">
                      {c.label}{c.key === BATCH_REQUIRED_LABEL && <span className="text-danger-700"> *</span>}
                    </label>
                    {cell(r, i, c)}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" icon="add" onClick={() => addRows(1)}>Add truck</Button>
        <Button variant="secondary" onClick={() => addRows(5)}>Add 5 trucks</Button>
        <span className="text-[13px] text-warmstone-500">
          {filled.length} truck{filled.length === 1 ? "" : "s"} to create
          {missingVehicle.length > 0 && <span className="text-danger-700 font-semibold"> · {missingVehicle.length} missing a vehicle no.</span>}
          {tooMany && <span className="text-danger-700 font-semibold"> · at most {BATCH_MAX_ROWS} per batch</span>}
        </span>
        <span className="w-full sm:w-auto sm:ml-auto grid">
          <Button icon="save" onClick={() => void save()} disabled={!canSave}>
            {saving ? "Creating…" : `Create ${filled.length ? `${filled.length} ` : ""}receipt${filled.length === 1 ? "" : "s"}`}
          </Button>
        </span>
      </div>
      {error && <p role="alert" className="text-[13px] font-medium text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{error}</p>}
      <p className="text-[12px] text-warmstone-500">Tip: in a text or date box, press Enter to jump to the same box of the next truck.</p>
    </div>
  );
}

type OpenPlan = ReturnType<typeof useDeliveryPlans>["plans"][number];

/**
 * A row's Delivery plan. Before a supplier is picked: every open plan (picking one fills the supplier in). With a
 * supplier: only that supplier's open plans, the latest first and picked for it — or, when it has none, a plain
 * "no delivery plan for this supplier" with a link to create one; the truck can still be saved as unplanned.
 */
function PlanCell({ id, at, supplierCode, value, openPlans, createHref, onChange }: {
  id: string;
  at: { "data-row": number; "data-col": string };
  supplierCode: string;
  value: string;
  openPlans: OpenPlan[];
  createHref: string;
  onChange: (value: string) => void;
}) {
  const mine = supplierCode ? supplierOpenPlans(openPlans, supplierCode) : openPlans;
  const detail = (p: OpenPlan) => (supplierCode ? `arrival ${formatDate(p.expectedArrivalDate)}` : normalizeSupplierName(p.supplierName));

  if (supplierCode && mine.length === 0) {
    return (
      <div>
        <Input id={id} {...at} disabled value="No delivery plan" />
        <span className="block mt-1 text-[12px] text-warmstone-500">
          This supplier has none open. <a href={createHref} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:underline">Create one</a>
          {" "}or save the truck without it.
        </span>
      </div>
    );
  }
  // A truck can still arrive outside its supplier's plans (an unplanned truck, as the client's workbook records).
  const options = [
    ...mine.map((p, i) => ({ value: p.id, label: p.id, detail: `${detail(p)}${supplierCode && i === 0 ? " (latest)" : ""}` })),
    { value: "", label: supplierCode ? "No plan · unplanned truck" : "No plan" },
  ];
  return (
    <SearchSelect
      id={id} dataAttrs={at}
      value={value} onChange={onChange} options={options} clearable={false}
    />
  );
}
