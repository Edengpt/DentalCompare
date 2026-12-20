import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale, defaultLocale } from "@/i18n/config";
import { format } from "@/i18n/format";
import { LocaleLink as Link } from "@/i18n/locale-link";
import { CheckCircle2, XCircle } from "lucide-react";
import { db } from "@/lib/db";
import { getPageRequestStatus } from "@/lib/payplus";
import { activateSubscriptionBySetupToken } from "@/server/subscriptions";
import { hasCompletedPaymentSetup } from "@/lib/subscription";
import { Header } from "@/components/shared/header";
import { Footer } from "@/components/shared/footer";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  return { title: t.clinics.returnMetaTitle };
}

export default async function BillingReturnPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ token?: string; status?: string }>;
}) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  const { token } = await searchParams;

  const sub = token
    ? await db.clinicSubscription.findUnique({
        where: { setupToken: token },
        select: {
          status: true,
          pageRequestUid: true,
          provider: true,
          recurringToken: true,
        },
      })
    : null;

  // Webhook-fallback activation: if PayPlus confirms the charge but payment
  // setup hasn't been recorded yet (the IPN hasn't landed), activate now. We
  // NEVER show success from the URL status param — only from the DB state
  // after a verified activation.
  if (token && sub && !hasCompletedPaymentSetup(sub) && sub.provider === "PAYPLUS" && sub.pageRequestUid) {
    try {
      const { approved, transactionUid } = await getPageRequestStatus(sub.pageRequestUid);
      if (approved) {
        await activateSubscriptionBySetupToken({ setupToken: token, transactionUid });
      }
    } catch (err) {
      console.error("Billing return verification failed:", err);
    }
  }

  const fresh = token
    ? await db.clinicSubscription.findUnique({
        where: { setupToken: token },
        select: {
          status: true,
          provider: true,
          recurringToken: true,
        },
      })
    : null;

  // Status alone cannot distinguish "approved, nothing attempted" from
  // "trial genuinely started" (both are TRIALING) — hasCompletedPaymentSetup
  // checks the provider's actual payment-setup token instead. But the ACTIVE
  // check must stay too: this page's own fallback-activation block above sets
  // status to ACTIVE without ever receiving a recurringToken (the IPN carries
  // it later), so a genuinely-paid PayPlus clinic must still read as success.
  const success = fresh !== null && (hasCompletedPaymentSetup(fresh) || fresh.status === "ACTIVE");

  return (
    <>
      <Header />
      <main id="main-content" className="mx-auto flex max-w-xl flex-1 flex-col items-center px-6 py-20 text-center">
        {success ? (
          <CheckCircle2 className="text-teal-deep h-14 w-14" />
        ) : (
          <XCircle className="text-alert h-14 w-14" />
        )}
        <h1 className="font-display text-foreground mt-6 text-2xl font-bold">
          {success ? t.clinics.returnSuccessTitle : t.clinics.returnFailedTitle}
        </h1>
        <p className="text-muted-foreground mt-3">
          {success
            ? t.clinics.returnSuccessBody
            : t.clinics.returnFailedBody}
        </p>
        <Link
          href="/"
          className="text-teal-deep mt-8 text-sm font-semibold underline-offset-4 hover:underline"
        >
          {t.clinics.returnHome}
        </Link>
      </main>
      <Footer />
    </>
  );
}
