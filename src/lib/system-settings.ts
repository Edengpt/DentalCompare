import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { FOUNDING_SLOTS } from "@/lib/founding";

export type SystemSettings = {
  preLaunchMode: boolean;
  billingLive: boolean;
  foundingCap: number;
  foundingPaused: boolean;
};

/**
 * What a missing row means. Each default keeps the behaviour from before the
 * switches existed, except `billingLive`: money stays off until someone turns
 * it on on purpose.
 */
export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  preLaunchMode: false,
  billingLive: false,
  foundingCap: FOUNDING_SLOTS,
  foundingPaused: false,
};

/**
 * The runtime switches, read fresh on every call so a change an admin makes
 * governs the very next request. Never cached: a stale "billing is live" is the
 * expensive kind of wrong.
 */
export async function getSystemSettings(
  client: Prisma.TransactionClient | typeof db = db,
): Promise<SystemSettings> {
  const row = await client.systemSetting.findUnique({ where: { id: "singleton" } });
  if (!row) return DEFAULT_SYSTEM_SETTINGS;
  return {
    preLaunchMode: row.preLaunchMode,
    billingLive: row.billingLive,
    foundingCap: row.foundingCap,
    foundingPaused: row.foundingPaused,
  };
}
