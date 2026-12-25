// AUTO-TRANSCRIBED from ../../../flow-xl-map/NewProcurement.html PAYLOAD (validated with client).
// Keep in sync by hand if the HTML map changes — do not fork the content.
import type { Stage } from "../types/stage.js";

export const stages: Stage[] = [
  {
    id: "n-gate",
    num: 1,
    title: "Truck arrives at warehouse (Gate entry)",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "entry",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "Security logs the truck the moment it reaches the gate. Same event whether this is a Village, Regional Central or Factory warehouse — only the WH LOCATION/WH NO. fields differ.",
    fields: [
      { n: "S N", v: "1" , col: "sn"},
      { n: "DATE OF ARRIVAL", v: "2026-02-16" , col: "dateOfArrival", format: "date"},
      // v: "" — the new-sheets "Truck Reception" export (which replaces this sheet) has no
      // equivalent column at all. Genuinely dropped, not renamed; never fabricated back in. See
      // backend/src/domain/imports/truckReception.ts's header comment.
      { n: "RM/FG", v: "" , col: "rmFg"},
      { n: "CREDIT/CASH", v: "CREDIT" , col: "creditCash"},
      { n: "WH LOCATION", v: "BOUAKE" , col: "whLocation"},
      { n: "WH NO.", v: "BKE-002" , col: "whNo"},
      { n: "VEHICLE NO.", v: "827KT01" , col: "vehicleNo"},
      { n: "Warehouse type (Village/Regional/Factory)", v: "" , col: "warehouseType"},
      // Real columns 27-28 of "Truck Reception" — present in the sheet, but were fingerprinted
      // for header/blank-row detection only and never actually read into any field until now (a
      // genuine capture bug, fixed here rather than left as another "no equivalent column" gap;
      // see truckReception.ts's parser).
      { n: "REMARKS", v: "" , col: "remarks"},
      { n: "WEEK", v: "" , col: "week"},
      // "Bouake RCN Receiving at Factory Report.xlsx" › Bouake Stock Reciving, column "Laisse-Passer Entree (Yakro)" (269 of 415
      // rows, e.g. 153): the entry pass of a truck from the Unit warehouse. Only a truck received off a BKT asks for it, and it
      // is optional (user, 24 Nov 2026; contract domain/transferReception.ts TRANSFER_ONLY_FIELDS).
      { n: "Laisse-Passer Entree (Yakro)", v: "153" , col: "laissePasserEntree"},
    ],
  },
  {
    id: "n-verify",
    num: 2,
    title: "Verify supplier documents",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "entry",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "The Fiche must check out against the supplier master before anything is unloaded.",
    fields: [
      { n: "SUPPLIERS NAME", v: "RCN SCOOP IMANE" , col: "suppliersName"},
      { n: "LBA CODE", v: "LBA-006-IMA" , col: "lbaCode"},
      // Shown as "CCA supplier code" (team, 20 Nov 2026): it is the CCA's code for the supplier ("Code de l'acheteur" on the
      // fiche, "Supplier's Code (CCAK)" in the client's drying report), and "fiche code" read like the fiche's own number.
      // `n` stays the workbook's column name, which uploads match on.
      { n: "FICHE CODE", label: "CCA supplier code", v: "0401-0007" , col: "ficheCode"},
      // v: "" — same reasoning as n-gate's RM/FG above: no equivalent column in "Truck Reception".
      { n: "REF.", v: "" , col: "ref"},
      { n: "FICHE", v: "72515" , col: "fiche"},
      { n: "ORIGIN", v: "DIANRA" , col: "origin"},
    ],
  },
  {
    id: "n-gross",
    num: 3,
    title: "Weight truck (Gross weight)",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "entry",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "Loaded truck on the weighbridge, before quality and unloading (Oct 2026 team flow: Arrival → Weight → Quality → Unloading → Lot → Bin → GRN). GROSS WT KGS — the RCN plus its bags, already net of the truck in the real sheet (41,300 kg for 478 bags) — is calculated as loaded − empty once both readings are in, and typed straight from the weighbridge ticket when they are not. Oct 2026 client change: the empty-truck (tare) reading is recorded here, in the weight section, with the loaded reading, not as a step of its own after unloading. Doc §4 asks Gross / Net / GRN / Paid Weight / Refraction to each be kept separately, not blended.",
    fields: [
      // v: "" — no workbook column; it is the Bordereau de Livraison's "Poids Entrés camion".
      { n: "Loaded truck weight (kg)", v: "" , col: "loadedTruckWtKgs"},
      // v: "" — the Truck Reception sheet has no Tare column; it is the Bordereau's "Poids vide (Tare)".
      { n: "Tare / empty truck weight (kg)", v: "" , col: "tareWtKgs"},
      { n: "GROSS WT KGS", v: "41300" , col: "grossWtKgs"},
    ],
  },
  {
    id: "n-qfs",
    title: "Quality analysis (QFS)",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "decision",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "A sample is cut and scored. Fail here and the truck is turned away before it ever enters — see the reject branch, which now must keep a record (doc §3). Oct 2026: Pass is the \"accepted reception\" moment — it issues the truck's Lot Number automatically (see n-lot). Oct 2026 (client APPLICATION VIEW workbook, \"Quality… where the cut analysis details are available, the system calculates KOR automatically instead of the user entering only the final KOR\"): record the cut-test grams of the sample and of the final panel, and KOR = (Good kernel + ½ × (Immature + Spotted)) × 0.17637 — the same formula their Warehouse Receiving sheet uses — with FINAL KOR from the final panel. It needs all three of Good kernel, Immature and Spotted; until they are recorded KOR and FINAL KOR stay typed, because the 2026 Truck Reception sheet only ever held the two final numbers. The other grams (Rejection, Void, Oil, Shell) are recorded as the sheet records them; nothing is calculated from them here. Nov 2026 client request: moisture and nut count are each recorded twice — Sample (from the sample cut when the truck arrives) and Final (measured after the truck is unloaded). Final is the truck's moisture and nut count everywhere else in the app; the one reading the 2026 Truck Reception sheet held (its MOIS. and NUT COUNT columns) is stored as Final. All four are typed by hand, never calculated.",
    fields: [
      // Nov 2026 client request: the arrival sample's readings and the readings once the truck is
      // unloaded, kept separately. The final ones are the truck's moisture / nut count, and hold what the
      // workbook's MOIS. and NUT COUNT columns held (imports and tools/extract-seed.py map them here).
      // The sample ones have no workbook column: v: "".
      { n: "Sample moisture (%)", label: "Truck sampling moisture (%)", v: "" , col: "sampleMoisture"},
      { n: "Final moisture (%)", label: "Final unloading moisture (%)", v: "10.2" , col: "finalMoisture"},
      { n: "Sample nut count", label: "Truck sampling nut count", v: "" , col: "sampleNutCount"},
      { n: "Final nut count", label: "Final unloading nut count", v: "172" , col: "finalNutCount"},
      // Nov 2026 client request: shown as "Sample KOR", beside the Sample moisture and nut count it is cut from.
      { n: "KOR", label: "Truck sampling KOR", v: "47.69" , col: "kor"},
      { n: "FINAL KOR", label: "Final unloading KOR", v: "48.4" , col: "finalKor"},
      { n: "Sample – Good Kernel (g)", label: "Truck sampling – Good Kernel (g)", v: "" , col: "sampleGoodKernelG"},
      { n: "Sample – Immature (g)", label: "Truck sampling – Immature (g)", v: "" , col: "sampleImmatureG"},
      { n: "Sample – Spotted (g)", label: "Truck sampling – Spotted (g)", v: "" , col: "sampleSpottedG"},
      { n: "Sample – Rejection (g)", label: "Truck sampling – Rejection (g)", v: "" , col: "sampleRejectionG"},
      { n: "Sample – Void (g)", label: "Truck sampling – Void (g)", v: "" , col: "sampleVoidG"},
      { n: "Sample – Oil (g)", label: "Truck sampling – Oil (g)", v: "" , col: "sampleOilG"},
      { n: "Sample – Shell (g)", label: "Truck sampling – Shell (g)", v: "" , col: "sampleShellG"},
      { n: "Final – Good Kernel (g)", label: "Final unloading – Good Kernel (g)", v: "" , col: "finalGoodKernelG"},
      { n: "Final – Immature (g)", label: "Final unloading – Immature (g)", v: "" , col: "finalImmatureG"},
      { n: "Final – Spotted (g)", label: "Final unloading – Spotted (g)", v: "" , col: "finalSpottedG"},
      { n: "Final – Rejection (g)", label: "Final unloading – Rejection (g)", v: "" , col: "finalRejectionG"},
      { n: "Final – Void (g)", label: "Final unloading – Void (g)", v: "" , col: "finalVoidG"},
      { n: "Final – Oil (g)", label: "Final unloading – Oil (g)", v: "" , col: "finalOilG"},
      { n: "Final – Shell (g)", label: "Final unloading – Shell (g)", v: "" , col: "finalShellG"},
    ],
  },
  {
    id: "n-unload",
    num: 4,
    title: "Unload RCN at warehouse",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "entry",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "Doc §5.1 sequence: park at unloading area → labour + manpower contractor allocated → tarpaulin removed → Tally Clerk counts bags → cleaning labour manages spillage → bags on pallets (30/pallet) → forklift moves pallet into store. (Oct 2026 client change: the forklift destination is no longer recorded.) This is also the flow's jute bag touchpoint — the bag counts below feed both the Warehouse-level and Supplier-level jute bag ledgers (see the panel above and the note alongside). Good, damp and torn bags are counted and typed; SACS = good + damp + torn and the Tally Clerk bag count = good + the torn bags reconditioned, both calculated (domain/receiptMath.ts; 20 Nov 2026 team decision, reverting a one-day-old change that had SACS typed and good bags = SACS − torn). 'Reconditioning of torn bags' is the client's DISCHARGEMENT sheet's Recon Sacs. 44 real rows' SACS disagree with good + damp + torn; they are kept verbatim and reported (dataQuality stored_value_disagrees_with_formula), never corrected.",
    fields: [
      { n: "DATE OF OFFLOADING", v: "2026-02-16" , col: "dateOfOffloading", format: "date"},
      { n: "SACS (bags)", v: "478" , col: "sacs"},
      { n: "HUMID SACS (damp bags)", v: "0" , col: "humidSacs"},
      { n: "Sacs déchirés (torn bags)", v: "15" , col: "sacsDechires"},
      { n: "BON SACS (good bags)", v: "463" , col: "bonSacs"},
      { n: "Reconditioning of torn bags", v: "" , col: "reconditionedTornBags"},
      { n: "Refraction", v: "60" , col: "refraction"},
      { n: "Manpower contractor / team", v: "" , col: "manpowerContractor"},
      { n: "Tally Clerk bag count", v: "" , col: "tallyClerkBagCount"},
      { n: "Pallets used (30 bags/pallet)", v: "" , col: "palletsUsed"},
      // The same sheet's "New Jute Bag Used" (82 of 415 rows, e.g. 11): new bags put on at unloading a truck from the Unit
      // warehouse. Optional, and only on such a truck (user, 24 Nov 2026).
      { n: "New Jute Bag Used", v: "11" , col: "newJuteBagsUsed"},
    ],
  },
  {
    id: "n-netwt",
    num: 5,
    title: "Calculate net weight",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "system",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "Filled in by the system (domain/receiptMath.ts); since 26 Nov 2026 the warehouse may type over either figure, as with the bag totals: NET = Gross − 1 kg per bag, PAID = Net − Refraction — both hold on every one of the real sheet's rows (728/728, 716/716). Doc §4: Gross, Net, GRN and Paid Weight are four separate things Anagroci wants kept apart, not collapsed into one number. Oct 2026 team feedback (\"automatically calculating Net Weight…\") supersedes the Sept 30 request for the Branch Manager to type NET WT KGS.",
    fields: [
      { n: "NET WT KGS", v: "40822" , col: "netWtKgs"},
      { n: "PAID WT", v: "40762" , col: "paidWt"},
    ],
  },
  {
    id: "n-lot",
    num: 6,
    title: "Assign Lot Number to truck",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "system",
    note: "Confirmed (Procurement clarification, Sept 2026): one truck = one Lot, always — this is not an either/or with Bin. The Lot Number is what lets us trace the complete quantity back to that specific truck later, however it ends up stored. Oct 2026 team feedback: the system issues it (LOT-<warehouse code>-<arrival year>-NNN, domain/ids.ts) when the truck passes quality — nobody types it, which supersedes the Sept 30 Branch Manager submission. Once issued it is never changed or reused.",
    fields: [
      { n: "Lot Number", v: "" , col: "lotNumber"},
      { n: "Truck reference", v: "" , col: "truckReference"},
      { n: "Assigned by (Warehouse Team)", v: "" , col: "assignedBy"},
      { n: "Date/time assigned", v: "" , col: "assignedAt", format: "datetime"},
    ],
  },
  {
    id: "n-bin",
    num: 7,
    title: "Allocate Bin (physical storage location)",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "gap",
    note: "Confirmed: after the Lot Number is assigned, the Warehouse Team (with Quality Team input where needed) decides which Bin physically stores that Lot's RCN — based on moisture, quality, KOR, available space and operational needs. This can be finalised the same day, or the next day if operations require it. One Bin can hold RCN from many different Lots/trucks — the Bin is a storage location, not a traceability unit; the Lot is what keeps the truck-level trace intact even after several Lots share a Bin.",
    fields: [
      { n: "Bin Number", v: "" , col: "binNumber"},
      { n: "Linked Lot Number(s)", v: "" , col: "linkedLotNumbers"},
      { n: "Basis for allocation (moisture / quality / KOR / space)", label: "Basis for allocation (moisture / origin / KOR / space / certification)", v: "" , col: "allocationBasis"},
      { n: "Finalised (same day / next day)", v: "" , col: "finalisedWhen"},
      // Stamped by the Finalise action (never typed): the date the allocation was closed, and by whom. Client review, Oct 2026:
      // "automatically populate the bin allocation date when finalized".
      { n: "Bin allocation date", v: "" , col: "allocationDate", format: "date"},
      { n: "Finalised by", v: "" , col: "finalisedBy"},
    ],
  },
  {
    id: "n-grn",
    num: 8,
    title: "Generate RCN reception record (GRN)",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "entry",
    file: "ANAGROCI DATA PROCUREMENT 2026.xlsx",
    sheet: "Truck Reception · 28 columns",
    note: "By this point the row is complete — it is the GRN. Doc §3 also wants the system to show, for any period: total trucks received, accepted & unloaded, GRN completed, pending QA, pending unload after QA, and rejected (with reason). Sept 30 clarification: PRICE is the price the Branch Manager negotiated, submitted via the bm-reception form (data/roles.ts) and applied on Warehouse Incharge approval. AMOUNT is calculated as PRICE × PAID WT (715/715 real rows).",
    fields: [
      // Prices are in West African CFA francs (ISO XOF), per kg — client-confirmed 24 Nov 2026; the workbooks print no
      // currency. Written "CFA" (26 Nov 2026, user; domain/currency.ts).
      { n: "PRICE", label: "PRICE (CFA per kg)", v: "470" , col: "price"},
      { n: "AMOUNT", label: "AMOUNT (CFA)", v: "19158140" , col: "amount"},
      { n: "GRN Weight (kept separate from Gross/Net/Paid)", v: "" , col: "grnWeight"},
    ],
  },
  {
    id: "n-stock",
    num: 9,
    title: "Add this truck to warehouse stock",
    phase: "Phase 2 · Truck arrival & reception",
    kind: "system",
    note: "Stock ledger increments from the completed GRN row. Nov 2026 team decision: Added to stock = net weight − jute bags weight, filled in by itself when the GRN completes (23 Nov 2026; before that, only offered) and changeable by the warehouse (20 Nov 2026), and Closing stock is the net weight of every other truck put into that warehouse up to this truck's arrival day, from a supplier or from the Unit warehouse, worked out by itself and changeable by the warehouse (14 Dec 2026; domain/dayClosingStock.ts; from 3 Dec 2026 it was that one day's trucks). It was typed by hand before. Total = Closing stock + Added to stock, calculated (domain/receiptMath.ts). A new field with no workbook behind it.",
    fields: [
      { n: "Added to stock from this truck (kg)", v: "" , col: "stockLedgerEntry"},
      { n: "Warehouse type (Village/Regional/Factory)", v: "" , col: "warehouseType"},
      { n: "Closing stock (kg)", v: "" , col: "closingStock"},
      { n: "Total warehouse stock after this truck (kg)", v: "" , col: "currentStockBalance"},
    ],
  },
  {
    id: "n-drying",
    title: "Sun drying: does this truck/lot need drying?",
    phase: "Phase 3 · Sun drying",
    kind: "decision",
    note: "Confirmed: drying isn't mandatory for every truck/Lot/Bin — it's done mainly when moisture is outside the acceptable range. Important: even if this Lot's RCN is sitting in a Bin together with other Lots, drying is always issued and tracked at the specific Lot/quantity level — never treat a whole Bin as one drying batch, since a Bin can mix several Lots/trucks. Sequence once drying is needed: check moisture → issue the specific Lot/quantity for drying → dry it → check moisture again → return the dried quantity to the warehouse → store it in the new/assigned Bin, clearly marked as dried stock, while keeping the original Lot/truck traceability. Note: this is different from cleaning/triage (see Other warehouse activities below) — triage can change quality as well as moisture, so it needs its own quality, quantity and moisture records, not just a moisture check.",
    fields: [
      { n: "Decision (Direct to drying / Warehouse → Drying)", v: "" , col: "decision"},
      { n: "Moisture % — before drying", v: "" , col: "moistureBefore"},
      { n: "Lot/quantity identified & issued for drying", v: "" , col: "lotQtyIssued"},
      { n: "Moisture % — after drying", v: "" , col: "moistureAfter"},
      { n: "Dried quantity returned to warehouse", v: "" , col: "driedQtyReturned"},
      { n: "New/assigned Bin (marked \"dried stock\")", v: "" , col: "driedStockBin"},
      { n: "Original Lot/truck traceability retained", v: "" , col: "traceabilityRetained"},
    ],
  },
  {
    id: "n-otheract",
    num: 10,
    title: "Other warehouse activities",
    phase: "Phase 4 · Other activities, ledger & traceability",
    kind: "gap",
    note: "Doc §5.4: re-bagging of damaged/torn jute bags, destacking, triage and movement between storage locations should all stay linked to the relevant stock/lot and location. Confirmed clarification: triage/cleaning is not the same as simple drying — both quality and moisture can change during triage, so it needs its own quality, quantity and moisture checks recorded, not just a moisture reading. No workbook covers any of this today.",
    fields: [
      // 20 Nov 2026 team: what each one holds. Re-bagging and destacking are a number of bags, triage metric tons; the
      // movement and the linked stock are a Bin, the linked location a warehouse code (picked, domain/fieldRules.ts).
      { n: "Re-bagging (damaged/torn bags)", label: "Re-bagging (damaged/torn bags), bags", v: "" , col: "rebagging"},
      { n: "Destacking", label: "Destacking, bags", v: "" , col: "destacking"},
      // 3 Dec 2026 (client meeting, via the user): bags stacked into a small stack within the same Bin, so the warehouse can
      // see how many bags are in it. A number of bags, like destacking; the Bin keeps its name, so no Bin is picked. The
      // real ledger's "Staking" rows give its usual range.
      { n: "Stacking", label: "Stacking of bags in the same Bin, bags", v: "" , col: "stacking"},
      { n: "Triage (quality + quantity + moisture check)", label: "Triage (quality + quantity + moisture check), MT", v: "" , col: "triage"},
      { n: "Movement between locations", label: "Movement between locations (Bin)", v: "" , col: "movementBetweenLocations"},
      { n: "Linked stock/lot", label: "Linked stock/lot (Bin)", v: "" , col: "linkedStockLot"},
      { n: "Linked location", label: "Linked location (warehouse code)", v: "" , col: "linkedLocation"},
    ],
  },
  {
    id: "n-ledger",
    num: 11,
    title: "Activity ledger (sequence of record)",
    phase: "Phase 4 · Other activities, ledger & traceability",
    kind: "gap",
    note: "Doc §7: the existing activity records at each warehouse — discharge/unloading, mass/weight, reconditioning, destacking, drying, sèches, triage — should be reflected in the system in the same sequence they actually happen, not as disconnected entries.",
    fields: [
      { n: "Activity type (discharge, weight, reconditioning, destacking, drying, triage, sèches)", v: "" , col: "activityType"},
      // Date AND time, "YYYY-MM-DD HH:mm" (team, 23 Nov 2026): when it happened — now by default, never in the future.
      { n: "Date/time", v: "" , col: "occurredAt", format: "datetime"},
      { n: "Quantity", v: "" , col: "quantity"},
      { n: "Location", v: "" , col: "location"},
      { n: "Linked Lot/Bin", v: "" , col: "linkedLotBin"},
      { n: "Performed by", v: "" , col: "performedBy"},
    ],
  },
  {
    id: "n-xferdec",
    title: "Transfer to central / factory warehouse?",
    phase: "Phase 4 · Other activities, ledger & traceability",
    kind: "decision",
    note: "Usually driven by space at the current warehouse. This is where the doc's scope stops — Inter-Warehouse Stock Transfer is Category 2 in the Sept 2026 notes, deliberately held back until this Truck Arrival / Reception process is validated first.",
    fields: [
      { n: "Decision (Stays / Transfers)", v: "" , col: "decision"},
      { n: "Driven by (space at warehouse)", v: "" , col: "drivenBy"},
    ],
  },
];

