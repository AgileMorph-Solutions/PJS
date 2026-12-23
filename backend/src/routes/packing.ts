/** Stage 7, Packing & dispatch. The factory's team reads it; the Production Incharge (or Admin) records it. */
import type { FastifyInstance } from "fastify";
import type { PackedOutInput, PackingInput } from "@anagroci/contract/domain/packing";
import { currentUser, requireRole } from "../auth/plugin.js";
import { addPackedLine, deletePackedLine, deletePackedOut, packingData, sendOut } from "../services/production/packing.js";
import { siteFor } from "./productionBatches.js";

export async function packingRoutes(app: FastifyInstance) {
  const recorders = { preHandler: requireRole("admin", "production_incharge") };
  const watchers = { preHandler: requireRole("admin", "production_incharge", "factory_manager") };
  const idOf = (params: unknown) => Number((params as { id: string }).id);

  app.get("/api/production/packing", watchers, async (req) => packingData(await siteFor(req)));

  app.post("/api/production/packed-lines", recorders, async (req, reply) => {
    await addPackedLine(await siteFor(req), currentUser(req), (req.body ?? {}) as PackingInput);
    return reply.code(201).send({ ok: true });
  });
  app.delete("/api/production/packed-lines/:id", recorders, async (req, reply) => {
    await deletePackedLine(await siteFor(req), idOf(req.params));
    return reply.code(204).send();
  });

  app.post("/api/production/packed-outs", recorders, async (req, reply) => {
    await sendOut(await siteFor(req), currentUser(req), (req.body ?? {}) as PackedOutInput);
    return reply.code(201).send({ ok: true });
  });
  app.delete("/api/production/packed-outs/:id", recorders, async (req, reply) => {
    await deletePackedOut(await siteFor(req), idOf(req.params));
    return reply.code(204).send();
  });
}
