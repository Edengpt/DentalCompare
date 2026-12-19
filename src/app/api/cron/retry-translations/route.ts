import { NextResponse } from "next/server";
import { retryDueTranslations } from "@/server/treatment-translation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Safety net for treatment-plan translations: retries whose backoff has run
 * out, and runs abandoned mid-way.
 *
 * It never starts a translation nobody asked for: translating begins when a
 * clinic opens a request, so only jobs that already exist are picked up here.
 *
 * Daily, like the other crons, because the Hobby plan allows no more. Most
 * work never waits for it: a clinic viewing the request restarts anything due
 * or stuck. On a plan that allows it, run this every 15 minutes instead.
 */
export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ skipped: "ANTHROPIC_API_KEY not set" });
  }
  const result = await retryDueTranslations();
  return NextResponse.json(result);
}
