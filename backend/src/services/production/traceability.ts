/**
 * Traceability: what each step of production has recorded, gathered for one factory so the page can follow the kg from the raw
 * cashew to the pouches dispatched. Read only. Each figure comes from where its own page reads it (lotView, dayEndGroups, the
 * peeling days), so the two can't disagree; adding them up is contract domain/traceability.ts.
 */
import { bormaTally, tallyNote } from "@anagroci/contract/domain/bormaTally";
import { trolleyFigures } from "@anagroci/contract/domain/borma";
import { SILO_SIZES } from "@anagroci/contract/domain/calibration";
import { cookerLoad, lotCookFigures } from "@anagroci/contract/domain/cooking";
import { shareOut } from "@anagroci/contract/domain/dayEndWeights";
import { GRADING_GROUPS, chainMachinePeeling, type GradingGroupId } from "@anagroci/contract/domain/machinePeeling";
import { peelingFigures } from "@anagroci/contract/domain/peeling";
import { weighingTotals } from "@anagroci/contract/domain/rcnWeighing";
import { lineFigures, productLabel, type PackedLine } from "@anagroci/contract/domain/packing";
import type { TraceDay, TraceLot, TracePacked, TracePeeling, TraceRaw, TraceabilityData } from "@anagroci/contract/domain/traceability";
import type { LotView } from "@anagroci/contract/types/lots";
import { prisma } from "../../db.js";
import { listLots } from "./factoryLots.js";
import { listPackedLines } from "./packing.js";
import { dayEndGroupsOf, runFacts, type RunFacts } from "./productionBins.js";

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (ns: number[]) => r2(ns.reduce((a, b) => a + b, 0));
const binOf = (v: string | null | undefined) => (v ?? "").trim().toUpperCase() || null;

/** Each load's kg, shared between the production bins its pallets went into by their gross. */
function rawIn(facts: RunFacts, btm: Map<string, string>): TraceRaw[] {
  const out: TraceRaw[] = [];
  const row = (l: RunFacts["loads"][number], factoryBin: string | null, kg: Pick<TraceRaw, "netKg" | "dustKg" | "voidsKg" | "netKnown">) =>
    out.push({ runCode: l.batchCode, factoryBin, date: l.date, loadId: l.id, btmNo: btm.get(l.id) ?? "", warehouseBin: l.binCode, ...kg });
  const grossIn = (l: RunFacts["loads"][number], bin: string | null) => l.pallets.filter((p) => binOf(p.factoryBin) === bin).reduce((n, p) => n + (Number(p.grossKg) || 0), 0);

  // A load with its own final weight: its net, dust and voids are its own.
  for (const l of facts.loads.filter((x) => x.finalWeight)) {
    const t = weighingTotals(l.pallets, l.finalWeight!);
    const bins = [...new Set(l.pallets.map((p) => binOf(p.factoryBin)))];
    const gross = bins.map((b) => grossIn(l, b));
    const [net, dust, voids] = [t.netKg, t.dustKg, t.voidsKg].map((kg) => shareOut(kg, gross));
    bins.forEach((b, i) => row(l, b, { netKg: net![i]!, dustKg: dust![i]!, voidsKg: voids![i]!, netKnown: true }));
  }
  // The rest are weighed out by production bin and day.
  const loadOf = new Map(facts.loads.map((l) => [l.id, l]));
  for (const g of dayEndGroupsOf(facts)) {
    const loads = g.loadIds.map((id) => loadOf.get(id)!);
    const bin = binOf(g.factoryBin);
    const gross = loads.map((l) => grossIn(l, bin));
    const [net, dust, voids] = [g.totals.netKg, g.totals.dustKg, g.totals.voidsKg].map((kg) => shareOut(kg, gross));
    loads.forEach((l, i) => row(l, bin, { netKg: net![i]!, dustKg: dust![i]!, voidsKg: voids![i]!, netKnown: g.record !== null }));
  }
  return out;
}

function perDay(rows: TraceDay[]): TraceDay[] {
  const days = new Map<string, number>();
  for (const r of rows) days.set(r.date, r2((days.get(r.date) ?? 0) + r.kg));
  return [...days].filter(([, kg]) => kg > 0).sort(([a], [b]) => a.localeCompare(b)).map(([date, kg]) => ({ date, kg }));
}

