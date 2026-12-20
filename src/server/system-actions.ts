"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/server/admin";
import { audit } from "@/lib/audit";
import { getDictionary } from "@/i18n/get-dictionary";
import { getRequestLocale } from "@/i18n/request-locale";
import { trialEndFrom } from "@/lib/subscription";

export type SystemActionResult = { ok: true; armed?: number } | { ok: false; error: string };

const FOUNDING_CAP_MAX = 1000;

async function save(
  adminEmail: string,
  data: {
    preLaunchMode?: boolean;
    billingLive?: boolean;
    foundingCap?: number;
    foundingPaused?: boolean;
  },
) {
  await db.systemSetting.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", ...data, updatedBy: adminEmail },
    update: { ...data, updatedBy: adminEmail },
  });
}

/**
 * Pre-launch mode. On: patients cannot send requests, and a clinic approved from
 * now on is armed (listed, trial not started). Off: the site is open, and every
 * armed trial starts today — a clinic gets its full trial days from the launch,
 * not from an approval that happened to a closed site.
 */
export async function setPreLaunchMode(on: boolean): Promise<SystemActionResult> {
  const e = (await getDictionary(await getRequestLocale())).errors;
  const admin = await requireAdmin();
  if (typeof on !== "boolean") return { ok: false, error: e.adminInvalidInput };

  let armed = 0;
  if (!on) {
    const now = new Date();
    const waiting = await db.clinicSubscription.findMany({
      where: { status: "TRIALING", trialEndsAt: null, tier: { not: "FREE" } },
      select: { id: true, trialDays: true },
    });
    await db.$transaction([
      db.systemSetting.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", preLaunchMode: false, updatedBy: admin.email },
        update: { preLaunchMode: false, updatedBy: admin.email },
      }),
      ...waiting.map((s) =>
        db.clinicSubscription.update({
          where: { id: s.id },
          data: { trialEndsAt: trialEndFrom(now, s.trialDays) },
        }),
      ),
    ]);
    armed = waiting.length;
  } else {
    await save(admin.email, { preLaunchMode: true });
  }

  await audit({
    actor: admin.email,
    action: "system.pre_launch_mode",
    entity: "SystemSetting",
    entityId: "singleton",
    metadata: { preLaunchMode: on, trialsStarted: armed },
  });
  revalidatePath("/admin/system");
  return { ok: true, armed };
}

/** Billing live. Off keeps self-serve onboarding working but opens no payment page and charges nobody. */
export async function setBillingLive(on: boolean): Promise<SystemActionResult> {
  const e = (await getDictionary(await getRequestLocale())).errors;
  const admin = await requireAdmin();
  if (typeof on !== "boolean") return { ok: false, error: e.adminInvalidInput };
  await save(admin.email, { billingLive: on });
  await audit({
    actor: admin.email,
    action: "system.billing_live",
    entity: "SystemSetting",
    entityId: "singleton",
    metadata: { billingLive: on },
  });
  revalidatePath("/admin/system");
  return { ok: true };
}

/** Founding places: how many exist, and whether new ones are being given out. */
export async function setFoundingControl(input: {
  cap?: number;
  paused?: boolean;
}): Promise<SystemActionResult> {
  const e = (await getDictionary(await getRequestLocale())).errors;
  const admin = await requireAdmin();
  const data: { foundingCap?: number; foundingPaused?: boolean } = {};
  if (input.cap !== undefined) {
    if (!Number.isInteger(input.cap) || input.cap < 0 || input.cap > FOUNDING_CAP_MAX) {
      return { ok: false, error: e.adminInvalidInput };
    }
    data.foundingCap = input.cap;
  }
  if (input.paused !== undefined) {
    if (typeof input.paused !== "boolean") return { ok: false, error: e.adminInvalidInput };
    data.foundingPaused = input.paused;
  }
  if (Object.keys(data).length === 0) return { ok: false, error: e.adminInvalidInput };
  await save(admin.email, data);
  await audit({
    actor: admin.email,
    action: "system.founding_control",
    entity: "SystemSetting",
    entityId: "singleton",
    metadata: data,
  });
  revalidatePath("/admin/system");
  return { ok: true };
}
