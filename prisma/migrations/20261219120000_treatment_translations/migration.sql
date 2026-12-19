-- Treatment-plan translations into the clinic's language. Status and
-- bookkeeping only: the translated content is stored encrypted in the private
-- blob store under the request's folder.
CREATE TYPE "TranslationStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'NEEDS_REVIEW', 'FAILED');

CREATE TABLE "TreatmentTranslation" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "targetLanguage" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "status" "TranslationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "startedByDentistId" TEXT,
    "completedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "resultBlobUrl" TEXT,
    "sourceLanguage" TEXT,
    "requiresHumanReview" BOOLEAN NOT NULL DEFAULT false,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentTranslation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TreatmentTranslation_cache_key" ON "TreatmentTranslation"("requestId", "fileSha256", "targetLanguage", "schemaVersion");
CREATE INDEX "TreatmentTranslation_status_nextAttemptAt_idx" ON "TreatmentTranslation"("status", "nextAttemptAt");
CREATE INDEX "TreatmentTranslation_startedByDentistId_completedAt_idx" ON "TreatmentTranslation"("startedByDentistId", "completedAt");

ALTER TABLE "TreatmentTranslation" ADD CONSTRAINT "TreatmentTranslation_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;
