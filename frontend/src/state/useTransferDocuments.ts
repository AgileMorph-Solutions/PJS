/**
 * A BKT's two CCA fiches (23 Dec 2026): the source / reference fiche and the new transfer fiche, on the BKT page and on each
 * reception of the truck. Each kind uploads and reads on its own, so one can be on its way while the other is shown. Warehouse
 * Incharge / admin only, like the routes behind it: it asks for nothing when `enabled` is false.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { TransferDocumentKind, TransferDocumentsView } from "@anagroci/contract/domain/transferDocuments";
import { api } from "../repository/api";
import { ficheFileProblem, messageOf, prepareFicheFile, retryFor, type FicheBusy, type FicheError, type FicheProgress } from "./useFiche";

type PerKind<T> = Partial<Record<TransferDocumentKind, T>>;

export function useTransferDocuments(transferId: string | undefined, enabled: boolean) {
  const [view, setView] = useState<TransferDocumentsView | null>(null);
  const [loadError, setLoadError] = useState<FicheError | null>(null);
  const [busy, setBusy] = useState<PerKind<FicheBusy>>({});
  const [progress, setProgress] = useState<PerKind<FicheProgress | null>>({});
  const [errors, setErrors] = useState<PerKind<FicheError | null>>({});
  const lastFile = useRef<PerKind<File>>({});
  const [loadCount, setLoadCount] = useState(0);

  useEffect(() => {
    if (!transferId || !enabled) { setView(null); return; }
    let alive = true;
    api.transferDocuments(transferId)
      .then((v) => { if (alive) { setView(v); setLoadError(null); } })
      .catch((e) => { if (alive) setLoadError({ message: `The transfer fiches couldn't be loaded. ${messageOf(e)}`, retry: "load" }); });
    return () => { alive = false; };
  }, [transferId, enabled, loadCount]);

  const run = useCallback(async (kind: TransferDocumentKind, what: Exclude<FicheBusy, null>, call: () => Promise<TransferDocumentsView>) => {
    setBusy((b) => ({ ...b, [kind]: what }));
    setErrors((e) => ({ ...e, [kind]: null }));
    try {
      setView(await call());
    } catch (e) {
      setErrors((x) => ({ ...x, [kind]: { message: messageOf(e), retry: retryFor(e, what) } }));
    } finally {
      setBusy((b) => ({ ...b, [kind]: null }));
      setProgress((p) => ({ ...p, [kind]: null }));
    }
  }, []);

  const upload = useCallback(async (kind: TransferDocumentKind, file: File) => {
    if (!transferId) return;
    lastFile.current[kind] = file;
    const wrongType = ficheFileProblem(file);
    if (wrongType) { setErrors((e) => ({ ...e, [kind]: { message: wrongType, retry: null } })); return; }
    const at = (p: FicheProgress) => setProgress((x) => ({ ...x, [kind]: p }));
    await run(kind, "upload", async () => {
      at({ phase: "preparing" });
      const { blob, name } = await prepareFicheFile(file);
      at({ phase: "sending", sent: 0 });
      return api.uploadTransferDocument(transferId, kind, blob, name, (sent) => at(sent >= 1 ? { phase: "reading" } : { phase: "sending", sent }));
    });
  }, [transferId, run]);

  const reread = useCallback((kind: TransferDocumentKind) => (transferId ? run(kind, "read", () => api.rereadTransferDocument(transferId, kind)) : Promise.resolve()), [transferId, run]);

  /** Does again what failed for this kind: the same file, or the same read. */
  const retry = useCallback((kind: TransferDocumentKind) => {
    const e = errors[kind];
    if (e?.retry === "upload" && lastFile.current[kind]) return void upload(kind, lastFile.current[kind]!);
    if (e?.retry === "read") return void reread(kind);
  }, [errors, upload, reread]);

  return {
    view, loaded: view !== null, loadError, busy, progress, errors, upload, reread, retry,
    reload: () => { setLoadError(null); setLoadCount((n) => n + 1); },
    dismissError: (kind: TransferDocumentKind) => setErrors((e) => ({ ...e, [kind]: null })),
  };
}

export type TransferDocumentsState = ReturnType<typeof useTransferDocuments>;
