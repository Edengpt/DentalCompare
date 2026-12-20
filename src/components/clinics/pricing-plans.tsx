"use client";

import { useState } from "react";
import { LocaleLink as Link } from "@/i18n/locale-link";
import { toMajor } from "@/lib/money";
import { format } from "@/i18n/format";
import { useT, useLocale } from "@/i18n/provider";
import { cn } from "@/lib/utils";
import type { BillingPeriod, PlanOffer, PlanTier } from "./plan-picker";

type Provider = "PAYPLUS" | "STRIPE";

/**
 * The public price list: a monthly/yearly switch, the three plans side by side
 * and a comparison table. Every number comes from the same SubscriptionPricing
 * rows the registration form charges from, so this page cannot drift from what
 * a clinic actually pays. Each plan's button carries the choice into the join
 * form (?plan=…&billing=…), so a clinic never picks the same plan twice.
 *
 * Shekels appear only on the Hebrew page, where a switch also offers dollars so
 * a clinic abroad reading Hebrew can see the price it will be charged in. Every
 * other language shows dollars and no switch. The choice follows the page
 * language, never a guessed country.
 */
export function PricingPlans({
  pricing,
  foundingLeft,
  defaultProvider,
}: {
  pricing: Record<Provider, PlanOffer>;
  foundingLeft: number;
  defaultProvider: Provider;
}) {
  const t = useT();
  const locale = useLocale();
  const [billing, setBilling] = useState<BillingPeriod>("YEARLY");
  // The shekel price is for the Hebrew page only: in every other language the
  // list is in dollars and there is no currency switch. Hebrew keeps the switch
  // so a clinic abroad reading Hebrew can still see the dollar price.
  const hebrew = locale === "he";
  const [chosen, setProvider] = useState<Provider>(defaultProvider);
  const provider: Provider = hebrew ? chosen : "STRIPE";
  const offer = pricing[provider];
  const yearly = billing === "YEARLY";

  const money = (minor: number, currency = offer.currency) => {
    const major = toMajor(minor, currency);
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: Number.isInteger(major) ? 0 : 2,
    }).format(major);
  };
  const currencyLabel = (p: Provider) => {
    const code = pricing[p].currency;
    const symbol =
      new Intl.NumberFormat(locale, {
        style: "currency",
        currency: code,
        currencyDisplay: "narrowSymbol",
      })
        .formatToParts(0)
        .find((part) => part.type === "currency")?.value ?? code;
    return `${symbol} ${code}`;
  };
  const capText = (cap: number | null) =>
    cap === null ? t.clinics.planCapUnlimited : format(t.clinics.planCapLine, { cap });

  const paidPrice = (tier: "BASIC" | "PRO") => {
    const o = offer[tier];
    const list = yearly ? o.yearlyMinor : o.monthlyMinor;
    const founding = o.founding ? (yearly ? o.founding.yearlyMinor : o.founding.monthlyMinor) : null;
    return { list, founding };
  };

  const plans: Array<{
    tier: PlanTier;
    title: string;
    note: string;
    cap: number | null;
    price: string;
    was: string | null;
    per: string | null;
    cta: string;
    perks: readonly string[];
  }> = [
    {
      tier: "FREE",
      title: t.clinics.planFreeTitle,
      note: t.clinics.planFreeNote,
      cap: offer.freeCap,
      price: money(0),
      was: null,
      per: null,
      cta: t.pricing.ctaFree,
      perks: [],
    },
    ...(["BASIC", "PRO"] as const).map((tier) => {
      const { list, founding } = paidPrice(tier);
      return {
        tier,
        title: tier === "BASIC" ? t.clinics.planBasicTitle : t.clinics.planProTitle,
        note: tier === "BASIC" ? t.clinics.planBasicNote : t.clinics.planProNote,
        cap: offer[tier].cap,
        price: money(founding ?? list),
        was: founding !== null ? money(list) : null,
        per: yearly ? t.clinics.planYearlyPer : t.clinics.planMonthlyPer,
        cta: format(t.pricing.ctaPaid, { days: offer.trialDays }),
        // Extra profile features, never a better place in results. They are
        // announced as coming after launch: none of them exists yet.
        perks: tier === "PRO" ? t.clinics.planProPerks : [],
      };
    }),
  ];

  const segmented = <T extends string>(
    name: string,
    label: string,
    value: T,
    options: Array<{ value: T; label: string }>,
    onChange: (v: T) => void,
  ) => (
    <div
      role="radiogroup"
      aria-label={label}
      className="border-border/60 bg-card inline-flex rounded-lg border p-1"
    >
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            "focus-within:ring-teal-deep/40 cursor-pointer rounded-md px-4 py-2 text-sm font-semibold transition-colors focus-within:ring-2",
            value === o.value
              ? "bg-teal-deep text-cream"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="sr-only"
          />
          {o.label}
        </label>
      ))}
    </div>
  );

  const joinHref = (tier: PlanTier) => `/clinics/join?plan=${tier}&billing=${billing}`;

  const tableRows: Array<{ label: string; cells: [string, string, string] }> = [
    {
      label: t.pricing.rowRequests,
      cells: [capText(offer.freeCap), capText(offer.BASIC.cap), capText(offer.PRO.cap)],
    },
    {
      label: t.pricing.rowTrial,
      cells: [
        "—",
        format(t.clinics.planTrialLine, { days: offer.trialDays }),
        format(t.clinics.planTrialLine, { days: offer.trialDays }),
      ],
    },
    {
      label: t.pricing.rowMonthly,
      cells: [money(0), money(offer.BASIC.monthlyMinor), money(offer.PRO.monthlyMinor)],
    },
    {
      label: t.pricing.rowYearly,
      cells: ["—", money(offer.BASIC.yearlyMinor), money(offer.PRO.yearlyMinor)],
    },
    { label: t.pricing.rowListed, cells: ["✓", "✓", "✓"] },
    { label: t.pricing.rowPosition, cells: ["✓", "✓", "✓"] },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        {segmented<BillingPeriod>(
          "pricing-billing",
          t.clinics.planBillingLabel,
          billing,
          [
            { value: "MONTHLY", label: t.clinics.planBillMonthly },
            { value: "YEARLY", label: t.clinics.planBillYearly },
          ],
          setBilling,
        )}
        {hebrew &&
          segmented<Provider>(
            "pricing-currency",
            t.pricing.currencyLabel,
            provider,
            [
              { value: "PAYPLUS", label: currencyLabel("PAYPLUS") },
              { value: "STRIPE", label: currencyLabel("STRIPE") },
            ],
            setProvider,
          )}
      </div>

      {foundingLeft > 0 && (
        <p className="bg-highlight text-on-highlight mt-4 rounded-lg px-4 py-3 text-sm font-medium">
          {format(t.clinics.foundingBanner, { left: foundingLeft })}
        </p>
      )}

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {plans.map((p) => (
          <div
            key={p.tier}
            className="border-border/60 bg-card flex flex-col rounded-xl border p-6"
          >
            <h3 className="text-foreground text-lg font-semibold">{p.title}</h3>
            <p className="text-foreground mt-3 text-4xl font-bold tracking-tight">
              {p.price}{" "}
              {p.per && <span className="text-muted-foreground text-sm font-normal">{p.per}</span>}
            </p>
            {p.was && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <s className="text-muted-foreground">{p.was}</s>
                <span className="bg-highlight text-on-highlight rounded-sm px-1.5 py-0.5 font-semibold">
                  {t.clinics.planFoundingBadge}
                </span>
              </div>
            )}
            <p className="text-foreground mt-4 text-sm font-medium">{capText(p.cap)}</p>
            <p className="text-muted-foreground mt-1 text-sm">{p.note}</p>
            {p.perks.length > 0 && (
              <div className="mt-4">
                <ul className="text-foreground space-y-1.5 text-sm">
                  {p.perks.map((perk) => (
                    <li key={perk} className="flex gap-2">
                      <span aria-hidden className="text-teal-deep">
                        ✓
                      </span>
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground mt-2 text-xs">{t.clinics.planPerksSoon}</p>
              </div>
            )}
            <Link
              href={joinHref(p.tier)}
              className="bg-teal-deep text-cream hover:bg-teal-deep/90 mt-6 inline-flex h-11 items-center justify-center rounded-lg px-5 text-sm font-semibold transition-colors"
            >
              {p.cta}
            </Link>
          </div>
        ))}
      </div>

      <div className="border-border/60 mt-12 overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[34rem] text-sm">
          <caption className="sr-only">{t.pricing.compareHeading}</caption>
          <thead className="bg-muted/40">
            <tr>
              <th scope="col" className="text-muted-foreground px-4 py-3 text-start font-medium">
                {t.pricing.compareHeading}
              </th>
              {plans.map((p) => (
                <th
                  key={p.tier}
                  scope="col"
                  className="text-foreground px-4 py-3 text-start font-semibold"
                >
                  {p.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tableRows.map((row) => (
              <tr key={row.label} className="border-border/60 border-t">
                <th scope="row" className="text-foreground px-4 py-3 text-start font-medium">
                  {row.label}
                </th>
                {row.cells.map((cell, i) => (
                  <td key={i} className="text-foreground px-4 py-3">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
