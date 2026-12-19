import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import enDictionary from "@/i18n/dictionaries/en";
import heDictionary from "@/i18n/dictionaries/he";
import { I18nProvider } from "@/i18n/provider";
import TermsContentEn from "./content.en";
import TermsContentHe from "./content.he";

/**
 * The terms have to describe what the Service does today. These pin that they
 * speak of automatic translation, no longer of an explanation that is not in the
 * flow, and keep the Hebrew and English versions saying the same thing.
 */
const render = (locale: "en" | "he") =>
  renderToStaticMarkup(
    // The provider's props type makes `children` required, which createElement
    // only accepts as a prop; the lint rule against that is for JSX.
    // eslint-disable-next-line react/no-children-prop
    createElement(I18nProvider, {
      locale,
      dictionary: locale === "he" ? heDictionary : enDictionary,
      children: createElement(locale === "he" ? TermsContentHe : TermsContentEn),
    }),
  );
const en = render("en");
const he = render("he");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&rsquo;/g, "'")
    .replace(/\s+/g, " ");

describe("terms of use", () => {
  it("has the same sections in Hebrew and English", () => {
    const headings = (html: string) => (html.match(/<h2/g) ?? []).length;
    expect(headings(en)).toBe(headings(he));
    expect(headings(en)).toBe(19);
  });

  it("describes automatic translation of the plan and of a quote, in both languages", () => {
    expect(text(en)).toContain(
      "a clinic can ask to have the treatment plan a patient sent it translated",
    );
    expect(text(en)).toContain(
      "a patient can ask to have the text and documents a clinic attached to its quote translated",
    );
    expect(text(he)).toContain("מרפאה יכולה לבקש לתרגם לשפתה את תוכנית הטיפול");
    expect(text(he)).toContain("מטופל יכול לבקש לתרגם לשפתו את הטקסט והמסמכים");
  });

  it("says a translation is a reading aid and the original is what counts", () => {
    expect(text(en)).toContain(
      "A translation is a reading aid, not a substitute for the original, and the original is what counts",
    );
    expect(text(he)).toContain("תרגום הוא עזר לקריאה ואינו תחליף למקור, והמקור הוא שקובע");
  });

  it("covers translation in the user-content permission, never the x-ray, shown only to the other side", () => {
    expect(text(en)).toContain("(never the x-ray)");
    expect(text(en)).toContain("shown only to the other side of that request, beside the original");
    expect(text(he)).toContain("(לעולם לא צילום השיניים)");
    expect(text(he)).toContain("מוצג רק לצד השני של אותה בקשה, לצד המקור");
  });

  it("names translation among the third-party services, and limits liability for a mistaken one", () => {
    expect(text(en)).toContain("sign-in, payment processing or automatic translation");
    expect(text(he)).toContain("הזדהות, סליקה או תרגום אוטומטי");
    expect(text(en)).toContain("or on an automatic translation, which may contain mistakes");
    expect(text(he)).toContain("או על תרגום אוטומטי שעלול להכיל טעויות");
  });

  it("no longer speaks of an automatic explanation that is not in the flow", () => {
    expect(text(en)).not.toMatch(/explanation/i);
    expect(text(he)).not.toContain("הסבר");
  });
});
