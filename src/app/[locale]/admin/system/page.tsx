import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale, defaultLocale } from "@/i18n/config";
import { db } from "@/lib/db";
import { requireAdmin } from "@/server/admin";
import { getSystemSettings } from "@/lib/system-settings";
import { foundingSlotsTaken } from "@/server/founding";
import { FOUNDING_PER_COUNTRY } from "@/lib/founding";
import { SystemControls } from "@/components/admin/system-controls";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  return { title: t.admin.sysTitle };
}
export const dynamic = "force-dynamic";

/** The six launch countries, in the order the switches are shown (alphabetical, none first). */
const LAUNCH_COUNTRIES = ["AL", "AM", "AZ", "GE", "IL", "TR"] as const;

export default async function AdminSystemPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  await requireAdmin();

  const [settings, taken, rows] = await Promise.all([
    getSystemSettings(),
    foundingSlotsTaken(),
    db.country.findMany({
      where: { code: { in: [...LAUNCH_COUNTRIES] } },
      select: { code: true, nameEn: true, isActive: true },
    }),
  ]);
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const countries = [...LAUNCH_COUNTRIES]
    .map((code) => {
      const row = byCode.get(code);
      return { code, row, label: row ? (names.of(code) ?? row.nameEn) : code };
    })
    .sort((a, b) => a.label.localeCompare(b.label, locale))
    .map(({ code, row, label }) =>
      row ? { code, name: label, isActive: row.isActive } : { code, missing: true as const },
    );

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-foreground text-3xl font-bold tracking-tight">
          {t.admin.sysTitle}
        </h1>
        <p className="text-muted-foreground mt-1.5 text-sm">{t.admin.sysSubtitle}</p>
      </header>
      <SystemControls
        preLaunchMode={settings.preLaunchMode}
        billingLive={settings.billingLive}
        foundingCap={settings.foundingCap}
        foundingPaused={settings.foundingPaused}
        foundingTaken={taken}
        perCountry={FOUNDING_PER_COUNTRY}
        countries={countries}
      />
    </div>
  );
}
