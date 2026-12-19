import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { db } from "@/lib/db";
import { asLocale } from "@/i18n/config";
import { getRequestLocale } from "@/i18n/request-locale";
import { getDictionary } from "@/i18n/get-dictionary";
import { translateQuotesForPatient, type TranslateStop } from "@/server/quote-translation";

export const runtime = "nodejs";
// Up to three quotes are read at once, each a few pages at most.
export const maxDuration = 300;

const STOPS: Record<
  TranslateStop,
  { status: number; key: "unavailable" | "limitMonthly" | "limitPatient" }
> = {
  unavailable: { status: 503, key: "unavailable" },
  monthly_limit: { status: 503, key: "limitMonthly" },
  patient_limit: { status: 429, key: "limitPatient" },
};

/**
 * Reads the clinics' quotes of one request in the patient's language.
 *
 * Owner-only, and only for a request the patient has sent. The limits that keep
 * the cost bounded (documents, monthly cap, the patient's allowance, one call
 * at a time, and the saved translation) live in translateQuotesForPatient; this
 * route checks who is asking and turns the outcome into a response. The page
 * then reloads, and shows what was saved.
 */
export async function POST(req: Request, { params }: { params: Promise<{ requestId: string }> }) {
  const body = (await req.json().catch(() => null)) as { locale?: unknown } | null;
  const locale =
    typeof body?.locale === "string" ? asLocale(body.locale) : await getRequestLocale();
  const t = (await getDictionary(locale)).quoteTranslation;
  const { requestId } = await params;

  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return new NextResponse("Unauthorized", { status: 401 });

  const user = await db.user.findUnique({ where: { clerkUserId }, select: { id: true } });
  if (!user) return new NextResponse("Unauthorized", { status: 401 });

  const request = await db.request.findUnique({
    where: { id: requestId },
    select: { userId: true, status: true },
  });
  // 404 (not 403) so we don't confirm the request exists to unrelated users.
  if (!request || request.userId !== user.id) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (request.status === "DRAFT") {
    return NextResponse.json({ error: t.notSent }, { status: 400 });
  }

  const outcome = await translateQuotesForPatient({ requestId, userId: user.id, language: locale });
  if (!outcome.ok) {
    const stop = STOPS[outcome.reason];
    return NextResponse.json({ error: t[stop.key] }, { status: stop.status });
  }

  // Some quotes done is a success the page should show. What did not happen is
  // told in the message, so the patient is not left wondering.
  let message: string | undefined;
  if (outcome.failed > 0) message = t.partialFailed;
  else if (outcome.stopped === "patient_limit") message = t.limitPatient;
  else if (outcome.stopped === "monthly_limit") message = t.limitMonthly;
  else if (outcome.busy > 0) message = t.busy;
  return NextResponse.json({
    translated: outcome.translated,
    failed: outcome.failed,
    stopped: outcome.stopped,
    message,
  });
}
