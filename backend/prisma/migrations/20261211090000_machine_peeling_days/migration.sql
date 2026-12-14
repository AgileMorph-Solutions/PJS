-- A day of machine peeling and grading (11 Dec 2026), the Daily production report's High Care Process tab, per production run.
CREATE TABLE "MachinePeelingDay" (
    "id" SERIAL NOT NULL,
    "batchCode" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "inputKg" TEXT NOT NULL,
    "peeled" JSONB NOT NULL,
    "graded" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MachinePeelingDay_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MachinePeelingDay_batchCode_date_key" ON "MachinePeelingDay"("batchCode", "date");
ALTER TABLE "MachinePeelingDay" ADD CONSTRAINT "MachinePeelingDay_batchCode_fkey" FOREIGN KEY ("batchCode") REFERENCES "ProductionBatch"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MachinePeelingDay" ADD CONSTRAINT "MachinePeelingDay_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