export function traceLot(l: LotView): TraceLot {
  const of = (kind: string) => l.entries.filter((e) => e.kind === kind && e.status !== "rejected");
  const cook = lotCookFigures(l.runs, of("cooker_log").map(cookerLoad));
  const typed = (k: "wholesKg" | "piecesKg" | "rejectionKg" | "oilKg" | "blackRejectionKg") => sum(l.shellingDays.map((d) => Number(d.kg[k]) || 0));
  const tally = bormaTally({ shellingDays: l.shellingDays, before: l.borma.before, finished: l.status === "dried" });
  return {
    code: l.code, runCode: l.batchCode, factoryBin: binOf(l.factoryBin), status: l.status, date: l.date,
    cookedKg: l.totalKg, shelledKg: l.shelledKg,
    sizes: SILO_SIZES.filter((s) => l.sizes[s.key] > 0).map((s) => ({ size: s.code, kg: l.sizes[s.key] })),
    coolingSilos: l.coolingSilos, coolingAt: l.coolingAt, coolingCheck: l.coolingCheck, bormaCheck: l.bormaCheck,
    shelling: {
      wholesKg: typed("wholesKg"), piecesKg: typed("piecesKg"), rejectionKg: typed("rejectionKg"), oilKg: typed("oilKg"), blackRejectionKg: typed("blackRejectionKg"),
      shellDustKg: sum(l.shellingDays.map((d) => d.figures.shellDustKg)), shellKg: sum(l.shellingDays.map((d) => d.figures.shellKg)),
    },
    borma: {
      trolleys: l.borma.trolleys, intoKg: l.borma.beforeKg, inOvenKg: r2(l.borma.beforeKg - l.borma.afterKg - l.borma.lossKg), afterKg: l.borma.afterKg, lossKg: l.borma.lossKg,
      toPackingKg: l.borma.toPacking, toPeelingKg: l.borma.toPeeling,
    },
    tally: tally.state, tallyNote: tallyNote(tally),
    cookDays: perDay(cook.cookDays.map((d) => ({ date: d.date, kg: d.cookedKg + d.adjustedKg }))),
    shellDays: perDay(l.shellingDays.map((d) => ({ date: d.date, kg: Number(d.inputKg) || 0 }))),
    driedDays: perDay(of("borma_trolley").map((e) => ({ date: e.date, kg: trolleyFigures(e.values).netAfterKg ?? 0 }))),
  };
}

/** The REJECTION grades never put in pouches: the packing sheet has the others (SK3/SK4, OW). */
const LOOSE_REJECTION = ["Wholes rejection", "Pieces rejection", "CP", "BB2", "WSP-R"];

async function peelingOf(runCodes: string[]): Promise<TracePeeling[]> {
  const where = { batchCode: { in: runCodes } };
  const [machine, manual] = await Promise.all([prisma.machinePeelingDay.findMany({ where }), prisma.peelingDay.findMany({ where })]);
  return runCodes.flatMap((runCode) => {
    const days = chainMachinePeeling(machine.filter((d) => d.batchCode === runCode).map((d) => ({ id: d.id, date: d.date, inputKg: d.inputKg, peeled: d.peeled as Record<string, string>, graded: d.graded as Record<string, string> })));
    const byHand = manual.filter((d) => d.batchCode === runCode);
    if (days.length + byHand.length === 0) return [];
    return [{
      runCode, days: new Set([...days, ...byHand].map((d) => d.date)).size,
      machineInputKg: sum(days.map((d) => d.figures.inputKg)), huskKg: sum(days.map((d) => d.figures.huskKg)), gradedKg: sum(days.map((d) => d.figures.gradedKg)),
      rejectionKg: sum(days.flatMap((d) => LOOSE_REJECTION.map((g) => Number(d.graded[g]) || 0))),
      groups: Object.fromEntries(GRADING_GROUPS.map((g) => [g.id, sum(days.map((d) => d.figures.groups[g.id]))])) as Record<GradingGroupId, number>,
      wipKg: [...days].sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.figures.wipKg ?? 0,
      manualKg: sum(byHand.map((d) => peelingFigures({ grades: d.grades as Record<string, string> }).totalKg)),
    }];
  });
}

export function tracePacked(lines: PackedLine[]): TracePacked[] {
  return lines.map((l) => {
    const f = lineFigures(l);
    return {
      runCode: l.batchCode, factoryBin: binOf(l.factoryBin) ?? l.factoryBin, lotCode: l.lotCode, date: l.date, product: productLabel(l.productCode), pouches: l.pouches,
      packedKg: f.packedKg, dispatchedKg: f.dispatchedKg, openedKg: f.openedKg, leftKg: f.leftKg, contracts: [...new Set(l.outs.flatMap((o) => o.contractNo ?? []))],
    };
  });
}

export async function traceability(site: string): Promise<TraceabilityData> {
  const runs = await prisma.productionBatch.findMany({ where: { warehouse: site }, select: { code: true, name: true }, orderBy: { createdAt: "asc" } });
  const codes = runs.map((r) => r.code);
  const [facts, loads, lots, peeling, packed] = await Promise.all([
    runFacts(prisma, codes), prisma.rcnReceipt.findMany({ where: { batchCode: { in: codes } }, select: { id: true, btmNo: true } }), listLots(site), peelingOf(codes), listPackedLines(site),
  ]);
  return { runs, raw: rawIn(facts, new Map(loads.map((l) => [l.id, l.btmNo]))), lots: lots.map(traceLot), peeling, packed: tracePacked(packed) };
}
