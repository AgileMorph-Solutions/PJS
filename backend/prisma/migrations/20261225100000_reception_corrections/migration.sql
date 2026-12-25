-- Price Approval's corrections to a truck's reception details (25 Dec 2026), kept as form submissions: the message saying why,
-- and the values as recorded when it was sent, so the Warehouse Incharge reads "was → corrected to" and an approval can refuse
-- to overwrite a value changed in between. Null on every other submission.
ALTER TABLE "FormSubmission" ADD COLUMN "message" TEXT, ADD COLUMN "previousValues" JSONB;
