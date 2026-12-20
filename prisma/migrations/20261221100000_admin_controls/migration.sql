-- Admin controls: runtime system settings, comped billing, one-off bonus quota.
-- Every statement is idempotent and every default keeps today's behaviour.

CREATE TABLE IF NOT EXISTS "SystemSetting" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "preLaunchMode" BOOLEAN NOT NULL DEFAULT false,
    "billingLive" BOOLEAN NOT NULL DEFAULT false,
    "foundingCap" INTEGER NOT NULL DEFAULT 50,
    "foundingPaused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedBy" TEXT,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("id")
);

INSERT INTO "SystemSetting" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "ClinicSubscription" ADD COLUMN IF NOT EXISTS "billingPaused" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "MonthlyRequestUsage" ADD COLUMN IF NOT EXISTS "bonus" INTEGER NOT NULL DEFAULT 0;
