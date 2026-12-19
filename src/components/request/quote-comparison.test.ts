import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import he from "@/i18n/dictionaries/he";
import type { QuoteRow } from "@/lib/quotes";
import type { QuoteTranslationView } from "@/lib/quote-translation/schema";

// The approve and reject buttons need the router and a signed-in page; this
// test is about the words in the table, not about them.
vi.mock("./quote-decision-buttons", () => ({ QuoteDecisionButtons: () => null }));

import { QuoteComparison } from "./quote-comparison";

const row: QuoteRow = {
  dentistId: "d1",
  requestDentistId: "rd1",
  status: "PENDING_DECISION",
  dentistName: "Dr. Kovacs",
  clinicName: "Budapest Smile",
  city: "Budapest",
  amountMinor: 320000,
  currency: "EUR",
  note: "Inkl. Röntgen und Transfer",
  country: "Hungary",
  spokenLanguages: ["English"],
  includes: [],
  accommodationNights: null,
  tripsRequired: 1,
  daysPerTrip: 5,
  weeksBetweenTrips: null,
  sessionsRequired: 1,
  weeksBetweenSessions: null,
  warrantyYears: 5,
  warrantyNote: "Gilt nur bei jährlicher Kontrolle",
  rejectedAuto: false,
  items: [
    {
      category: "OTHER",
      treatment: "OTHER",
      variant: null,
      customLabel: "Spezial-CT",
      quantity: 1,
      unitPriceMinor: 15000,
    },
  ],
  discountMinor: null,
  flightsIncluded: null,
  flightTickets: null,
  transfers: [],
  attachments: [
    { id: "a1", name: "angebot.pdf", contentType: "application/pdf" },
    { id: "a2", name: "lang.pdf", contentType: "application/pdf" },
    { id: "a3", name: "scan.jpg", contentType: "image/jpeg" },
  ],
};

const view: QuoteTranslationView = {
  sourceLanguage: "de",
  note: "כולל צילום רנטגן והעברה",
  warrantyNote: "תקף רק בבדיקה שנתית",
  itemLabels: { 0: "בדיקת CT מיוחדת" },
  documents: {
    a1: { text: "הצעת מחיר: שתל אחד — 1,450 €", skipped: null },
    a2: { text: null, skipped: "too_long" },
    a3: { text: null, skipped: null },
  },
};

function render(translations?: Record<string, QuoteTranslationView>) {
  return renderToStaticMarkup(
    createElement(QuoteComparison, {
      t: he,
      locale: "he",
      quotes: [row],
      cheapestId: "d1",
      patientCurrency: "ILS",
      converted: {},
      translations,
    }),
  );
}

describe("QuoteComparison with translations", () => {
  it("shows the clinic's words as they are when nothing was translated", () => {
    const html = render();
    expect(html).toContain("Inkl. Röntgen und Transfer");
    expect(html).not.toContain(he.quoteTranslation.translatedLabel);
    expect(html).not.toContain(he.quoteTranslation.documentText);
  });

  it("shows the translated note in the table, with the original one click away", () => {
    const html = render({ rd1: view });
    expect(html).toContain("כולל צילום רנטגן והעברה");
    // The original is kept inside a <details>, not thrown away.
    expect(html).toMatch(/<details[^>]*>[\s\S]*Inkl\. Röntgen und Transfer[\s\S]*<\/details>/);
    expect(html).toContain(he.quoteTranslation.originalLabel);
    expect(html).toContain(he.quoteTranslation.translatedLabel);
  });

  it("translates the warranty note and a treatment name the clinic typed", () => {
    const html = render({ rd1: view });
    expect(html).toContain("תקף רק בבדיקה שנתית");
    expect(html).toContain("בדיקת CT מיוחדת");
    // The clinic's own name for the treatment stays visible under it.
    expect(html).toContain("Spezial-CT");
  });

  it("shows a document's translated text as plain text, and leaves the file link alone", () => {
    const html = render({ rd1: view });
    expect(html).toContain("הצעת מחיר: שתל אחד — 1,450 €");
    expect(html).toContain(he.quoteTranslation.documentText);
    expect(html).toContain(he.quoteTranslation.disclaimer);
    expect(html).toContain("/api/quote-attachments/a1");
    expect(html).toContain("/api/quote-attachments/a1?download=1");
  });

  it("says why a document was left out, and shows nothing for one with no text", () => {
    const html = render({ rd1: view });
    expect(html).toContain(he.quoteTranslation.docTooLong);
    // The table is rendered once for phones and once for wide screens. Only the
    // document that has text gets a translation box in each, not the empty one.
    const layouts = html.split("/api/quote-attachments/a1?download=1").length - 1;
    expect(layouts).toBeGreaterThan(0);
    expect(html.split(he.quoteTranslation.documentText).length - 1).toBe(layouts);
  });

  it("changes no number on the page", () => {
    const plain = render();
    const translated = render({ rd1: view });
    for (const amount of ["3,200", "150"]) {
      expect(translated.includes(amount)).toBe(plain.includes(amount));
    }
  });

  it("ignores a translation that belongs to another quote", () => {
    const html = render({ someoneElse: view });
    expect(html).toContain("Inkl. Röntgen und Transfer");
    expect(html).not.toContain("כולל צילום רנטגן והעברה");
  });
});
