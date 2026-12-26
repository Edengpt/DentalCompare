import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import enDictionary from "@/i18n/dictionaries/en";
import heDictionary from "@/i18n/dictionaries/he";
import { I18nProvider } from "@/i18n/provider";
import PrivacyContentEn from "./content.en";
import PrivacyContentHe from "./content.he";

/**
 * The policy describes what the code does with a patient's documents, so these
 * pin the facts that matter: which provider gets what, when, and how long it
 * is kept. They also keep the Hebrew and English versions saying the same thing,
 * since every other language shows the English one.
 */
// The cookie-policy link needs the language provider, as on the real page.
const render = (locale: "en" | "he") =>
  renderToStaticMarkup(
    // The provider's props type makes `children` required, which createElement
    // only accepts as a prop; the lint rule against that is for JSX.
    // eslint-disable-next-line react/no-children-prop
    createElement(I18nProvider, {
      locale,
      dictionary: locale === "he" ? heDictionary : enDictionary,
      children: createElement(locale === "he" ? PrivacyContentHe : PrivacyContentEn),
    }),
  );
const en = render("en");
const he = render("he");
// Entities and tags out of the way, so a phrase can be matched as it reads.
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&rsquo;/g, "'")
    .replace(/\s+/g, " ");

describe("privacy policy", () => {
  it("has the same sections in Hebrew and English", () => {
    const headings = (html: string) => (html.match(/<h2/g) ?? []).length;
    expect(headings(en)).toBe(headings(he));
    expect(headings(en)).toBeGreaterThan(8);
  });

  it("names Anthropic as the provider that translates, in both languages", () => {
    for (const html of [en, he]) {
      expect(html).toContain("Anthropic");
      expect(html.match(/Anthropic/g)!.length).toBeGreaterThanOrEqual(2);
    }
    expect(text(en)).toContain("automatic translation");
    expect(text(he)).toContain("תרגום אוטומטי");
  });

  it("says the x-ray is never sent for translation", () => {
    expect(text(en)).toContain("never the x-ray");
    expect(text(he)).toContain("ולעולם לא את צילום השיניים");
  });

  it("covers both ways a document reaches the provider", () => {
    // A clinic asks for the plan in its language; the patient asks for a quote in theirs.
    expect(text(en)).toContain("a clinic you selected asks for it");
    expect(text(en)).toContain("when you press the button to translate them");
    expect(text(he)).toContain("מרפאה שבחרת מבקשת");
    expect(text(he)).toContain("כשאתה לוחץ על הכפתור לתרגם אותם");
  });

  it("no longer describes the explanation button the patient used to press", () => {
    expect(text(en)).not.toContain("only when you press the button for it");
    expect(text(en)).not.toContain("when you ask for an explanation");
    expect(text(he)).not.toContain("רק כשאתה לוחץ על הכפתור לכך");
    expect(text(he)).not.toContain("כשאתה מבקש הסבר");
  });

  it("says translations are kept as briefly as the documents, and encrypted the same", () => {
    expect(text(en)).toContain(
      "and the translations made from them are deleted automatically 30 days",
    );
    expect(text(en)).toContain("their translations and the notes you wrote");
    expect(text(en)).toContain("and of their translations, at rest (AES-256)");
    expect(text(he)).toContain("והתרגומים שנעשו מהם נמחקים אוטומטית 30 יום");
    expect(text(he)).toContain("את תרגומיהם ואת ההערות שכתבת");
    expect(text(he)).toContain("ושל תרגומיהם, באחסון (AES-256)");
  });

  it("names the operator and how to reach them, in both languages", () => {
    for (const html of [en, he]) {
      expect(html).toContain("mailto:edenbuchrisnew@gmail.com");
      expect(html).toContain("tel:0586377796");
      expect(html).toContain("https://www.datalock.co.il/");
    }
    expect(text(en)).toContain("Site operator: Eden Buchris, Nokdim 76, Gush Etzion");
    expect(text(he)).toContain("DentalCompare (להלן");
    expect(text(he)).toContain("מפעיל האתר: עדן בוכריס, נוקדים 76, גוש עציון");
  });

  it("still says documents go only to the clinics the patient selected", () => {
    expect(text(en)).toContain("only to the clinics you explicitly selected");
    expect(text(he)).toContain("אך ורק למרפאות שבחרת במפורש");
  });
});
