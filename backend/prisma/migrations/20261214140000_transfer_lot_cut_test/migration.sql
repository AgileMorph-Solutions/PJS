-- A transfer lot's cut test (14 Dec 2026): the grams of a 1000 g sample, as the Bouaké dispatch sheet records them.
-- KOR stays a column: worked out from these grams on save; lots from before keep their typed KOR.
ALTER TABLE "TransferLot" ADD COLUMN "goodKernelG" DECIMAL(65,30),
ADD COLUMN "immatureG" DECIMAL(65,30),
ADD COLUMN "spottedG" DECIMAL(65,30),
ADD COLUMN "rejectionG" DECIMAL(65,30),
ADD COLUMN "voidG" DECIMAL(65,30),
ADD COLUMN "oilG" DECIMAL(65,30),
ADD COLUMN "shellG" DECIMAL(65,30);
