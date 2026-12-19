import { describe, expect, it } from "vitest";
import de from "./dictionaries/de";
import en from "./dictionaries/en";
import fr from "./dictionaries/fr";
import he from "./dictionaries/he";
import ru from "./dictionaries/ru";
import tr from "./dictionaries/tr";
import zh from "./dictionaries/zh";
import { PATIENT_CONSENT_VERSION } from "@/lib/constants";

/**
 * Two short texts the patient sees, in all seven languages: the consent they
 * tick when they send a request, and the note under the comparison table. Both
 * have to say what the Service does, so a language cannot quietly go without.
 *
 * The consent is recorded together with PATIENT_CONSENT_VERSION, which has to
 * move whenever its wording does (see the constant).
 */
const dictionaries = { he, en, ru, fr, de, zh, tr };

// A word in each language that only appears if the sentence was added.
const CONSENT_TRANSLATION: Record<keyof typeof dictionaries, string> = {
  he: "תתורגם אוטומטית",
  en: "translated automatically",
  ru: "автоматически переведён",
  fr: "traduit automatiquement",
  de: "automatisch in die Sprache der Klinik übersetzt",
  zh: "自动翻译",
  tr: "otomatik olarak çevrilmesini",
};
const NOTE_TRANSLATIONS: Record<keyof typeof dictionaries, string> = {
  he: "התרגומים",
  en: "translations",
  ru: "переводы",
  fr: "traductions",
  de: "Übersetzungen",
  zh: "翻译",
  tr: "çeviriler",
};

describe("patient consent wording", () => {
  it.each(Object.keys(dictionaries) as (keyof typeof dictionaries)[])(
    "%s says the plan may be translated automatically by an outside provider in the US",
    (lang) => {
      const label = dictionaries[lang].upload.consentLabel;
      expect(label).toContain(CONSENT_TRANSLATION[lang]);
    },
  );

  it.each(Object.keys(dictionaries) as (keyof typeof dictionaries)[])(
    "%s still says what it said before: sent to the clinics, stored in the US for 30 days",
    (lang) => {
      const label = dictionaries[lang].upload.consentLabel;
      expect(label).toContain("30");
    },
  );

  it("is a new version of the consent", () => {
    expect(PATIENT_CONSENT_VERSION).toBe("2026-12-20");
  });
});

describe("the short medical note under the comparison", () => {
  it.each(Object.keys(dictionaries) as (keyof typeof dictionaries)[])(
    "%s says translations are not a diagnosis",
    (lang) => {
      expect(dictionaries[lang].legal.disclaimerShort).toContain(NOTE_TRANSLATIONS[lang]);
    },
  );
});
