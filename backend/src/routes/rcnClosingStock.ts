/**
 * GET /api/rcn-closing-stock?warehouse= — the Dashboard's closing balance of RCN. A Warehouse Incharge reads their own
 * warehouse; an Admin names one, or none for every warehouse together.
 */
import type { FastifyInstance } from "fastify";
import { assertWarehouseAccess } from "../auth/scope.js";
import { currentSite, currentUser } from "../auth/plugin.js";
import { ValidationError } from "../domain/validation.js";
import { everyWarehouse, rcnClosingStockAt, warehouseOf } from "../services/rcnClosingStock.js";

export async function rcnClosingStockRoutes(app: FastifyInstance) {
  app.get("/api/rcn-closing-stock", async (req) => {
    const { warehouse } = req.query as { warehouse?: string };
    if (warehouse) {
      await assertWarehouseAccess(req, warehouse);
      return rcnClosingStockAt([await warehouseOf(warehouse)]);
    }
    if (currentUser(req).role === "admin") return rcnClosingStockAt(await everyWarehouse());
    const own = currentSite(req);
    if (!own) throw new ValidationError("Your account isn't assigned to a warehouse yet.");
    return rcnClosingStockAt([own]);
  });
}
