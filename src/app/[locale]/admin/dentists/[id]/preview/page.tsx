import { notFound } from "next/navigation";
import { Eye } from "lucide-react";
import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale, defaultLocale } from "@/i18n/config";
import { LocaleLink as Link } from "@/i18n/locale-link";
import { format } from "@/i18n/format";
import { db } from "@/lib/db";
import { requireAdmin } from "@/server/admin";
import { currentYearMonth } from "@/lib/date";
import { effectiveCap } from "@/lib/admin-clinic-rules";
import { isClinicVisible } from "@/lib/subscription";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * What the clinic sees, read-only. This is deliberately NOT the clinic's own
 * dashboard signed in as the clinic: there is no session swap, nothing here can
 * write, and the admin never holds the clinic's identity. It shows the same
 * facts the dashboard is built from, under a banner that says what it is.
 */
export default async function AdminClinicPreviewPage({
  params,
}: {
  params: Promise<{ id: string; locale: string }>;
}) {
  const { id, locale: raw } = await params;
  const locale = isLocale(raw) ? raw : defaultLocale;
  const t = await getDictionary(locale);
  const admin = await requireAdmin();

  const d = await db.dentist.findUnique({
    where: { id },
    select: {
      id: true,
      clinicName: true,
      isActive: true,
      licenceVerifiedAt: true,
      country: { select: { isActive: true } },
      subscription: {
        select: {
          tier: true,
          status: true,
          currentPeriodEnd: true,
          trialEndsAt: true,
          monthlyRequestCap: true,
        },
      },
      monthlyRequestUsage: {
        where: { yearMonth: currentYearMonth() },
        select: { count: true, bonus: true },
      },
      _count: { select: { requestDentists: { where: { emailSent: true } } } },
    },
  });
  if (!d) notFound();

  await audit({
    actor: admin.email,
    action: "clinic.view_as",
    entity: "Dentist",
    entityId: id,
  });

  const sub = d.subscription;
  const usage = d.monthlyRequestUsage[0];
  const limit = sub ? effectiveCap(sub.monthlyRequestCap, usage?.bonus ?? 0) : null;
  const visible =
    d.isActive && d.licenceVerifiedAt !== null && d.country.isActive && isClinicVisible(sub);
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const tierName = (tier: string) =>
    tier === "PRO" ? t.admin.tierPro : tier === "BASIC" ? t.admin.tierBasic : tier === "FREE" ? t.admin.tierFree : t.admin.tierFeatured;

  return (
    <div className="space-y-6">
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400 bg-amber-50 px-5 py-3 text-amber-950"
      >
        <p className="inline-flex items-center gap-2 text-sm font-semibold">
          <Eye className="h-4 w-4" />
          {format(t.admin.ctlPreviewBanner, { clinic: d.clinicName })}
        </p>
        <Link
          href={`/admin/dentists/${d.id}`}
          className="rounded-md bg-amber-900 px-3 py-1.5 text-sm font-semibold text-white"
        >
          {t.admin.ctlPreviewExit}
        </Link>
      </div>

      <h1 className="font-display text-foreground text-3xl font-bold tracking-tight">{d.clinicName}</h1>

      <section className="border-border/60 bg-card grid gap-4 rounded-lg border p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t.admin.ctlLabelPlan} value={sub ? tierName(sub.tier) : "—"} />
        <Fact label={t.admin.ctlLabelTrial} value={sub?.trialEndsAt ? dateFmt.format(sub.trialEndsAt) : "—"} />
        <Fact
          label={t.admin.ctlLabelRequests}
          value={sub ? `${usage?.count ?? 0} / ${limit ?? "∞"}` : "—"}
        />
        <Fact label={t.admin.ctlPreviewLeads} value={String(d._count.requestDentists)} />
      </section>

      <p
        className={
          visible
            ? "text-sm font-semibold text-emerald-700"
            : "text-alert text-sm font-semibold"
        }
      >
        {visible ? t.admin.ctlPreviewVisible : t.admin.ctlPreviewHidden}
      </p>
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
