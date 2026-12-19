import { notFound } from "next/navigation";
import { LegalLayout } from "@/components/legal/legal-layout";
import { getDictionary } from "@/i18n/get-dictionary";
import { intlLocale, isLocale } from "@/i18n/config";
import DisclaimerContentHe, { disclaimerTitleHe } from "./content.he";
import DisclaimerContentEn, { disclaimerTitleEn } from "./content.en";

/**
 * When the wording of this disclosure last changed. Its own date rather than the
 * one the other legal pages share, so a change here does not make the terms or
 * the privacy policy look updated too.
 */
const DISCLAIMER_UPDATED = new Date(Date.UTC(2026, 11, 1));

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  return { title: t.footer.medicalDisclaimer };
}

export default async function DisclaimerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const isHebrew = locale === "he";
  const updated = new Intl.DateTimeFormat(intlLocale[locale], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(DISCLAIMER_UPDATED);

  return (
    <LegalLayout title={isHebrew ? disclaimerTitleHe : disclaimerTitleEn} updated={updated}>
      {isHebrew ? <DisclaimerContentHe /> : <DisclaimerContentEn />}
    </LegalLayout>
  );
}
