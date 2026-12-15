-- RCN moved from one Bin of a warehouse to another (14 Dec 2026, user).
CREATE TABLE "BinMove" (
    "id" SERIAL NOT NULL,
    "warehouse" TEXT NOT NULL,
    "fromBin" TEXT NOT NULL,
    "toBin" TEXT NOT NULL,
    "kg" DECIMAL(14,2) NOT NULL,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "BinMove_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BinMove_warehouse_idx" ON "BinMove"("warehouse");
ALTER TABLE "BinMove" ADD CONSTRAINT "BinMove_fromBin_fkey" FOREIGN KEY ("fromBin") REFERENCES "Bin"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BinMove" ADD CONSTRAINT "BinMove_toBin_fkey" FOREIGN KEY ("toBin") REFERENCES "Bin"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BinMove" ADD CONSTRAINT "BinMove_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
