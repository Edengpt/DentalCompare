-- Cache and usage record for the patient's "explain my treatment plan" button.
-- Bookkeeping only: the explanation itself is stored encrypted in the private
-- blob store under the request's folder.
CREATE TABLE "TreatmentExplanation" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "resultBlobUrl" TEXT,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentExplanation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TreatmentExplanation_cache_key" ON "TreatmentExplanation"("requestId", "fileUrl", "language");
CREATE INDEX "TreatmentExplanation_createdAt_idx" ON "TreatmentExplanation"("createdAt");
CREATE INDEX "TreatmentExplanation_completedAt_idx" ON "TreatmentExplanation"("completedAt");

ALTER TABLE "TreatmentExplanation" ADD CONSTRAINT "TreatmentExplanation_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;
