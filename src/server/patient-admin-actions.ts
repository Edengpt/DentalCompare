"use server";

import { revalidatePath } from "next/cache";
import { clerkClient } from "@clerk/nextjs/server";
import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { db } from "@/lib/db";
import { requireAdmin } from "@/server/admin";
import { audit } from "@/lib/audit";
import { getDictionary } from "@/i18n/get-dictionary";
import { getRequestLocale } from "@/i18n/request-locale";
import { purgeUserMedicalData } from "@/server/request-files";

export type PatientActionResult = { ok: true } | { ok: false; error: string };

/**
 * Permanently delete a patient: the same thing the patient's own "delete my
 * account" does, started by an admin.
 *
 * The admin has to type the patient's email, because this cannot be undone.
 * The order is the one the Clerk `user.deleted` webhook already uses, so the two
 * paths cannot disagree: medical files and notes first (if that fails nothing
 * else happens, and a retry is safe), then the sign-in account, then the row.
 * The patient's requests stay as detached records with no medical content (the
 * foreign key is SET NULL), which is what the accounting trail needs.
 */
export async function deletePatient(userId: string, confirmEmail: string): Promise<PatientActionResult> {
  const e = (await getDictionary(await getRequestLocale())).errors;
  const admin = await requireAdmin();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, clerkUserId: true, email: true, _count: { select: { requests: true } } },
  });
  if (!user) return { ok: false, error: e.patientNotFound };
  if (
    typeof confirmEmail !== "string" ||
    confirmEmail.trim().toLowerCase() !== user.email.trim().toLowerCase()
  ) {
    return { ok: false, error: e.adminDeleteEmailMismatch };
  }

  let filesRemoved: number;
  try {
    filesRemoved = await purgeUserMedicalData(user.clerkUserId);
  } catch (err) {
    console.error(`deletePatient: could not remove files for ${userId}:`, err);
    return { ok: false, error: e.deleteFailed };
  }

  try {
    const client = await clerkClient();
    await client.users.deleteUser(user.clerkUserId);
  } catch (err) {
    // Already gone from Clerk is the state we want.
    if (!(isClerkAPIResponseError(err) && err.status === 404)) {
      console.error(`deletePatient: could not delete sign-in account for ${userId}:`, err);
      return { ok: false, error: e.adminDeleteAccountFailed };
    }
  }

  await db.user.deleteMany({ where: { id: userId } });
  await audit({
    actor: admin.email,
    action: "patient.delete",
    entity: "User",
    entityId: userId,
    metadata: { email: user.email, requestsDetached: user._count.requests, filesRemoved },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}
