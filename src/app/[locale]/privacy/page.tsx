import { notFound } from "next/navigation";
import { LegalLayout } from "@/components/legal/legal-layout";
import { getDictionary } from "@/i18n/get-dictionary";
import { intlLocale, isLocale } from "@/i18n/config";
import PrivacyContentHe, { privacyTitleHe } from "./content.he";
import PrivacyContentEn, { privacyTitleEn } from "./content.en";

/**
 * When the wording of this policy last changed. Its own date rather than the one
 * the other legal pages share, so a change here does not make the terms or the
 * cookie policy look updated too.
 */
const PRIVACY_UPDATED = new Date(Date.UTC(2026, 11, 26));

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  return { title: t.footer.privacy };
}

export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const isHebrew = locale === "he";
  const updated = new Intl.DateTimeFormat(intlLocale[locale], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(PRIVACY_UPDATED);

  return (
    <LegalLayout title={isHebrew ? privacyTitleHe : privacyTitleEn} updated={updated}>
      {isHebrew ? <PrivacyContentHe /> : <PrivacyContentEn />}
    </LegalLayout>
  );
}
