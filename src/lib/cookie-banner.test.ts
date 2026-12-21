import { describe, expect, it, vi } from "vitest";
import { locales } from "@/i18n/config";
import { COOKIE_BANNER_LOADER, COOKIE_BANNER_SRC, loadsCookieBanner } from "./cookie-banner";

/** Runs the inline loader the way a browser would, on the given path. */
function writtenOn(pathname: string): string[] {
  const write = vi.fn();
  new Function("location", "document", COOKIE_BANNER_LOADER)({ pathname }, { write });
  return write.mock.calls.map(([html]) => html as string);
}

const PRIVATE_PATHS = [
  "/he/dashboard",
  "/he/dashboard/treatments/abc",
  "/he/request/new",
  "/he/request/abc/upload",
  "/en/quote/secret-token",
  "/en/clinics/documents/secret-token",
  "/en/clinics/billing/secret-token",
  "/en/clinics/dashboard/patients",
  "/en/clinics/requests/abc",
  "/he/admin",
  "/he/sign-in",
  "/he/sign-up",
  "/he/verify-phone",
];

describe("cookie banner", () => {
  it("writes the Data Lock tag on public pages in every language", () => {
    for (const locale of locales) {
      for (const path of [
        `/${locale}`,
        `/${locale}/`,
        `/${locale}/pricing`,
        `/${locale}/privacy-policy`,
        `/${locale}/cookie-policy`,
        `/${locale}/clinics/join`,
      ]) {
        expect(writtenOn(path), path).toEqual([`<script src="${COOKIE_BANNER_SRC}"></script>`]);
      }
    }
  });

  it("never loads on private pages or addresses that carry a token", () => {
    for (const path of PRIVATE_PATHS) {
      expect(loadsCookieBanner(path), path).toBe(false);
      expect(writtenOn(path), path).toEqual([]);
    }
  });

  it("does not match a private page that merely starts like a public one", () => {
    for (const path of ["/he/pricing/secret", "/he/dentists/abc", "/he/termsx", "/xx/pricing"]) {
      expect(writtenOn(path), path).toEqual([]);
    }
  });
});
