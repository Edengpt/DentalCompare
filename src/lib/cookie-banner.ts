import { locales } from "@/i18n/config";

/** Data Lock's cookie-consent tag for this site. The id is public, not a secret. */
export const COOKIE_BANNER_SRC =
  "https://cdn.datalock.co.il/tag/d2d2093d1bf0b977fdd04b69f7acf1ce.js";

/**
 * Pages that load the banner, without the locale prefix ("" is the homepage).
 *
 * An allow-list on purpose. The tag can report the full page address to Data
 * Lock (its error telemetry sends location.href), and several of our addresses
 * carry an access token (/quote/…, /clinics/documents/…) or a request id. A new
 * page is therefore left out until someone adds it here.
 */
export const COOKIE_BANNER_PATHS = [
  "",
  "accessibility",
  "clinic-agreement",
  "clinics/join",
  "cookie-policy",
  "cookies",
  "dentists",
  "medical-disclaimer",
  "pricing",
  "privacy",
  "privacy-policy",
  "refunds",
  "terms",
] as const;

const PATH_PATTERN = `^/(?:${locales.join("|")})(?:/(?:${COOKIE_BANNER_PATHS.filter(Boolean).join("|")}))?/?$`;

export function loadsCookieBanner(pathname: string): boolean {
  return new RegExp(PATH_PATTERN).test(pathname);
}

/**
 * Inline loader, rendered as the first child of <head>.
 *
 * The path is checked in the browser because the root layout does not know it,
 * and reading it from request headers would make every static page dynamic.
 *
 * document.write (rather than createElement) keeps the tag parser-blocking, as
 * Data Lock's own snippet is: it has to run before any tracker it may need to
 * hold back. next/script's beforeInteractive does not fit: in the App Router it
 * queues the script behind Next's runtime, and preloads it on every page.
 */
export const COOKIE_BANNER_LOADER = `if(new RegExp(${JSON.stringify(PATH_PATTERN)}).test(location.pathname))document.write('<script src="${COOKIE_BANNER_SRC}"><\\/script>')`;
