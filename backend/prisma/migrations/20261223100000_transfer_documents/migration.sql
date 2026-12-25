-- A BKT's two CCA fiches (23 Dec 2026): the source / reference fiche and the new transfer fiche, kept once on the BKT.
CREATE TABLE "TransferDocument" (
    "transferId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedById" TEXT,
    "reading" JSONB,
    "readAt" TIMESTAMP(3),
    "readModel" TEXT,
    "readError" TEXT,

    CONSTRAINT "TransferDocument_pkey" PRIMARY KEY ("transferId","kind")
);

ALTER TABLE "TransferDocument" ADD CONSTRAINT "TransferDocument_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "TransferRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TransferDocument" ADD CONSTRAINT "TransferDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
