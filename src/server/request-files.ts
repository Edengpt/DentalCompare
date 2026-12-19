import "server-only";
import { del } from "@vercel/blob";
import { db } from "@/lib/db";
import { requestBlobDir } from "@/lib/storage";
import { storeIdOfBlobUrl, tokenForBlobUrl } from "@/lib/blob-store";
import { logEvent } from "@/lib/log";
import { blobUrlsUnder } from "./blob-sweep";

/**
 * Every stored object that belongs to a request: the patient's treatment plan
 * and x-ray, the documents clinics attached to their quotes, and whatever else
 * sits in the request's folder without a row pointing at it (an upload whose
 * confirm step never ran, or a file the patient since replaced).
 *
 * The folder is swept in both of our stores: files uploaded before 2026-07-12
 * went to the PUBLIC store (the private one did not exist yet) and were never
 * moved, so an old request's leftovers can sit there.
 *
 * Throws if a store can't be listed — callers treat that as a failed delete.
 */
export async function requestBlobUrls(requestId: string): Promise<string[]> {
  const request = await db.request.findUnique({
    where: { id: requestId },
    select: {
      treatmentFileUrl: true,
      xrayFileUrl: true,
      requestDentists: { select: { attachments: { select: { blobUrl: true } } } },
    },
  });
  if (!request) return [];
  const quoteFiles = request.requestDentists.flatMap((rd) => rd.attachments.map((a) => a.blobUrl));
  const dir = requestBlobDir(requestId);
  const swept = await blobUrlsUnder(dir);
  const logoToken = process.env.LOGO_BLOB_READ_WRITE_TOKEN;
  const sweptPublic = logoToken ? await blobUrlsUnder(dir, logoToken) : [];
  return [
    ...new Set(
      [
        request.treatmentFileUrl,
        request.xrayFileUrl,
        ...quoteFiles,
        ...swept,
        ...sweptPublic,
      ].filter((u): u is string => Boolean(u)),
    ),
  ];
}

/**
 * Deletes the given objects, each with the token of the store it is in.
 *
 * One object that can't be deleted does not stop the rest: everything that
 * can go goes, and then the call throws. A deletion that half happened is
 * still reported as a failure the caller can retry, never as success, and a
 * retry is safe because deleting an object that is already gone is a no-op.
 *
 * It used to stop at the first failure. A request with one file in the old
 * public store then kept every other file too, and failed again every day.
 */
export async function deleteBlobs(urls: string[]): Promise<void> {
  const failures: { store: string | null; error: string }[] = [];
  for (const url of urls) {
    const token = tokenForBlobUrl(url);
    try {
      await (token ? del(url, { token }) : del(url));
    } catch (err) {
      // The store id, not the URL: it says which store refused, and is
      // printed in every file URL anyway. The path would name the request.
      const failure = { store: storeIdOfBlobUrl(url), error: String(err) };
      failures.push(failure);
      logEvent("error", "blob.delete_failed", failure);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${failures.length} of ${urls.length} files not deleted (stores: ${[
        ...new Set(failures.map((f) => f.store ?? "unknown")),
      ].join(", ")}): ${failures[0].error}`,
    );
  }
}

/**
 * Removes a request's medical files and keeps the request itself.
 *
 * For when the record has to outlive its files: the patient deleted their
 * account (the request stays as a detached audit record) or the files reached
 * the end of their retention period. Afterwards the request reads as having no
 * files — the same empty string a fresh draft carries.
 *
 * **Files first, rows second**, as in deleteRequest: if the store fails the
 * rows still point at the files, and the next attempt finds them again.
 */
export async function purgeRequestFiles(requestId: string): Promise<number> {
  const urls = await requestBlobUrls(requestId);
  await deleteBlobs(urls);
  await db.$transaction([
    db.quoteAttachment.deleteMany({ where: { requestDentist: { requestId } } }),
    // The translated plans are medical content too. Their encrypted files sit
    // under the request's folder and went with the sweep above; these rows
    // only pointed at them.
    db.treatmentTranslation.deleteMany({ where: { requestId } }),
    // The saved explanations too: encrypted files swept above, rows left behind.
    db.treatmentExplanation.deleteMany({ where: { requestId } }),
    // And the clinics' quotes read in the patient's language.
    db.quoteTranslation.deleteMany({ where: { requestDentist: { requestId } } }),
    db.request.update({
      where: { id: requestId },
      data: { treatmentFileUrl: "", xrayFileUrl: "", filesPurgedAt: new Date() },
    }),
  ]);
  return urls.length;
}

/**
 * Strips a patient's requests of their medical content when the account is
 * deleted: every file is removed (purgeRequestFiles) and the free-text notes,
 * which can describe the patient's condition just as well, are cleared.
 *
 * The request rows themselves stay, detached from the user (onDelete: SetNull),
 * as the audit record they always were. What they no longer hold is anything
 * about the patient's mouth.
 *
 * Throws on the first failure so the webhook answers 500 and Clerk retries —
 * the user row must not go before its files do, or nothing would ever point at
 * them again.
 */
export async function purgeUserMedicalData(clerkUserId: string): Promise<number> {
  const requests = await db.request.findMany({
    where: { user: { clerkUserId } },
    select: { id: true },
  });
  let removed = 0;
  for (const r of requests) {
    removed += await purgeRequestFiles(r.id);
    await db.request.update({ where: { id: r.id }, data: { patientNotes: null } });
  }
  return removed;
}
