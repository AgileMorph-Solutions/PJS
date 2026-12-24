-- Where the RCN on a BKT comes from (24 Dec 2026), picked from Masters > Origins like a truck's ORIGIN at reception. Null on BKTs made before.
ALTER TABLE "TransferRequest" ADD COLUMN "origin" TEXT;