export const stageById = Object.fromEntries(stages.map(s => [s.id, s]));

export interface ReceptionStep {
  id: string;
  title: string;
  stageIds: string[];
}

/**
 * The Oct 2026 team flow — Arrival → Weight → Quality → Unloading → Lot → Bin → GRN — as groups of
 * the stages above. The information arrives at different times, so each step is filled on its own.
 * Tare sits under Weight, beside the loaded reading (Oct 2026 client change; see n-gross). Everything
 * after GRN keeps its own stage-by-stage layout.
 */
export const RECEPTION_STEPS: ReceptionStep[] = [
  { id: "arrival", title: "Arrival", stageIds: ["n-gate", "n-verify"] },
  { id: "weight", title: "Weight", stageIds: ["n-gross"] },
  { id: "quality", title: "Quality", stageIds: ["n-qfs"] },
  { id: "unloading", title: "Unloading", stageIds: ["n-unload", "n-netwt"] },
  { id: "lot", title: "Lot", stageIds: ["n-lot"] },
  { id: "bin", title: "Bin", stageIds: ["n-bin"] },
  { id: "grn", title: "GRN", stageIds: ["n-grn"] },
];

export const rejectStage: Stage = {
  id: "n-reject",
  title: "Reject / Hold and inform procurement in charge",
  phase: "Phase 2 · Truck arrival & reception",
  kind: "gap",
  note: "New requirement from the Sept 2026 notes (doc §3): a rejected truck must stay visible in the system — Status = Rejected, with a reason — not disappear the way it does in today's sheets.",
  fields: [
    { n: "Reason for rejection", v: "" , col: "reason"},
    { n: "Status = Rejected (record retained)", v: "" , col: "statusNote"},
  ],
};

export const terminals: Record<string, string> = {
  "n-start": "A truck is about to arrive — at a Village, Regional Central, or Factory warehouse.",
  "n-end-reject": "New requirement: the truck record persists here with Status = Rejected and a reason — not vanish. Today's sheets still don't do this.",
  "n-end-stays": "Nothing further happens until a transfer is decided on later.",
  "n-end-transfer": "Deliberately out of scope for this map. The Sept 2026 notes ask us to validate Truck Arrival / Reception first — Inter-Warehouse Stock Transfer (Category 2) is a separate, later exercise.",
};
