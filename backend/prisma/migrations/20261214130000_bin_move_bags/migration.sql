-- How many bags a move between Bins took (14 Dec 2026, user). Empty when nobody counted them.
ALTER TABLE "BinMove" ADD COLUMN "bags" INTEGER;
