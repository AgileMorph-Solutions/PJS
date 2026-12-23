-- Packing & dispatch (21 Dec 2026): pouches packed, and pouches leaving them on a contract or opened again.
CREATE TABLE "PackedLine" (
    "id" SERIAL NOT NULL,
    "batchCode" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "productCode" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "factoryBin" TEXT NOT NULL,
    "lotCode" TEXT,
    "pouches" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PackedLine_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PackedOut" (
    "id" SERIAL NOT NULL,
    "packedId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "contractNo" TEXT,
    "pouches" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PackedOut_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PackedLine_batchCode_idx" ON "PackedLine"("batchCode");
CREATE INDEX "PackedLine_lotCode_idx" ON "PackedLine"("lotCode");
CREATE INDEX "PackedOut_packedId_idx" ON "PackedOut"("packedId");
ALTER TABLE "PackedLine" ADD CONSTRAINT "PackedLine_batchCode_fkey" FOREIGN KEY ("batchCode") REFERENCES "ProductionBatch"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PackedLine" ADD CONSTRAINT "PackedLine_lotCode_fkey" FOREIGN KEY ("lotCode") REFERENCES "FactoryLot"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PackedLine" ADD CONSTRAINT "PackedLine_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PackedOut" ADD CONSTRAINT "PackedOut_packedId_fkey" FOREIGN KEY ("packedId") REFERENCES "PackedLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PackedOut" ADD CONSTRAINT "PackedOut_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
