import "server-only";
import { get, put } from "@vercel/blob";
import { decryptFile, encryptFile, fileEncryptionKey } from "@/lib/file-crypto";

/**
 * Derived medical content (a translated plan, an explanation) is stored as an
 * encrypted JSON file in the private blob store, under the request's own
 * folder, where retention purge and deletion already sweep it.
 *
 * Without a key (local dev, CI) the file is stored as it is, as uploads are;
 * production cannot start without one (see env.ts).
 */
export async function storeEncryptedJson(path: string, value: unknown): Promise<string> {
  const json = Buffer.from(JSON.stringify(value), "utf8");
  const key = fileEncryptionKey();
  const blob = await put(path, key ? encryptFile(json, key) : json, {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: true,
  });
  return blob.url;
}

/** The parsed JSON, or null when the file is gone or unreadable. */
export async function readEncryptedJson(url: string): Promise<unknown | null> {
  const blob = await get(url, { access: "private" });
  if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
  const stored = Buffer.from(await new Response(blob.stream).arrayBuffer());
  try {
    return JSON.parse(decryptFile(stored).toString("utf8"));
  } catch {
    return null;
  }
}
