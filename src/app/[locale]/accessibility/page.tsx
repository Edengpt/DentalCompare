import { notFound } from "next/navigation";
import { LegalLayout } from "@/components/legal/legal-layout";
import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale } from "@/i18n/config";
import { LEGAL_ENTITY } from "@/lib/legal-entity";
import AccessibilityContentHe, { accessibilityTitleHe } from "./content.he";
import AccessibilityContentEn, { accessibilityTitleEn } from "./content.en";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  return { title: t.footer.accessibility };
}

export default async function AccessibilityPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const isHebrew = locale === "he";

  return (
    <LegalLayout
      title={isHebrew ? accessibilityTitleHe : accessibilityTitleEn}
      // The statement's own date lives in LEGAL_ENTITY; until it is filled the
      // body shows a marked placeholder rather than a date nobody confirmed.
      updated={
        (isHebrew
          ? LEGAL_ENTITY.accessibilityStatementUpdatedHe
          : LEGAL_ENTITY.accessibilityStatementUpdatedEn) ?? undefined
      }
    >
      {isHebrew ? <AccessibilityContentHe /> : <AccessibilityContentEn />}
    </LegalLayout>
  );
}
