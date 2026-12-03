-- "Stacking" on Other warehouse activities (3 Dec 2026): bags stacked into a small stack within the same Bin, a number of bags
-- like destacking. Text like every stage column. A Bin's own entries (BinActivityEntry.values) are JSON and need no column.
ALTER TABLE "OtherActivity" ADD COLUMN "stacking" TEXT;
