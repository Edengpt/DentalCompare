import { describe, expect, it } from "vitest";
import { locales } from "@/i18n/config";
import { clerkLegalPages, clerkLocalization } from "./clerk-legal";

describe("clerkLegalPages", () => {
  it("points the consent checkbox at our own documents, in the visitor's language", () => {
    expect(clerkLegalPages("he")).toEqual({
      termsPageUrl: "/he/terms",
      privacyPageUrl: "/he/privacy",
    });
  });
});

describe("clerkLocalization", () => {
  // Clerk ships some languages with these strings empty and falls back to
  // English, in the middle of an otherwise translated sign-up form.
  it.each(locales)("has the consent wording in %s", (locale) => {
    const legal = clerkLocalization(locale).signUp?.legalConsent;
    const label = legal?.checkbox?.label__termsOfServiceAndPrivacyPolicy;

    expect(label).toContain("termsOfServiceLink");
    expect(label).toContain("privacyPolicyLink");
    expect(legal?.continue?.title).toBeTruthy();
    expect(legal?.continue?.subtitle).toBeTruthy();
  });

  it("keeps the rest of Clerk's translation", () => {
    expect(clerkLocalization("he").signUp?.start?.title).toBe("צור את החשבון שלך");
  });
});
