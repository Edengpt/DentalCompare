-- Default free trial for newly registering clinics: 100 days (was 30).
-- Only the price list changes. A clinic that already registered keeps the
-- trialDays it saw and agreed to on its own subscription row.
-- Safe to run more than once.
UPDATE "SubscriptionPricing"
SET "trialDays" = 100,
    "updatedBy" = 'migration:2026-12-22-trial-100-days'
WHERE "trialDays" <> 100;
