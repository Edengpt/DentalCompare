import type { Dictionary } from "@/i18n/get-dictionary";
import type { Locale } from "@/i18n/config";
import type { QuoteRow } from "@/lib/quotes";
import type { DocumentSkip, QuoteTranslationView } from "@/lib/quote-translation/schema";
import { formatMoney } from "@/lib/money";
import { Download, Eye, FileText, Image as ImageIcon } from "lucide-react";
import {
  quoteItemName,
  translateInclusion,
  translateLanguage,
  translateTransfer,
} from "@/lib/labels";
import { format } from "@/i18n/format";
import { comparisonPrice } from "@/lib/price-display";

const TRAVEL_INCLUSIONS = ["ACCOMMODATION", "AIRPORT_TRANSFER"];
import { QuoteDecisionButtons } from "./quote-decision-buttons";
import { StatusBadge } from "./status-badge";

/**
 * Three quotes side by side, one dimension per row.
 *
 * A stack of cards makes you scroll to compare and remember what the last one
 * said. The whole claim of the product — that the lowest price is almost never
 * the cheapest quote — is only visible when what's included, how many trips and
 * how long the warranty runs sit on the same line across clinics.
 *
 * Two rules hold the honesty of this table:
 *
 *  - **A blank is not a zero.** A clinic that didn't state a warranty shows
 *    "not stated", never "0 years". One of those is an accusation.
 *  - **Compare in one currency, never hide what is charged.** The headline is
 *    the price in the patient's currency, marked approximate and dated, so
 *    three quotes in three currencies line up; the clinic's own figure, the
 *    one actually paid, sits right under it. With no usable rate the clinic's
 *    figure is the headline (see comparisonPrice).
 */

export type ConvertedPrice = { minor: number; fetchedAt: Date } | null;

