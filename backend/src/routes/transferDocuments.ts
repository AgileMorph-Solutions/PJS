/**
 * A BKT's two CCA fiches (services/transferDocuments.ts): see them, upload or replace one, read one again, type its number, get its file. Either
 * end of the truck may — the Unit warehouse at dispatch, the Central warehouse on a reception of it. Warehouse Incharge / admin
 * only: auth/policy.ts lists none of these for the narrower roles.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isTransferDocumentKind, type TransferDocumentKind } from "@anagroci/contract/domain/transferDocuments";
import { currentUser } from "../auth/plugin.js";
import { getTransfer } from "../services/transfers.js";
import { getTransferDocumentFile, getTransferDocuments, rereadTransferDocument, saveTransferFicheNumber, uploadTransferDocument } from "../services/transferDocuments.js";
import { ficheUsesForTransferDocument } from "../services/ficheNumbers.js";
import { assertTransferAccess } from "./transfers.js";
import { sendFicheFile } from "./fiche.js";

/** The BKT, when it exists and this person's warehouse is one of its two ends; otherwise the reply is sent and null comes back. */
async function requireTransfer(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  const { id } = req.params as { id: string };
  const t = await getTransfer(id);
  if (!t) { await reply.code(404).send({ error: "Transfer not found" }); return null; }
  await assertTransferAccess(req, t);
  return t.id;
}

function kindOf(req: FastifyRequest, reply: FastifyReply): TransferDocumentKind | null {
  const { kind } = req.params as { kind: string };
  if (isTransferDocumentKind(kind)) return kind;
  void reply.code(404).send({ error: `No document "${kind}" on a transfer: it is "source" or "transfer".` });
  return null;
}

export async function transferDocumentRoutes(app: FastifyInstance) {
  app.get("/api/transfers/:id/documents", async (req, reply) => {
    const id = await requireTransfer(req, reply);
    return id && getTransferDocuments(id);
  });

  app.get("/api/transfers/:id/documents/:kind/file", async (req, reply) => {
    const kind = kindOf(req, reply);
    const id = kind && (await requireTransfer(req, reply));
    if (!id || !kind) return;
    const file = await getTransferDocumentFile(id, kind);
    if (!file) return reply.code(404).send({ error: "That fiche hasn't been uploaded for this transfer." });
    return sendFicheFile(reply, file);
  });

  /** Multipart field "file". Keeps it (replacing one of the same kind) and reads it; a failed read still keeps the file. */
  app.post("/api/transfers/:id/documents/:kind", async (req, reply) => {
    const kind = kindOf(req, reply);
    const id = kind && (await requireTransfer(req, reply));
    if (!id || !kind) return;
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No file uploaded — expected multipart field "file".' });
    const u = currentUser(req);
    return uploadTransferDocument(id, kind, { fileName: file.filename, mimeType: file.mimetype, data: await file.toBuffer() }, { id: u.id, role: u.role });
  });

  /** Its number typed by hand, for a fiche that can't be scanned or was misread. */
  app.put("/api/transfers/:id/documents/:kind/number", async (req, reply) => {
    const kind = kindOf(req, reply);
    const id = kind && (await requireTransfer(req, reply));
    if (!id || !kind) return;
    return saveTransferFicheNumber(id, kind, String((req.body as { number?: unknown } | null)?.number ?? ""));
  });

  /** Where else a number being typed is recorded, so a duplicate is said before the form is sent. */
  app.get("/api/transfers/:id/documents/:kind/uses", async (req, reply) => {
    const kind = kindOf(req, reply);
    const id = kind && (await requireTransfer(req, reply));
    if (!id || !kind) return;
    return ficheUsesForTransferDocument(id, kind, (req.query as { number?: string }).number ?? "");
  });

  app.post("/api/transfers/:id/documents/:kind/read", async (req, reply) => {
    const kind = kindOf(req, reply);
    const id = kind && (await requireTransfer(req, reply));
    if (!id || !kind) return;
    return (await rereadTransferDocument(id, kind)) ?? reply.code(404).send({ error: "That fiche hasn't been uploaded for this transfer." });
  });
}
