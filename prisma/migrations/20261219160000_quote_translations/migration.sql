-- A clinic's quote (free text and attached documents) read in the patient's
-- language. Bookkeeping only: the translation itself is stored encrypted in the
-- private blob store under the request's folder.
CREATE TABLE "QuoteTranslation" (
    "id" TEXT NOT NULL,
    "requestDentistId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "resultBlobUrl" TEXT,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuoteTranslation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QuoteTranslation_cache_key" ON "QuoteTranslation"("requestDentistId", "language", "contentHash");
CREATE INDEX "QuoteTranslation_createdAt_idx" ON "QuoteTranslation"("createdAt");
CREATE INDEX "QuoteTranslation_completedAt_idx" ON "QuoteTranslation"("completedAt");

ALTER TABLE "QuoteTranslation" ADD CONSTRAINT "QuoteTranslation_requestDentistId_fkey" FOREIGN KEY ("requestDentistId") REFERENCES "RequestDentist"("id") ON DELETE CASCADE ON UPDATE CASCADE;
