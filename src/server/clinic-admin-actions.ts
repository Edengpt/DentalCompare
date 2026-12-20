"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/server/admin";
import { audit } from "@/lib/audit";
import { getDictionary } from "@/i18n/get-dictionary";
import { getRequestLocale } from "@/i18n/request-locale";
import { currentYearMonth } from "@/lib/date";
import { getSubscriptionPricing } from "@/lib/subscription-pricing";
import { getSystemSettings } from "@/lib/system-settings";
import { foundingPriceMinor } from "@/lib/founding";
import { trialEndFrom } from "@/lib/subscription";
import { fallBackToFree } from "@/server/subscriptions";
import {
  BONUS_REQUESTS,
  extendedTrialEnd,
  foundingOff,
  foundingOn,
  isOverridableTier,
  isTrialExtension,
} from "@/lib/admin-clinic-rules";

export type ClinicActionResult = { ok: true } | { ok: false; error: string };

/**
 * One loader for every per-clinic action, so each starts from the same facts and
 * the same "no such clinic" answer.
 */
async function load(dentistId: string) {
  const e = (await getDictionary(await getRequestLocale())).errors;
  const admin = await requireAdmin();
  const dentist = await db.dentist.findUnique({
    where: { id: dentistId },
    select: {
      id: true,
      isActive: true,
      approvedAt: true,
      licenceVerifiedAt: true,
      licenceVerifiedBy: true,
      subscription: {
        select: {
          id: true,
          tier: true,
          plan: true,
          status: true,
          provider: true,
          priceMinor: true,
          currency: true,
          regularPriceMinor: true,
          isFounding: true,
          recurringToken: true,
          trialEndsAt: true,
          trialDays: true,
          trialEndedUnbilledAt: true,
          billingPaused: true,
        },
      },
    },
  });
  return { e, admin, dentist };
}

function done(dentistId: string): ClinicActionResult {
  revalidatePath("/admin/dentists");
  revalidatePath(`/admin/dentists/${dentistId}`);
  return { ok: true };
}

/** Hide a live clinic from patients without touching its records or quote history, or bring it back. */
export async function setClinicSuspended(
  dentistId: string,
  suspended: boolean,
): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  if (!dentist) return { ok: false, error: e.clinicNotFound };
  // A clinic that was never approved is "inactive" because it is waiting, not
  // because it was suspended; approving is a different action with a licence check.
  if (!dentist.approvedAt) return { ok: false, error: e.adminNotApprovedYet };
  await db.dentist.update({ where: { id: dentistId }, data: { isActive: !suspended } });
  await audit({
    actor: admin.email,
    action: suspended ? "clinic.suspend" : "clinic.unsuspend",
    entity: "Dentist",
    entityId: dentistId,
  });
  return done(dentistId);
}

/**
 * The verified badge is the licence stamp, so this sets or clears it. Clearing it
 * takes the clinic out of the directory too: "every listed clinic has had its
 * documents seen" is the platform's promise, and this is the single field that
 * enforces it.
 */
export async function setVerifiedBadge(dentistId: string, on: boolean): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  if (!dentist) return { ok: false, error: e.clinicNotFound };
  if (!dentist.approvedAt) return { ok: false, error: e.adminNotApprovedYet };
  await db.dentist.update({
    where: { id: dentistId },
    data: on
      ? { licenceVerifiedAt: new Date(), licenceVerifiedBy: admin.email }
      : { licenceVerifiedAt: null, licenceVerifiedBy: null },
  });
  await audit({
    actor: admin.email,
    action: on ? "clinic.verify" : "clinic.unverify",
    entity: "Dentist",
    entityId: dentistId,
    metadata: {
      previousVerifiedBy: dentist.licenceVerifiedBy,
      previousVerifiedAt: dentist.licenceVerifiedAt?.toISOString() ?? null,
    },
  });
  return done(dentistId);
}

/** List price of a tier for this clinic's provider, in the period it chose. */
async function listPrice(sub: { provider: "PAYPLUS" | "STRIPE"; plan: "MONTHLY" | "YEARLY" }, tier: "BASIC" | "PRO") {
  const row = await getSubscriptionPricing(sub.provider, tier);
  return {
    row,
    list: sub.plan === "MONTHLY" ? row.monthlyPriceMinor : row.yearlyPriceMinor,
  };
}

/**
 * Manual founding override. Not limited by the founding cap: this is the admin
 * giving a clinic the offer, not the clinic claiming a place. Refused once a
 * card is saved, because the price on the subscription is what is charged and
 * changing it silently would change an agreed charge.
 */
export async function setFoundingClinic(dentistId: string, on: boolean): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  const sub = dentist?.subscription;
  if (!dentist || !sub) return { ok: false, error: e.clinicNoSubscription };
  if (sub.tier === "FREE" || sub.tier === "FEATURED") return { ok: false, error: e.adminNeedsPaidPlan };
  if (sub.recurringToken) return { ok: false, error: e.adminClinicAlreadyBilling };
  if (sub.isFounding === on) return done(dentistId);

  if (on) {
    const { list } = await listPrice(sub, sub.tier);
    await db.clinicSubscription.update({ where: { id: sub.id }, data: foundingOn(list, sub.currency) });
  } else {
    await db.clinicSubscription.update({ where: { id: sub.id }, data: foundingOff(sub) });
  }
  await audit({
    actor: admin.email,
    action: on ? "clinic.founding_on" : "clinic.founding_off",
    entity: "ClinicSubscription",
    entityId: sub.id,
    metadata: { dentistId, priceMinor: sub.priceMinor },
  });
  return done(dentistId);
}

