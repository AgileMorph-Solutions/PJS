/** Traceability, for the factory's own people (canSeeFactory), like the silo stock report. Read only. */
import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth/plugin.js";
import { traceability } from "../services/production/traceability.js";
import { siteFor } from "./productionBatches.js";

export async function traceabilityRoutes(app: FastifyInstance) {
  const watchers = { preHandler: requireRole("admin", "production_incharge", "factory_manager", "qfs_officer") };
  app.get("/api/production/traceability", watchers, async (req) => traceability(await siteFor(req)));
}
