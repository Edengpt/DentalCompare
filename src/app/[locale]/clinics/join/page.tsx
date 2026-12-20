import { getDictionary } from "@/i18n/get-dictionary";
import { isLocale, defaultLocale } from "@/i18n/config";
import { format } from "@/i18n/format";
import { Header } from "@/components/shared/header";
import { Footer } from "@/components/shared/footer";
import { RegistrationForm } from "@/components/clinics/registration-form";
import { getActiveCountries } from "@/lib/countries";
import { withCountryNames } from "@/lib/country-names";
import { getPlanOffers } from "@/server/plan-offers";
import type { PlanChoice } from "@/components/clinics/plan-picker";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);
  return { title: t.clinics.joinMetaTitle, description: t.clinics.joinMetaDescription };
}

export default async function ClinicJoinPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const t = await getDictionary(isLocale(locale) ? locale : defaultLocale);

  // Only active countries: a half-configured one has no currency or payer list
  // and must never reach a clinic filling in this form.
  const countries = await getActiveCountries();
  // Both providers' offers go to the form: the price has to follow the country
  // the clinic picks, in the currency it will actually be charged in.
  const { pricing, foundingLeft } = await getPlanOffers();

  // Arriving from the pricing page with a plan already chosen.
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const planParam = one(sp.plan);
  const billingParam = one(sp.billing);
  const initialPlan: PlanChoice | undefined =
    planParam === "FREE" || planParam === "BASIC" || planParam === "PRO"
      ? { tier: planParam, billing: billingParam === "YEARLY" ? "YEARLY" : "MONTHLY" }
      : undefined;

  return (
    <>
      <Header />
      <main id="main-content" className="flex-1">
        <section className="border-border/60 bg-muted/30 border-b py-6 sm:py-12 lg:py-16">
          <div className="mx-auto max-w-3xl px-6 lg:px-10">
            <p className="eyebrow">{t.clinics.joinEyebrow}</p>
            <h1 className="font-display text-foreground mt-3 text-2xl leading-tight font-bold tracking-tight text-balance sm:mt-4 sm:text-4xl lg:text-5xl">
              {t.clinics.joinTitle}
            </h1>
            <p className="text-muted-foreground mt-2 max-w-2xl text-sm text-pretty sm:mt-4 sm:text-lg">
              {t.clinics.joinSubtitle}
            </p>
            <p className="text-foreground mt-3 max-w-2xl text-sm font-medium">
              {format(t.clinics.foundingCtaNote, { days: pricing.STRIPE.trialDays })}
            </p>
            <p className="text-muted-foreground mt-1 max-w-2xl text-sm">
              {t.clinics.foundingQuota}
            </p>
          </div>
        </section>

        <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10 lg:px-10 lg:py-14">
          <RegistrationForm
            countries={withCountryNames(countries, locale)}
            pricing={pricing}
            foundingLeft={foundingLeft}
            initialPlan={initialPlan}
          />
        </div>
      </main>
      <Footer />
    </>
  );
}
