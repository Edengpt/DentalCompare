import { getSubscriptionPricing } from "@/lib/subscription-pricing";
import { foundingPriceMinor } from "@/lib/founding";
import { foundingSlotsLeft } from "@/server/founding";
import type { PlanOffer, TierOffer } from "@/components/clinics/plan-picker";

type Row = Awaited<ReturnType<typeof getSubscriptionPricing>>;

function tierOffer(row: Row, foundingLeft: number): TierOffer {
  return {
    cap: row.monthlyRequestCap,
    monthlyMinor: row.monthlyPriceMinor,
    yearlyMinor: row.yearlyPriceMinor,
    founding:
      foundingLeft > 0
        ? {
            monthlyMinor: foundingPriceMinor(row.monthlyPriceMinor, row.currency),
            yearlyMinor: foundingPriceMinor(row.yearlyPriceMinor, row.currency),
          }
        : null,
  };
}

async function offerFor(
  provider: "PAYPLUS" | "STRIPE",
  foundingLeft: number,
): Promise<PlanOffer> {
  const [free, basic, pro] = await Promise.all([
    getSubscriptionPricing(provider, "FREE"),
    getSubscriptionPricing(provider, "BASIC"),
    getSubscriptionPricing(provider, "PRO"),
  ]);
  return {
    currency: basic.currency,
    freeCap: free.monthlyRequestCap,
    // Each paid row carries its own trialDays; the cards and the terms name
    // one trial, so the two paid rows are kept equal (see the 2026-10-16
    // pricing migration). Basic's is the one shown.
    trialDays: basic.trialDays,
    BASIC: tierOffer(basic, foundingLeft),
    PRO: tierOffer(pro, foundingLeft),
  };
}

/**
 * Both providers' offers plus the founding places left, read from the same
 * SubscriptionPricing rows the registration form charges from. The join page
 * and the public pricing page both read through here, so a price changed in the
 * admin area changes in both places and a price can never be written twice.
 */
export async function getPlanOffers(): Promise<{
  pricing: Record<"PAYPLUS" | "STRIPE", PlanOffer>;
  foundingLeft: number;
}> {
  const foundingLeft = await foundingSlotsLeft();
  const [PAYPLUS, STRIPE] = await Promise.all([
    offerFor("PAYPLUS", foundingLeft),
    offerFor("STRIPE", foundingLeft),
  ]);
  return { pricing: { PAYPLUS, STRIPE }, foundingLeft };
}
