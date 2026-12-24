-- The numbers of a BKT's two CCA fiches, recorded on the BKT so one can be typed when the fiche can't be scanned (24 Dec 2026).
ALTER TABLE "TransferRequest" ADD COLUMN "sourceFicheNo" TEXT, ADD COLUMN "transferFicheNo" TEXT;

-- Until now the number lived only in what was read off the uploaded file: carry it over, written the same way (digits, no
-- leading zeros; contract normalizeFicheNumber).
UPDATE "TransferRequest" t SET "sourceFicheNo" = n.num
FROM (SELECT "transferId", ltrim(regexp_replace("reading"->>'ficheNumber', '\s', '', 'g'), '0') AS num FROM "TransferDocument"
      WHERE "kind" = 'source' AND "reading"->>'isCcaTransferFiche' = 'true') n
WHERE n."transferId" = t."id" AND n.num ~ '^[0-9]+$';

UPDATE "TransferRequest" t SET "transferFicheNo" = n.num
FROM (SELECT "transferId", ltrim(regexp_replace("reading"->>'ficheNumber', '\s', '', 'g'), '0') AS num FROM "TransferDocument"
      WHERE "kind" = 'transfer' AND "reading"->>'isCcaTransferFiche' = 'true') n
WHERE n."transferId" = t."id" AND n.num ~ '^[0-9]+$';
