"use server";

import { getDictionary } from "@/i18n/get-dictionary";
import { periodName, tierName } from "@/lib/plan-names";
import { stripeCouponMonths } from "@/lib/founding";
import { getRequestLocale } from "@/i18n/request-locale";
import { format } from "@/i18n/format";
import { db } from "@/lib/db";
import { createSubscriptionPaymentPage, isPayPlusConfigured } from "@/lib/payplus";
import { createSubscriptionCheckoutSession, isStripeConfigured } from "@/lib/stripe";
import { hasCompletedPaymentSetup } from "@/lib/subscription";
import { getSystemSettings } from "@/lib/system-settings";
import { asLocale } from "@/i18n/config";

export async function startPayment(
  setupToken: string,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const t = await getDictionary(await getRequestLocale());
  const e = t.errors;

  const sub = await db.clinicSubscription.findUnique({
    where: { setupToken },
    select: {
      id: true,
      plan: true,
      tier: true,
      priceMinor: true,
      currency: true,
      status: true,
      provider: true,
      trialDays: true,
      isFounding: true,
      regularPriceMinor: true,
      recurringToken: true,
      billingPaused: true,
      stripeSubscriptionId: true,
      dentist: { select: { clinicName: true, email: true, locale: true } },
    },
  });
  if (!sub) return { ok: false, error: e.invalidLink };
  // Billing is switched off, or this account is comped: no payment page opens.
  // Registration and approval do not come through here, so they keep working.
  if (sub.billingPaused) return { ok: false, error: e.subscriptionAlreadyActive };
  if (!(await getSystemSettings()).billingLive) {
    return { ok: false, error: e.paymentsNotConfigured };
  }
  // hasCompletedPaymentSetup alone would miss an ACTIVE PayPlus row whose
  // recurringToken is null (the return page's own fallback-activation path
  // never receives one, and an admin-created complimentary subscription is
  // created this way directly) — OR the plain ACTIVE check back in so such a
  // clinic can't be charged a second time.
  if (hasCompletedPaymentSetup(sub) || sub.status === "ACTIVE") {
    return { ok: false, error: e.subscriptionAlreadyActive };
  }
  // Never open a payment page for an amount we can't read. Defaulting to 0
  // would present the clinic a free checkout and mark the setup complete.
  if (sub.priceMinor === null || sub.currency === null) {
    console.error("startPayment: subscription has no price", { subscriptionId: sub.id });
    return { ok: false, error: e.subscriptionMisconfigured };
  }
  // The free tier has nothing to pay. Its setup token still exists (every
  // subscription gets one), so a stray link must not open a ₪0 checkout.
  if (sub.priceMinor === 0) {
    return { ok: false, error: e.subscriptionAlreadyActive };
  }

  // The payment line item is built from the CLINIC's own saved locale, not
  // the ambient request locale — a Hebrew clinic must always see a Hebrew
  // line item on its checkout, even if this action is ever reached from a
  // different locale segment than the one the clinic registered under.
  const clinicT = await getDictionary(asLocale(sub.dentist.locale));
  const itemName = format(clinicT.clinics.itemSubscription, {
    tier: tierName(clinicT, sub.tier),
    plan: periodName(clinicT, sub.plan),
  });

  if (sub.provider === "STRIPE") {
    if (!isStripeConfigured()) {
      return { ok: false, error: e.paymentsNotConfigured };
    }
    try {
      const founding = sub.isFounding && sub.regularPriceMinor !== null;
      const { url } = await createSubscriptionCheckoutSession({
        setupToken,
        amountMinor: founding ? sub.regularPriceMinor! : sub.priceMinor,
        discount: founding
          ? {
              amountOffMinor: sub.regularPriceMinor! - sub.priceMinor,
              months: stripeCouponMonths(sub.trialDays, sub.plan),
            }
          : undefined,
        currency: sub.currency,
        trialDays: sub.trialDays,
        intervalMonths: sub.plan === "MONTHLY" ? 1 : 12,
        clinicName: sub.dentist.clinicName,
        email: sub.dentist.email,
        itemName,
      });
      return { ok: true, url };
    } catch (err) {
      console.error("startPayment (Stripe) failed:", err);
      return { ok: false, error: e.paymentPageFailed };
    }
  }

  // provider === "PAYPLUS" — existing behavior, unchanged.
  if (!isPayPlusConfigured()) {
    return { ok: false, error: e.paymentsNotConfigured };
  }
  try {
    const { url, pageRequestUid } = await createSubscriptionPaymentPage({
      subscriptionId: sub.id,
      setupToken,
      amountMinor: sub.priceMinor,
      currency: sub.currency,
      clinicName: sub.dentist.clinicName,
      email: sub.dentist.email,
      itemName,
    });
    // Persist the page_request_uid so the return page can actively verify the
    // charge with PayPlus (getPageRequestStatus) instead of trusting the URL.
    await db.clinicSubscription.update({ where: { id: sub.id }, data: { pageRequestUid } });
    return { ok: true, url };
  } catch (err) {
    console.error("startPayment failed:", err);
    return { ok: false, error: e.paymentPageFailed };
  }
}