/** Set the clinic's active plan by hand. FEATURED is not accepted, whatever the UI sends. */
export async function overrideClinicPlan(dentistId: string, tier: string): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  if (!isOverridableTier(tier)) return { ok: false, error: e.adminInvalidInput };
  const sub = dentist?.subscription;
  if (!dentist || !sub) return { ok: false, error: e.clinicNoSubscription };
  if (sub.tier === tier) return done(dentistId);

  if (tier === "FREE") {
    if (!(await fallBackToFree(sub.id))) return { ok: false, error: e.adminInvalidInput };
  } else {
    const { row, list } = await listPrice(sub, tier);
    const founding = sub.isFounding && sub.regularPriceMinor !== null;
    const wasFree = sub.tier === "FREE";
    const settings = await getSystemSettings();
    await db.clinicSubscription.update({
      where: { id: sub.id },
      data: {
        tier,
        monthlyRequestCap: row.monthlyRequestCap,
        priceMinor: founding ? foundingPriceMinor(list, sub.currency) : list,
        regularPriceMinor: founding ? list : null,
        // A clinic coming up from Free has no trial running: it gets one, armed
        // when the site is still closed to patients.
        ...(wasFree
          ? {
              status: "TRIALING" as const,
              trialEndsAt: settings.preLaunchMode ? null : trialEndFrom(new Date(), sub.trialDays),
              trialEndedUnbilledAt: null,
            }
          : {}),
      },
    });
  }
  await audit({
    actor: admin.email,
    action: "clinic.override_plan",
    entity: "ClinicSubscription",
    entityId: sub.id,
    metadata: { dentistId, from: sub.tier, to: tier },
  });
  return done(dentistId);
}

/** Add 14 or 30 days to a clinic's free trial, restarting a lapsed one from today. */
export async function extendClinicTrial(dentistId: string, days: number): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  if (!isTrialExtension(days)) return { ok: false, error: e.adminInvalidInput };
  const sub = dentist?.subscription;
  if (!dentist || !sub) return { ok: false, error: e.clinicNoSubscription };
  if (sub.status === "PENDING") return { ok: false, error: e.adminNotApprovedYet };
  if (sub.tier === "FREE") return { ok: false, error: e.adminNeedsPaidPlan };
  // A clinic with a saved card is a paying customer, not a trial.
  if (sub.recurringToken && sub.status === "ACTIVE") {
    return { ok: false, error: e.adminClinicAlreadyBilling };
  }

  if (sub.status === "TRIALING" && sub.trialEndsAt === null) {
    // Armed and waiting for launch: the trial has no end date yet, so it gets longer.
    await db.clinicSubscription.update({
      where: { id: sub.id },
      data: { trialDays: sub.trialDays + days },
    });
  } else {
    await db.clinicSubscription.update({
      where: { id: sub.id },
      data: {
        status: "TRIALING",
        trialEndsAt: extendedTrialEnd(new Date(), sub.trialEndsAt, days),
        trialEndedUnbilledAt: null,
        canceledAt: null,
      },
    });
  }
  await audit({
    actor: admin.email,
    action: "clinic.extend_trial",
    entity: "ClinicSubscription",
    entityId: sub.id,
    metadata: { dentistId, days },
  });
  return done(dentistId);
}

/** One-off extra requests for the current month only. */
export async function grantBonusRequests(dentistId: string): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  if (!dentist?.subscription) return { ok: false, error: e.clinicNoSubscription };
  const yearMonth = currentYearMonth();
  await db.monthlyRequestUsage.upsert({
    where: { dentistId_yearMonth: { dentistId, yearMonth } },
    create: { dentistId, yearMonth, count: 0, bonus: BONUS_REQUESTS },
    update: { bonus: { increment: BONUS_REQUESTS } },
  });
  await audit({
    actor: admin.email,
    action: "clinic.bonus_requests",
    entity: "Dentist",
    entityId: dentistId,
    metadata: { yearMonth, added: BONUS_REQUESTS },
  });
  return done(dentistId);
}

/** Zero this month's request counter without touching the plan. */
export async function resetMonthlyRequests(dentistId: string): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  if (!dentist?.subscription) return { ok: false, error: e.clinicNoSubscription };
  const yearMonth = currentYearMonth();
  const before = await db.monthlyRequestUsage.findUnique({
    where: { dentistId_yearMonth: { dentistId, yearMonth } },
    select: { count: true },
  });
  await db.monthlyRequestUsage.upsert({
    where: { dentistId_yearMonth: { dentistId, yearMonth } },
    create: { dentistId, yearMonth, count: 0 },
    update: { count: 0 },
  });
  await audit({
    actor: admin.email,
    action: "clinic.reset_monthly_requests",
    entity: "Dentist",
    entityId: dentistId,
    metadata: { yearMonth, previousCount: before?.count ?? 0 },
  });
  return done(dentistId);
}

/** Comp the account: it is never charged, alerted on or sent to a payment page. */
export async function setBillingPaused(dentistId: string, paused: boolean): Promise<ClinicActionResult> {
  const { e, admin, dentist } = await load(dentistId);
  const sub = dentist?.subscription;
  if (!dentist || !sub) return { ok: false, error: e.clinicNoSubscription };
  await db.clinicSubscription.update({ where: { id: sub.id }, data: { billingPaused: paused } });
  await audit({
    actor: admin.email,
    action: paused ? "clinic.billing_pause" : "clinic.billing_resume",
    entity: "ClinicSubscription",
    entityId: sub.id,
    metadata: { dentistId },
  });
  return done(dentistId);
}
