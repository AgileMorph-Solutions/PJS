/**
 * The closing balance of RCN for the Dashboard (client, 14 Dec 2026): each warehouse's Bins now, and the stock left after
 * every load issued to production. The work is contract's rcnClosingStock over the Bins' stock (siteBinStock); this reads
 * the stock and names each load by its BTM and production run.
 */
import { isUsableSite } from "@anagroci/contract/domain/siteType";
import { siteOf } from "./ids.js";
import { rcnClosingStock, type RcnClosingStockView } from "@anagroci/contract/domain/rcnClosingStock";
import { prisma } from "../db.js";
import { resolveSite } from "../domain/site.js";
import { siteBinStock } from "./binStock.js";

export async function rcnClosingStockAt(warehouses: readonly string[]): Promise<RcnClosingStockView> {
  const sites = await Promise.all(warehouses.map(async (w) => ({ warehouse: w, bins: [...(await siteBinStock(await resolveSite(w), w)).values()] })));
  const stock = rcnClosingStock(sites);
  const loads = await prisma.rcnReceipt.findMany({ where: { id: { in: stock.issues.map((i) => i.loadId) } }, select: { id: true, btmNo: true, batchCode: true } });
  const byId = new Map(loads.map((l) => [l.id, l]));
  return {
    ...stock,
    warehouses: [...warehouses],
    issues: stock.issues.map((i) => ({ ...i, btmNo: byId.get(i.loadId)?.btmNo ?? null, runCode: byId.get(i.loadId)?.batchCode ?? null })),
  };
}

/** Every warehouse people work at (a category and an ID code, contract isUsableSite): an Admin's "all warehouses". */
export async function everyWarehouse(): Promise<string[]> {
  const rows = await prisma.warehouse.findMany({ where: { site: null }, select: { name: true, site: true, type: true, code: true } });
  return rows.filter(isUsableSite).map((r) => r.name).sort();
}

/** The warehouse a name belongs to: a store or alias answers its warehouse. */
export async function warehouseOf(name: string): Promise<string> {
  return (await siteOf(prisma, name)) ?? name;
}
