import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import enDictionary from "@/i18n/dictionaries/en";
import heDictionary from "@/i18n/dictionaries/he";
import { I18nProvider } from "@/i18n/provider";
import { SUBSCRIPTION_CONTRACT_VERSION } from "@/lib/constants";
import ClinicAgreementContentEn from "./content.en";
import ClinicAgreementContentHe from "./content.he";

/**
 * The agreement says what the Service does with a clinic's documents, so these
 * pin the facts that matter, and keep the Hebrew and English versions saying the
 * same thing (the page shows one or the other).
 */
const render = (locale: "en" | "he") =>
  renderToStaticMarkup(
    // The provider's props type makes `children` required, which createElement
    // only accepts as a prop; the lint rule against that is for JSX.
    // eslint-disable-next-line react/no-children-prop
    createElement(I18nProvider, {
      locale,
      dictionary: locale === "he" ? heDictionary : enDictionary,
      children: createElement(
        locale === "he" ? ClinicAgreementContentHe : ClinicAgreementContentEn,
      ),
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

describe("clinic agreement", () => {
  it("has the same sections in Hebrew and English", () => {
    const headings = (html: string) => (html.match(/<h2/g) ?? []).length;
    expect(headings(en)).toBe(headings(he));
    expect(headings(en)).toBeGreaterThan(18);
  });

  it("has an automatic-translation section after patient data, in both languages", () => {
    expect(text(en)).toContain("6a. Automatic translation");
    expect(text(he)).toContain("6א. תרגום אוטומטי");
    for (const html of [en, he]) {
      expect(html.indexOf("Anthropic")).toBeGreaterThan(html.indexOf("<h2")); // named as the provider
    }
  });

  it("tells the clinic its plan translation never includes the x-ray", () => {
    expect(text(en)).toContain("never the x-ray");
    expect(text(he)).toContain("ולעולם לא צילום השיניים");
  });

  it("tells the clinic that what it writes and attaches to a quote is sent for translation", () => {
    expect(text(en)).toContain("those documents are sent to the service provider");
    expect(text(he)).toContain("הטקסט והמסמכים נשלחים לספק השירות");
    expect(text(en)).toContain("confirms it has the right to allow it");
    expect(text(he)).toContain("מאשרת שיש לה זכות להתיר זאת");
  });

  it("keeps other patients' information out of a quote's attachments", () => {
    expect(text(en)).toContain("no document containing information about another patient");
    expect(text(he)).toContain("ולא מסמך שמכיל מידע על מטופל אחר");
  });

  it("keeps the translation from changing what the clinic offered", () => {
    expect(text(en)).toContain("does not change what the Clinic offered");
    expect(text(he)).toContain("אינו משנה את מה שהמרפאה הציעה");
    expect(text(en)).toContain("not rely on a translation alone");
    expect(text(he)).toContain("ולא להסתמך על תרגום בלבד");
  });

  it("points to the existing limit on the Operator's liability, which exists", () => {
    expect(text(en)).toContain("limited as set out in section 11");
    expect(text(he)).toContain("מוגבלת כמפורט בסעיף 11");
    expect(text(en)).toContain("11. Limitation of the Operator");
    expect(text(he)).toContain("11. הגבלת אחריות");
  });

  it("says that using the translation is not the clinic passing data to a third party", () => {
    expect(text(en)).toContain("not a transfer of information by the Clinic to a third party");
    expect(text(he)).toContain("אינו העברת מידע על ידי המרפאה לצד שלישי");
    // ...while section 6 still forbids the clinic doing so itself.
    expect(text(en)).toContain("Not to pass it to any third party");
    expect(text(he)).toContain("לא להעביר את המידע לצד שלישי");
  });

  it("is recorded as a new version of the agreement", () => {
    expect(SUBSCRIPTION_CONTRACT_VERSION).toBe("2026-12-sub-v6");
  });
});
