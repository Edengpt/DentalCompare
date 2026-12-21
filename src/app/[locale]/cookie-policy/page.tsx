import { notFound } from "next/navigation";
import { DataLockPolicyPage } from "@/components/legal/datalock-policy-page";
import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale } from "@/i18n/config";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  // Kept out of search results while the page is empty.
  return { title: t.footer.cookies, robots: { index: false } };
}

export default async function CookiePolicyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <DataLockPolicyPage kind="cookies" locale={locale} />;
}
