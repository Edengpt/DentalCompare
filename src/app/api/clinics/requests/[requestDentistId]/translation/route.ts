import { NextResponse } from "next/server";
import { getClinicForCurrentUser } from "@/server/clinic-account";
import { getTranslationForClinic, requestRetryForClinic } from "@/server/treatment-translation";
import { rateLimit } from "@/lib/rate-limit";
import { RATE_LIMITS } from "@/lib/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A view or a retry can start a translation in after(), which lives as long as
// the route does. A multi-page plan can take a couple of minutes.
export const maxDuration = 300;

type Params = { params: Promise<{ requestDentistId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" };
const notFound = () => new NextResponse("Not found", { status: 404, headers: NO_STORE });

/**
 * The patient's treatment plan, translated into this clinic's language.
 *
 * Only for the clinic the request was delivered to. Anyone else, signed in or
 * not, gets the same 404 as a request that does not exist, as on the clinic
 * request page and /api/files.
 */
export async function GET(_req: Request, { params }: Params) {
  const { requestDentistId } = await params;
  const clinic = await getClinicForCurrentUser();
  if (!clinic) return notFound();

  const view = await getTranslationForClinic(requestDentistId, clinic.id);
  if (!view) return notFound();
  return NextResponse.json(view, { headers: NO_STORE });
}

/** "Try again" after a failed translation. */
export async function POST(_req: Request, { params }: Params) {
  const { requestDentistId } = await params;
  const clinic = await getClinicForCurrentUser();
  if (!clinic) return notFound();

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }

  const rl = await rateLimit(
    `translation-retry:${clinic.id}`,
    RATE_LIMITS.retryTranslation.limit,
    RATE_LIMITS.retryTranslation.windowMs,
  );
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  const ok = await requestRetryForClinic(requestDentistId, clinic.id);
  if (!ok) return notFound();
  return NextResponse.json({ ok: true }, { status: 202, headers: NO_STORE });
}
