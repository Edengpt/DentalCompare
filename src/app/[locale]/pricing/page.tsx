import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale, defaultLocale } from "@/i18n/config";
import { format } from "@/i18n/format";
import { Header } from "@/components/shared/header";
import { Footer } from "@/components/shared/footer";
import { LocaleLink as Link } from "@/i18n/locale-link";
import { PricingPlans } from "@/components/clinics/pricing-plans";
import { getPlanOffers } from "@/server/plan-offers";

// Prices and founding places are read from the database on every request, the
// same as the join page: a price changed in the admin area shows at once.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  return { title: t.pricing.metaTitle, description: t.pricing.metaDescription };
}

export default async function PricingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  const { pricing, foundingLeft } = await getPlanOffers();
  const trialDays = pricing.STRIPE.trialDays;

  const faq = [
    { q: t.pricing.faqTrialQ, a: format(t.pricing.faqTrialA, { days: trialDays }) },
    { q: t.pricing.faqCancelQ, a: t.pricing.faqCancelA },
    { q: t.pricing.faqRequestQ, a: t.pricing.faqRequestA },
    { q: t.pricing.faqFoundingQ, a: t.pricing.faqFoundingA },
  ];

  return (
    <>
      <Header />
      <main className="flex-1">
        <section className="border-border/60 bg-muted/30 border-b py-8 sm:py-12 lg:py-16">
          <div className="mx-auto max-w-5xl px-6 lg:px-10">
            <p className="eyebrow">{t.pricing.eyebrow}</p>
            <h1 className="font-display text-foreground mt-3 text-3xl leading-tight font-bold tracking-tight text-balance sm:mt-4 sm:text-4xl lg:text-5xl">
              {t.pricing.title}
            </h1>
            <p className="text-muted-foreground mt-3 max-w-2xl text-base text-pretty sm:mt-4 sm:text-lg">
              {t.pricing.subtitle}
            </p>
          </div>
        </section>

        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:px-10">
          <PricingPlans
            pricing={pricing}
            foundingLeft={foundingLeft}
            defaultProvider={locale === "he" ? "PAYPLUS" : "STRIPE"}
          />
          <p className="text-muted-foreground mt-4 text-xs">{t.pricing.priceNote}</p>

          <section className="mt-16" aria-labelledby="pricing-faq">
            <h2
              id="pricing-faq"
              className="font-display text-foreground text-2xl font-bold tracking-tight"
            >
              {t.pricing.faqHeading}
            </h2>
            <div className="border-border/60 mt-4 divide-y rounded-xl border">
              {faq.map((item) => (
                <details key={item.q} className="group px-5 py-4">
                  <summary className="text-foreground cursor-pointer text-base font-semibold">
                    {item.q}
                  </summary>
                  <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{item.a}</p>
                </details>
              ))}
            </div>
            <p className="mt-3 text-sm">
              <Link href="/refunds" className="text-teal underline-offset-4 hover:underline">
                {t.pricing.refundsLink}
              </Link>
            </p>
          </section>

          <section className="bg-teal-deep text-cream mt-16 rounded-2xl px-6 py-10 text-center sm:px-10">
            <h2 className="font-display text-2xl font-bold tracking-tight text-balance sm:text-3xl">
              {t.pricing.finalTitle}
            </h2>
            <p className="text-cream/80 mx-auto mt-3 max-w-xl text-sm sm:text-base">
              {t.pricing.finalBody}
            </p>
            <Link
              href="/clinics/join"
              className="bg-cream text-teal-deep hover:bg-cream/90 mt-6 inline-flex h-11 items-center rounded-lg px-6 text-sm font-semibold transition-colors"
            >
              {t.clinics.foundingCta}
            </Link>
            <p className="text-cream/80 mx-auto mt-3 max-w-xl text-xs sm:text-sm">
              {format(t.clinics.foundingCtaNote, { days: trialDays })}
            </p>
            <p className="text-cream/80 mx-auto mt-2 max-w-xl text-xs sm:text-sm">
              {t.clinics.foundingQuota}
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