export function QuoteComparison({
  t,
  locale,
  quotes,
  cheapestId,
  patientCurrency,
  converted,
  translations,
}: {
  t: Dictionary;
  locale: Locale;
  quotes: QuoteRow[];
  cheapestId: string | null;
  patientCurrency: string;
  /** Pre-computed on the server, keyed by dentistId. Null where no honest rate exists. */
  converted: Record<string, ConvertedPrice>;
  /**
   * What each clinic wrote itself, read in the patient's language, keyed by
   * requestDentistId. Shown beside the original, never instead of it, and only
   * for quotes the patient has had translated.
   */
  translations?: Record<string, QuoteTranslationView>;
}) {
  const d = t.requestDetail;
  const tq = t.quoteTranslation;
  const viewOf = (q: QuoteRow) => translations?.[q.requestDentistId];
  const skipLabel: Record<DocumentSkip, string> = {
    too_long: tq.docTooLong,
    unreadable: tq.docUnreadable,
    too_large: tq.docTooLarge,
    too_many: tq.docTooMany,
  };

  // A clinic's own words in the patient's language, with the original one
  // click away. <details> needs no script, so this stays a server component.
  const translatedText = (translated: string, original: string) => (
    <>
      <span className="block whitespace-pre-wrap">{translated}</span>
      <span className="text-muted-foreground mt-1 block text-xs">{tq.translatedLabel}</span>
      <details className="mt-1 text-xs">
        <summary className="text-teal-deep cursor-pointer">{tq.originalLabel}</summary>
        <span dir="auto" className="text-muted-foreground block whitespace-pre-wrap">
          {original}
        </span>
      </details>
    </>
  );
  const notStated = <span className="text-muted-foreground/70">{d.notStated}</span>;

  const tripsCell = (q: QuoteRow) => {
    if (q.tripsRequired === null) return notStated;
    if (q.tripsRequired === 1) return format(d.oneTrip, { days: q.daysPerTrip ?? 1 });
    return (
      format(d.manyTrips, { trips: q.tripsRequired, days: q.daysPerTrip ?? 1 }) +
      (q.weeksBetweenTrips ? format(d.weeksBetween, { weeks: q.weeksBetweenTrips }) : "")
    );
  };

  const sessionsCell = (q: QuoteRow) => {
    if (q.sessionsRequired === null) return notStated;
    if (q.sessionsRequired === 1) return d.oneSession;
    return (
      format(d.manySessions, { sessions: q.sessionsRequired }) +
      (q.weeksBetweenSessions
        ? format(d.weeksBetweenSessions, { weeks: q.weeksBetweenSessions })
        : "")
    );
  };

  const priceCell = (q: QuoteRow) => {
    if (q.amountMinor === null || !q.currency) {
      return <span className="text-muted-foreground text-xs">{d.awaitingQuote}</span>;
    }
    const p = comparisonPrice(
      { amountMinor: q.amountMinor, currency: q.currency },
      converted[q.dentistId],
      patientCurrency,
    );
    return (
      <>
        <span className="text-foreground text-lg font-bold">
          {p.approximate && "≈ "}
          {formatMoney(p.headline.minor, p.headline.currency, locale)}
        </span>
        {p.rateDate && (
          <span className="text-muted-foreground block text-xs">
            {format(d.approxRate, {
              date: new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(p.rateDate),
            })}
          </span>
        )}
        {p.clinicPrice && (
          <span className="text-foreground mt-1 block text-xs font-medium">
            {format(d.clinicCharges, {
              amount: formatMoney(p.clinicPrice.minor, p.clinicPrice.currency, locale),
            })}
          </span>
        )}
        {/* The package discount is shown, not folded away: "3,300 less 300"
            tells the patient what the treatments are worth on their own. */}
        {q.discountMinor ? (
          <span className="text-muted-foreground mt-1 block text-xs">
            {format(d.subtotal, {
              amount: formatMoney(q.amountMinor + q.discountMinor, q.currency, locale),
            })}
            <span className="text-teal-deep block font-medium">
              {format(d.packageDiscount, {
                amount: formatMoney(q.discountMinor, q.currency, locale),
              })}
            </span>
          </span>
        ) : null}
      </>
    );
  };

  // One line per treatment: what, how many, at what unit price. Empty on a
  // legacy quote, which priced the whole job as one number.
  const treatmentsCell = (q: QuoteRow) => {
    if (q.items.length === 0 || !q.currency) return notStated;
    const currency = q.currency;
    return (
      <ul className="space-y-2">
        {q.items.map((item, i) => (
          <li key={i} className="text-sm leading-snug">
            {/* <bdi>: a clinic's own wording may be in another script than
                the page ("צילום CT" on an English page), and must not drag
                the quantity to its side. */}
            <span className="text-foreground font-medium">
              {item.quantity} ×{" "}
              <bdi>{viewOf(q)?.itemLabels[i] ?? quoteItemName(t.labels, item)}</bdi>
            </span>
            {viewOf(q)?.itemLabels[i] && item.customLabel && (
              <span className="text-muted-foreground block text-xs">
                {tq.originalLabel}: <bdi>{item.customLabel}</bdi>
              </span>
            )}
            <span className="text-muted-foreground block text-xs">
              {format(d.eachPrice, { price: formatMoney(item.unitPriceMinor, currency, locale) })}
              {item.quantity > 1 &&
                ` · ${formatMoney(item.unitPriceMinor * item.quantity, currency, locale)}`}
            </span>
          </li>
        ))}
      </ul>
    );
  };

  // Flights, accommodation, transfers. A legacy quote never answered the
  // flights question, so its silence is left out rather than read as "no";
  // its old ACCOMMODATION / AIRPORT_TRANSFER inclusions still show here.
  const travelCell = (q: QuoteRow) => {
    if (q.amountMinor === null) return notStated;
    const answered = q.flightsIncluded !== null;
    const transfers = [...q.transfers];
    if (q.includes.includes("AIRPORT_TRANSFER") && !transfers.includes("AIRPORT_HOTEL")) {
      transfers.push("AIRPORT_HOTEL");
    }
    const parts: React.ReactNode[] = [];
    if (q.flightsIncluded === true) {
      parts.push(format(d.flightsFor, { tickets: q.flightTickets ?? 1 }));
    } else if (q.flightsIncluded === false) {
      parts.push(<span className="text-muted-foreground">{d.flightsNotIncluded}</span>);
    }
    if (q.includes.includes("ACCOMMODATION")) {
      parts.push(
        q.accommodationNights
          ? format(d.lodgingNights, { nights: q.accommodationNights })
          : translateInclusion(t.labels, "ACCOMMODATION"),
      );
    } else if (answered) {
      parts.push(<span className="text-muted-foreground">{d.lodgingNotIncluded}</span>);
    }
    if (transfers.length > 0) {
      parts.push(
        format(d.transfersLabel, {
          list: transfers.map((k) => translateTransfer(t.labels, k)).join(", "),
        }),
      );
    } else if (answered) {
      parts.push(<span className="text-muted-foreground">{d.transfersNone}</span>);
    }
    if (parts.length === 0) return notStated;
    return (
      <ul className="space-y-1 text-sm">
        {parts.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
    );
  };

  // Each document opens in a new tab or downloads — the route checks that this
  // patient owns the request before streaming a byte.
  const documentsCell = (q: QuoteRow) => {
    if (q.attachments.length === 0) return notStated;
    return (
      <ul className="space-y-2">
        {q.attachments.map((a) => {
          const Icon = a.contentType === "application/pdf" ? FileText : ImageIcon;
          return (
            <li key={a.id} className="text-sm">
              <span className="text-foreground flex items-center gap-1.5">
                <Icon className="text-teal-deep h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 truncate" dir="auto" title={a.name}>
                  {a.name}
                </span>
              </span>
              <span className="mt-0.5 flex gap-3 ps-5 text-xs">
                <a
                  href={`/api/quote-attachments/${a.id}`}
                  target="_blank"
                  rel="noopener"
                  className="text-teal-deep inline-flex items-center gap-1 font-medium underline"
                >
                  <Eye className="h-3 w-3" />
                  {d.viewDocument}
                </a>
                <a
                  href={`/api/quote-attachments/${a.id}?download=1`}
                  className="text-teal-deep inline-flex items-center gap-1 font-medium underline"
                >
                  <Download className="h-3 w-3" />
                  {d.downloadDocument}
                </a>
              </span>
              {viewOf(q)?.documents[a.id]?.skipped && (
                <span className="text-muted-foreground mt-1 block ps-5 text-xs">
                  {skipLabel[viewOf(q)!.documents[a.id].skipped!]}
                </span>
              )}
              {viewOf(q)?.documents[a.id]?.text && (
                <details className="mt-1 ps-5 text-xs">
                  <summary className="text-teal-deep cursor-pointer">{tq.documentText}</summary>
                  <div className="bg-muted/40 mt-1 max-h-72 overflow-auto rounded-md p-2">
                    <p className="whitespace-pre-wrap">{viewOf(q)!.documents[a.id].text}</p>
                    <p className="text-muted-foreground mt-2">{tq.disclaimer}</p>
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const rows: Array<{ label: string; cell: (q: QuoteRow) => React.ReactNode }> = [
    {
      label: d.rowStatus,
      cell: (q) =>
        q.status ? (
          <QuoteDecisionButtons
            requestDentistId={q.requestDentistId}
            status={q.status}
            rejectedAuto={q.rejectedAuto}
            clinicName={q.clinicName}
            otherPending={
              quotes.filter(
                (o) => o.requestDentistId !== q.requestDentistId && o.status === "PENDING_DECISION",
              ).length
            }
          />
        ) : (
          <StatusBadge tone="waiting">{d.awaitingQuote}</StatusBadge>
        ),
    },
    { label: d.rowPrice, cell: priceCell },
    { label: d.rowTreatments, cell: treatmentsCell },
    {
      label: d.rowLocation,
      cell: (q) => [q.country, q.city].filter(Boolean).join(" ✦ ") || notStated,
    },
    {
      label: d.rowIncludes,
      cell: (q) => {
        // Accommodation and the airport pickup are shown under travel, with
        // their details, rather than twice.
        const keys = q.includes.filter((k) => !TRAVEL_INCLUSIONS.includes(k));
        return keys.length ? (
          <span className="flex flex-wrap gap-1.5">
            {keys.map((key) => (
              <span
                key={key}
                className="bg-teal-deep/10 text-teal-deep rounded-sm px-2 py-0.5 text-xs"
              >
                {translateInclusion(t.labels, key)}
              </span>
            ))}
          </span>
        ) : (
          notStated
        );
      },
    },
    { label: d.rowTravel, cell: travelCell },
    { label: d.rowTrips, cell: tripsCell },
    { label: d.rowSessions, cell: sessionsCell },
    {
      label: d.rowWarranty,
      cell: (q) =>
        q.warrantyYears === null ? (
          notStated
        ) : (
          <>
            {format(d.warranty, { years: q.warrantyYears })}
            {q.warrantyNote && (
              <span className="text-muted-foreground mt-1 block text-xs whitespace-pre-wrap">
                {viewOf(q)?.warrantyNote
                  ? translatedText(viewOf(q)!.warrantyNote!, q.warrantyNote)
                  : q.warrantyNote}
              </span>
            )}
          </>
        ),
    },
    {
      label: d.rowLanguages,
      cell: (q) =>
        q.spokenLanguages.length
          ? q.spokenLanguages.map((l) => translateLanguage(t.labels, l)).join(" ✦ ")
          : notStated,
    },
    { label: d.rowDocuments, cell: documentsCell },
    {
      label: d.rowNote,
      cell: (q) => {
        if (!q.note) return notStated;
        const translated = viewOf(q)?.note;
        return translated ? translatedText(translated, q.note) : q.note;
      },
    },
  ];

  const [statusRow, priceRow, ...detailRows] = rows;

  return (
    <>
      {/* Phones: one card per clinic, stacked. A three-column table at 390px
          meant scrolling sideways to compare and hunting for the approve
          buttons at the far edge. */}
      <ul className="space-y-4 sm:hidden">
        {quotes.map((q) => (
          <li key={q.dentistId} className="border-border/60 bg-card rounded-lg border p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-foreground font-semibold">{q.clinicName}</p>
                <p className="text-muted-foreground text-xs">{q.dentistName}</p>
              </div>
              {q.dentistId === cheapestId && (
                <span className="bg-teal-deep/10 text-teal-deep shrink-0 rounded-sm px-2 py-0.5 text-xs font-semibold">
                  {d.cheapest}
                </span>
              )}
            </div>
            {/* A clinic that hasn't answered yet has nothing to list: a column
                of "not stated" lines would bury the ones that did. */}
            {q.status !== null && (
              <>
                <div className="mt-3">{priceRow.cell(q)}</div>
                <dl className="divide-border/60 mt-3 divide-y text-sm">
                  {detailRows.map((row) => (
                    <div key={row.label} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2">
                      <dt className="text-muted-foreground text-xs">{row.label}</dt>
                      <dd className="text-foreground">{row.cell(q)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            <div className="border-border/60 mt-3 border-t pt-3">{statusRow.cell(q)}</div>
          </li>
        ))}
      </ul>

      {/* From sm up: the side-by-side table. It scrolls inside this box; the
        page never scrolls sideways. */}
      <div className="border-border/60 bg-card hidden overflow-x-auto rounded-lg border sm:block">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-border/60 border-b">
              <th className="text-muted-foreground w-32 px-4 py-3 text-start text-xs font-medium">
                {d.rowClinic}
              </th>
              {quotes.map((q) => (
                <th key={q.dentistId} className="px-4 py-3 text-start align-top">
                  <span className="text-foreground block font-semibold">{q.clinicName}</span>
                  <span className="text-muted-foreground block text-xs font-normal">
                    {q.dentistName}
                  </span>
                  {q.dentistId === cheapestId && (
                    <span className="bg-teal-deep/10 text-teal-deep mt-1.5 inline-block rounded-sm px-2 py-0.5 text-xs font-semibold">
                      {d.cheapest}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-border/60 divide-y">
            {rows.map((row) => (
              <tr key={row.label}>
                <th
                  scope="row"
                  className="text-muted-foreground bg-muted/30 px-4 py-3 text-start align-top text-xs font-medium"
                >
                  {row.label}
                </th>
                {quotes.map((q) => (
                  <td key={q.dentistId} className="text-foreground px-4 py-3 align-top">
                    {row.cell(q)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
