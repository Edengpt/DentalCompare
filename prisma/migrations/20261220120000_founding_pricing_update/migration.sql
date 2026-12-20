-- Pre-launch pricing alignment (2026-12-20).
--
-- Basic: $79 / ₪289 a month, $790 / ₪2,890 a year.
-- Pro:   $129 / ₪469 a month, $1,290 / ₪4,690 a year.
-- A year is still ten months (two free). Featured is unchanged and still not
-- sold anywhere.
--
-- Only list prices change. Request caps and trial days stay as they are, and so
-- do subscriptions that already exist: every ClinicSubscription keeps the
-- price it was created with.

UPDATE "SubscriptionPricing" AS sp
SET "monthlyPriceMinor" = v.monthly,
    "yearlyPriceMinor" = v.yearly,
    "updatedBy" = 'migration:2026-12-20-pricing'
FROM (VALUES
  ('PAYPLUS'::"SubscriptionProvider", 'BASIC'::"SubscriptionTier", 28900, 289000),
  ('PAYPLUS'::"SubscriptionProvider", 'PRO'::"SubscriptionTier", 46900, 469000),
  ('STRIPE'::"SubscriptionProvider", 'BASIC'::"SubscriptionTier", 7900, 79000),
  ('STRIPE'::"SubscriptionProvider", 'PRO'::"SubscriptionTier", 12900, 129000)
) AS v(provider, tier, monthly, yearly)
WHERE sp."provider" = v.provider AND sp."tier" = v.tier;
