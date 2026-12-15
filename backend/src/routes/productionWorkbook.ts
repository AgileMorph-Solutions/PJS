/**
 * The production workbook (services/productionWorkbook.ts): the same four routes as Reception's workbook
 * (routes/workbook.ts), for the factory site the caller works at. Anyone with Production may download it; only Admin and
 * the Production Incharge upload (team, 18 Nov 2026), every tab, with no approval after (domain/productionWorkbook/apply.ts). A QFS Officer's
 * check keeps going through the screen, where an Incharge approves it.
 */
import type { FastifyInstance } from "fastify";
import { currentUser, requireRole } from "../auth/plugin.js";
import { scopedWarehouse } from "../auth/scope.js";
import { parseDateRange } from "../domain/workbook/dateFilter.js";
import { productionSite } from "../services/production/batches.js";
import {
  commitProductionWorkbook, downloadProductionWorkbook, listProductionWorkbookUploads, previewProductionWorkbook, productionWorkbookInfo,
} from "../services/productionWorkbook.js";
import { commitCookerLog, downloadCookingReport, previewCookerLog } from "../services/production/cookerLogUpload.js";
import { commitTransferReport, previewTransferReport } from "../services/production/transferReportUpload.js";
import { siteFor } from "./productionBatches.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function productionWorkbookRoutes(app: FastifyInstance) {
  const uploaders = { preHandler: requireRole("admin", "production_incharge") };

  app.get("/api/production/workbook/info", async (req) => productionWorkbookInfo(await siteFor(req), currentUser(req).role));

  app.get("/api/production/workbook", async (req, reply) => {
    const { from, to, blank } = req.query as { from?: string; to?: string; blank?: string };
    const built = await downloadProductionWorkbook(await siteFor(req), blank === "1" ? {} : parseDateRange(from, to), blank === "1", currentUser(req).role);
    return reply
      .header("Content-Type", XLSX)
      .header("Content-Disposition", `attachment; filename="${built.filename}"`)
      .header("X-Rows-Exported", String(built.exported))
      .header("X-Rows-Without-Date", String(built.withoutDate))
      .send(built.buffer);
  });

  /**
   * Multipart: one or more `file` parts, the floor's own Excel files as they are (+ optional `warehouse` field for an
   * admin). Writes nothing; answers under a token to apply.
   */
  app.post("/api/production/workbook/preview", uploaders, async (req, reply) => {
    const files: { name: string; buffer: Buffer }[] = [];
    let warehouse: string | undefined;
    for await (const part of req.parts()) {
      if (part.type === "file") files.push({ name: part.filename, buffer: await part.toBuffer() });
      else if (part.fieldname === "warehouse") warehouse = String(part.value);
    }
    if (!files.length) return reply.code(400).send({ error: 'No file uploaded — expected multipart field "file".' });
    const site = await productionSite(scopedWarehouse(req, warehouse) ?? warehouse);
    return previewProductionWorkbook(currentUser(req), site, files);
  });

  /** Who uploaded which file, when, and what it added and changed: the uploaders, and the Factory Manager who watches. */
  app.get("/api/production/workbook/uploads", { preHandler: requireRole("admin", "production_incharge", "factory_manager") },
    async (req) => listProductionWorkbookUploads(await siteFor(req)));

  app.post("/api/production/workbook/:token/commit", uploaders, async (req) => {
    const { token } = req.params as { token: string };
    return commitProductionWorkbook(currentUser(req), token);
  });

  // The warehouse's own Transfer to Production Report (10 Dec 2026): its bins sent, its loads and their issue, from the
  // file it keeps. The warehouse's, as sending bins on screen is.
  const warehouseTeam = { preHandler: requireRole("admin", "warehouse_incharge") };

  app.post("/api/production/transfer-report/preview", warehouseTeam, async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No file uploaded — expected multipart field "file".' });
    const buffer = await file.toBuffer();
    const field = file.fields.warehouse;
    const warehouse = field && !Array.isArray(field) && field.type === "field" ? String(field.value) : undefined;
    const site = await productionSite(scopedWarehouse(req, warehouse) ?? warehouse);
    return previewTransferReport(currentUser(req), site, buffer, file.filename);
  });

  app.post("/api/production/transfer-report/:token/commit", warehouseTeam, async (req) => {
    const { token } = req.params as { token: string };
    return commitTransferReport(currentUser(req), token);
  });

  // A run's Cooking page (9 Dec 2026): the client's cooker log in (17), its cooking report out (6).
  app.post("/api/production/batches/:code/cooker-log/preview", uploaders, async (req, reply) => {
    const { code } = req.params as { code: string };
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No file uploaded — expected multipart field "file".' });
    const buffer = await file.toBuffer();
    const field = file.fields.warehouse;
    const warehouse = field && !Array.isArray(field) && field.type === "field" ? String(field.value) : undefined;
    const site = await productionSite(scopedWarehouse(req, warehouse) ?? warehouse);
    return previewCookerLog(currentUser(req), site, code, buffer, file.filename);
  });

  app.post("/api/production/cooker-log/:token/commit", uploaders, async (req) => {
    const { token } = req.params as { token: string };
    return commitCookerLog(currentUser(req), token);
  });

  app.get("/api/production/batches/:code/cooking-report", { preHandler: requireRole("admin", "production_incharge", "factory_manager", "qfs_officer") }, async (req, reply) => {
    const { code } = req.params as { code: string };
    const built = await downloadCookingReport(await siteFor(req), code);
    return reply
      .header("Content-Type", XLSX)
      .header("Content-Disposition", `attachment; filename="${built.filename}"`)
      .header("X-Rows-Exported", String(built.exported))
      .send(built.buffer);
  });
}
