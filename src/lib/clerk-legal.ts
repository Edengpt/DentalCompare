import { deDE, enUS, frFR, heIL, ruRU, trTR, zhCN } from "@clerk/localizations";
import type { Locale } from "@/i18n/config";

/**
 * The patient's "I accept the terms and the privacy policy" checkbox.
 *
 * Clerk draws it inside its own sign-up form, enforces it, and records when it
 * was ticked (`legalAcceptedAt` on the user). It appears only while "Require
 * express consent to legal documents" is switched on in the Clerk dashboard —
 * nothing here can turn it on. What lives here is where its links go and the
 * wording Clerk does not ship.
 */
export function clerkLegalPages(locale: Locale) {
  return { termsPageUrl: `/${locale}/terms`, privacyPageUrl: `/${locale}/privacy` };
}

const base = { he: heIL, en: enUS, ru: ruRU, fr: frFR, de: deDE, zh: zhCN, tr: trTR };

type LegalConsent = NonNullable<NonNullable<typeof enUS.signUp>["legalConsent"]>;

/** Languages whose `legalConsent` strings are empty in @clerk/localizations. */
const missingWording: Partial<Record<Locale, LegalConsent>> = {
  he: {
    checkbox: {
      // The documents are listed after a colon, not joined with ל/ול: a
      // one-letter prefix gets stranded when the line wraps before the link.
      label__termsOfServiceAndPrivacyPolicy:
        'קראתי ואני מסכים/ה: {{ termsOfServiceLink || link("תקנון (תנאי שימוש)") }} · {{ privacyPolicyLink || link("מדיניות פרטיות") }}',
      label__onlyTermsOfService:
        'קראתי ואני מסכים/ה: {{ termsOfServiceLink || link("תקנון (תנאי שימוש)") }}',
      label__onlyPrivacyPolicy:
        'קראתי ואני מסכים/ה: {{ privacyPolicyLink || link("מדיניות פרטיות") }}',
    },
    continue: {
      title: "אישור התקנון ומדיניות הפרטיות",
      subtitle: "כדי להמשיך יש לקרוא ולאשר",
    },
  },
  zh: {
    checkbox: {
      label__termsOfServiceAndPrivacyPolicy:
        '我同意{{ termsOfServiceLink || link("服务条款") }}和{{ privacyPolicyLink || link("隐私政策") }}',
      label__onlyTermsOfService: '我同意{{ termsOfServiceLink || link("服务条款") }}',
      label__onlyPrivacyPolicy: '我同意{{ privacyPolicyLink || link("隐私政策") }}',
    },
    continue: { title: "法律条款确认", subtitle: "请阅读并同意条款后继续" },
  },
};

export function clerkLocalization(locale: Locale) {
  const wording = missingWording[locale];
  if (!wording) return base[locale];
  return { ...base[locale], signUp: { ...base[locale].signUp, legalConsent: wording } };
}
