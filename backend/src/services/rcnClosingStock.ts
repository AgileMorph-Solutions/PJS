/**
 * The closing balance of RCN for the Dashboard (client, 14 Dec 2026): each warehouse's Bins now, and the stock left after
 * every load issued to production — or, at a Unit warehouse, after every truck sent to the factory (15 Dec 2026). The work
 * is contract's rcnClosingStock over the Bins' stock (siteBinStock), the site's transfer lots and its BKTs; this reads them
 * and names each load by its BTM and production run, each truck by its plate, destination and what it carried.
 */
import type { TransferRequest } from "@anagroci/contract/types/receipt";
import { isUsableSite } from "@anagroci/contract/domain/siteType";
import { siteOf } from "./ids.js";
import { rcnClosingStock, type RcnClosingStockView, type SiteBins } from "@anagroci/contract/domain/rcnClosingStock";
import { prisma } from "../db.js";
import { resolveSite } from "../domain/site.js";
import { siteBinStock } from "./binStock.js";
import { listTransferLots } from "./transferLots.js";
import { listTransfers } from "./transfers.js";

async function siteOfWarehouse(w: string): Promise<{ site: SiteBins; sent: TransferRequest[] }> {
  const names = await resolveSite(w);
  const [bins, lots, transfers] = await Promise.all([siteBinStock(names, w), listTransferLots(names), listTransfers(names)]);
  // Only what left this site: a BKT coming in is the other warehouse's send.
  const sent = transfers.filter((t) => names.includes(t.fromWarehouse) && t.status !== "requested");
  return {
    site: {
      warehouse: w,
      bins: [...bins.values()],
      lots: lots.map((l) => ({ id: l.id, lotNo: l.lotNo, bags: l.bags, netKg: l.netKg, pieces: l.pieces, returns: l.returns })),
      trucks: sent.map((t) => ({ id: t.id, dispatchedAt: t.dispatchedAt, transferDate: t.transferDate })),
    },
    sent,
  };
}

/** What a BKT carried, by the name the warehouse knows it by. */
const loadedOn = (t: TransferRequest) =>
  [...new Set(t.lines.map((l) => l.transferLotNo ?? l.lotNumber ?? (l.binCode ? `Bin ${l.binCode}` : null)).filter((x): x is string => x !== null))];

export async function rcnClosingStockAt(warehouses: readonly string[]): Promise<RcnClosingStockView> {
  const read = await Promise.all(warehouses.map(siteOfWarehouse));
  const stock = rcnClosingStock(read.map((r) => r.site));
  const loads = await prisma.rcnReceipt.findMany({ where: { id: { in: stock.issues.map((i) => i.loadId) } }, select: { id: true, btmNo: true, batchCode: true } });
  const byId = new Map(loads.map((l) => [l.id, l]));
  const bkts = new Map(read.flatMap((r) => r.sent.map((t) => [t.id, t] as const)));
  return {
    ...stock,
    warehouses: [...warehouses],
    issues: stock.issues.map((i) => ({ ...i, btmNo: byId.get(i.loadId)?.btmNo ?? null, runCode: byId.get(i.loadId)?.batchCode ?? null })),
    sends: stock.sends.map((s) => {
      const t = bkts.get(s.transferId);
      const bags = t?.lines.every((l) => l.bags !== null) ? t.lines.reduce((a, l) => a + l.bags!, 0) : null;
      return { ...s, truckNo: t?.truckNo ?? null, toWarehouse: t?.toStore ?? t?.toWarehouse ?? "", bags, loaded: t ? loadedOn(t) : [] };
    }),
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
