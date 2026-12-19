import { notFound } from "next/navigation";
import { LegalLayout } from "@/components/legal/legal-layout";
import { getDictionary } from "@/i18n/get-dictionary";
import { intlLocale, isLocale } from "@/i18n/config";
import ClinicAgreementContentHe, { clinicAgreementTitleHe } from "./content.he";
import ClinicAgreementContentEn, { clinicAgreementTitleEn } from "./content.en";

/**
 * When the wording of this agreement last changed. Its own date rather than the
 * one the other legal pages share, so a change here does not make the terms or
 * the privacy policy look updated too. Moves together with
 * SUBSCRIPTION_CONTRACT_VERSION.
 */
const CLINIC_AGREEMENT_UPDATED = new Date(Date.UTC(2026, 11, 1));

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  return { title: t.footer.clinicAgreement };
}

export default async function ClinicAgreementPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const isHebrew = locale === "he";
  const updated = new Intl.DateTimeFormat(intlLocale[locale], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(CLINIC_AGREEMENT_UPDATED);

  return (
    <LegalLayout
      title={isHebrew ? clinicAgreementTitleHe : clinicAgreementTitleEn}
      updated={updated}
    >
      {isHebrew ? <ClinicAgreementContentHe /> : <ClinicAgreementContentEn />}
    </LegalLayout>
  );
}
