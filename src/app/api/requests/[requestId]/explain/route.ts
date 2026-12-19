import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { db } from "@/lib/db";
import { asLocale } from "@/i18n/config";
import { getRequestLocale } from "@/i18n/request-locale";
import { getDictionary } from "@/i18n/get-dictionary";
import { explainForPatient, type ExplainStop } from "@/server/treatment-explanation";

export const runtime = "nodejs";
// One paid call over a few pages: well under a minute, with room to spare.
export const maxDuration = 120;

const STOPS: Record<ExplainStop, { status: number; key: string }> = {
  not_sent: { status: 400, key: "notSent" },
  no_file: { status: 400, key: "noTreatmentPlan" },
  unavailable: { status: 503, key: "aiUnavailable" },
  unreadable_file: { status: 400, key: "explainFailed" },
  too_long: { status: 400, key: "tooLong" },
  monthly_limit: { status: 503, key: "limitReached" },
  rate_limited: { status: 429, key: "rateLimited" },
  busy: { status: 409, key: "busy" },
  failed: { status: 500, key: "explainFailed" },
};

/**
 * On-demand AI explanation of a request's treatment plan.
 *
 * Owner-only, and only for a request the patient has sent. Every limit that
 * keeps the cost bounded (page count, monthly cap, daily allowance, one call at
 * a time, and the saved answer) lives in explainForPatient; this route only
 * checks who is asking and turns the outcome into a response.
 */
export async function POST(req: Request, { params }: { params: Promise<{ requestId: string }> }) {
  const body = (await req.json().catch(() => null)) as { locale?: unknown } | null;
  const locale =
    typeof body?.locale === "string" ? asLocale(body.locale) : await getRequestLocale();
  const t = (await getDictionary(locale)).explain;
  const { requestId } = await params;

  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return new NextResponse("Unauthorized", { status: 401 });

  const user = await db.user.findUnique({ where: { clerkUserId }, select: { id: true } });
  if (!user) return new NextResponse("Unauthorized", { status: 401 });

  const request = await db.request.findUnique({
    where: { id: requestId },
    select: { id: true, userId: true, status: true, treatmentFileUrl: true },
  });
  // 404 (not 403) so we don't confirm the request exists to unrelated users.
  if (!request || request.userId !== user.id) {
    return new NextResponse("Not found", { status: 404 });
  }

  const outcome = await explainForPatient({ request, userId: user.id, language: locale });
  if (outcome.ok) return NextResponse.json(outcome.explanation);

  const stop = STOPS[outcome.reason];
  const headers: Record<string, string> = {};
  if (outcome.retryAfterMs !== undefined) {
    headers["Retry-After"] = String(Math.ceil(outcome.retryAfterMs / 1000));
  }
  return NextResponse.json(
    { error: t[stop.key as keyof typeof t] },
    { status: stop.status, headers },
  );
}
