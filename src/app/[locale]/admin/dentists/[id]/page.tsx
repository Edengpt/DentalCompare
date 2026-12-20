import { notFound } from "next/navigation";
import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale, defaultLocale } from "@/i18n/config";
import { LocaleLink as Link } from "@/i18n/locale-link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/server/admin";
import { currentYearMonth } from "@/lib/date";
import { effectiveCap } from "@/lib/admin-clinic-rules";
import { ClinicControlPanel } from "@/components/admin/clinic-control-panel";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  return { title: t.admin.ctlManage };
}
export const dynamic = "force-dynamic";

export default async function AdminClinicControlsPage({
  params,
}: {
  params: Promise<{ id: string; locale: string }>;
}) {
  const { id, locale: raw } = await params;
  const locale = isLocale(raw) ? raw : defaultLocale;
  const t = await getDictionary(locale);
  await requireAdmin();

  const d = await db.dentist.findUnique({
    where: { id },
    select: {
      id: true,
      clinicName: true,
      isActive: true,
      approvedAt: true,
      licenceVerifiedAt: true,
      subscription: {
        select: {
          tier: true,
          status: true,
          isFounding: true,
          billingPaused: true,
          trialEndsAt: true,
          monthlyRequestCap: true,
          trialDays: true,
        },
      },
      monthlyRequestUsage: {
        where: { yearMonth: currentYearMonth() },
        select: { count: true, bonus: true },
      },
    },
  });
  if (!d) notFound();

  const sub = d.subscription;
  const usage = d.monthlyRequestUsage[0];
  const approved = d.approvedAt !== null;
  const suspended = approved && !d.isActive;
  const armed = sub?.status === "TRIALING" && sub.trialEndsAt === null && sub.tier !== "FREE";
  const limit = sub ? effectiveCap(sub.monthlyRequestCap, usage?.bonus ?? 0) : null;
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const tierName = (tier: string) =>
    tier === "PRO" ? t.admin.tierPro : tier === "BASIC" ? t.admin.tierBasic : tier === "FREE" ? t.admin.tierFree : t.admin.tierFeatured;
  const statusName: Record<string, string> = {
    PENDING: t.admin.subPending,
    TRIALING: t.admin.subTrialing,
    ACTIVE: t.admin.subActive,
    PAST_DUE: t.admin.subPastDue,
    CANCELED: t.admin.subCanceled,
  };
  const flags = [
    d.licenceVerifiedAt && t.admin.ctlFlagVerified,
    sub?.isFounding && t.admin.ctlFlagFounding,
    sub?.billingPaused && t.admin.ctlFlagPaused,
    suspended && t.admin.ctlFlagSuspended,
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link href="/admin/dentists" className="text-muted-foreground text-sm hover:underline">
          ← {t.admin.ctlBack}
        </Link>
        <h1 className="font-display text-foreground text-3xl font-bold tracking-tight">{d.clinicName}</h1>
        <div className="flex flex-wrap gap-2">
          {flags.map((f) => (
            <span key={f} className="bg-muted text-foreground rounded-full px-2.5 py-0.5 text-xs font-semibold">
              {f}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-2.5 pt-1">
          <Link
            href={`/admin/dentists/${d.id}/preview`}
            className="bg-teal-deep text-cream inline-flex h-10 items-center rounded-lg px-4 text-sm font-semibold"
          >
            {t.admin.ctlViewAs}
          </Link>
          {!approved && (
            <Link
              href={`/admin/clinics/${d.id}`}
              className="inline-flex h-10 items-center rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white"
            >
              {t.admin.ctlReview}
            </Link>
          )}
        </div>
        {!approved && <p className="text-muted-foreground text-xs">{t.admin.ctlReviewNote}</p>}
      </header>

      <section className="border-border/60 bg-card grid gap-4 rounded-lg border p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t.admin.ctlLabelStatus} value={armed ? t.admin.ctlArmed : sub ? statusName[sub.status] : "—"} />
        <Fact label={t.admin.ctlLabelPlan} value={sub ? tierName(sub.tier) : "—"} />
        <Fact label={t.admin.ctlLabelTrial} value={sub?.trialEndsAt ? dateFmt.format(sub.trialEndsAt) : "—"} />
        <Fact
          label={t.admin.ctlLabelRequests}
          value={sub ? `${usage?.count ?? 0} / ${limit ?? "∞"}${usage?.bonus ? ` (+${usage.bonus})` : ""}` : "—"}
        />
      </section>

      <ClinicControlPanel
        dentistId={d.id}
        clinicName={d.clinicName}
        state={{
          approved,
          suspended,
          verified: d.licenceVerifiedAt !== null,
          founding: sub?.isFounding ?? false,
          billingPaused: sub?.billingPaused ?? false,
          hasSubscription: sub !== null,
          tier: sub?.tier ?? null,
          trialDays: sub?.trialDays ?? 0,
        }}
      />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-foreground text-sm font-semibold">{value}</p>
    </div>
  );
}
