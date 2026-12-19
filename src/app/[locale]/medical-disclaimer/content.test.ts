import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import enDictionary from "@/i18n/dictionaries/en";
import heDictionary from "@/i18n/dictionaries/he";
import { I18nProvider } from "@/i18n/provider";
import DisclaimerContentEn from "./content.en";
import DisclaimerContentHe from "./content.he";

/**
 * The disclosure has to describe what the Service does today. These pin that it
 * speaks of translation and no longer of an explanation that is not in the flow,
 * and keep the Hebrew and English versions saying the same thing.
 */
const render = (locale: "en" | "he") =>
  renderToStaticMarkup(
    // The provider's props type makes `children` required, which createElement
    // only accepts as a prop; the lint rule against that is for JSX.
    // eslint-disable-next-line react/no-children-prop
    createElement(I18nProvider, {
      locale,
      dictionary: locale === "he" ? heDictionary : enDictionary,
      children: createElement(locale === "he" ? DisclaimerContentHe : DisclaimerContentEn),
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

describe("medical disclosure", () => {
  it("has the same sections in Hebrew and English", () => {
    const headings = (html: string) => (html.match(/<h2/g) ?? []).length;
    expect(headings(en)).toBe(headings(he));
    expect(headings(en)).toBe(8);
  });

  it("describes automatic translation, in both languages", () => {
    expect(text(en)).toContain("2. Automatic (AI) translation");
    expect(text(he)).toContain("2. תרגום אוטומטי (בינה מלאכותית)");
  });

  it("no longer describes an explanation of the plan that is not in the flow", () => {
    expect(text(en)).not.toContain("plain-language explanation of your treatment plan");
    expect(text(en)).not.toContain("an automatic explanation");
    expect(text(he)).not.toContain("הסבר בשפה פשוטה של תוכנית הטיפול");
    expect(text(he)).not.toContain("הסבר אוטומטי");
  });

  it("says a translation is a reading aid, that may be wrong, and not a diagnosis", () => {
    expect(text(en)).toContain("A translation is a reading aid");
    expect(text(en)).toContain("inaccurate or wrong");
    expect(text(en)).toContain("It is not a diagnosis or a medical opinion");
    expect(text(he)).toContain("תרגום הוא עזר לקריאה");
    expect(text(he)).toContain("לא מדויק או שגוי");
    expect(text(he)).toContain("אינו אבחנה ואינו חוות דעת רפואית");
  });

  it("says the original is what counts, and to check it", () => {
    expect(text(en)).toContain("the original is what counts");
    expect(text(en)).toContain("Check the original before relying on a translation");
    expect(text(he)).toContain("המקור הוא שקובע");
    expect(text(he)).toContain("יש לבדוק את המקור לפני שמסתמכים על תרגום");
  });

  it("says a quote read in translation is the quote the clinic wrote", () => {
    expect(text(en)).toContain("the original is what the clinic offered");
    expect(text(he)).toContain("מה שהמרפאה הציעה הוא המקור");
  });

  it("limits the Operator's liability for a translation", () => {
    expect(text(en)).toContain("an automatic translation or a quote");
    expect(text(he)).toContain("תרגום אוטומטי או על הצעת מחיר");
  });
});
