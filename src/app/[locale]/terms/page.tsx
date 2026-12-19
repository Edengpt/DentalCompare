import { notFound } from "next/navigation";
import { LegalLayout } from "@/components/legal/legal-layout";
import { getDictionary } from "@/i18n/get-dictionary";
import { intlLocale, isLocale } from "@/i18n/config";
import TermsContentHe, { termsTitleHe } from "./content.he";
import TermsContentEn, { termsTitleEn } from "./content.en";

export const dynamic = "force-dynamic";

/**
 * When the wording of these terms last changed. Its own date rather than the one
 * the other legal pages share, so a change here does not make the privacy policy
 * or the cookie policy look updated too.
 */
const TERMS_UPDATED = new Date(Date.UTC(2026, 11, 1));

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  return { title: t.footer.terms };
}

export default async function TermsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const isHebrew = locale === "he";
  const updated = new Intl.DateTimeFormat(intlLocale[locale], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(TERMS_UPDATED);

  return (
    <LegalLayout title={isHebrew ? termsTitleHe : termsTitleEn} updated={updated}>
      {isHebrew ? <TermsContentHe /> : <TermsContentEn />}
    </LegalLayout>
  );
}
