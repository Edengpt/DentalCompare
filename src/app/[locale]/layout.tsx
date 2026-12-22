import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import localFont from "next/font/local";
import Script from "next/script";
import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import { Toaster } from "@/components/ui/sonner";
import { I18nProvider } from "@/i18n/provider";
import { getDictionary } from "@/i18n/get-dictionary";
import { defaultLocale, dir, intlLocale, isLocale, locales, type Locale } from "@/i18n/config";
import { clerkLegalPages, clerkLocalization } from "@/lib/clerk-legal";
import { ACCESSIBILITY_WIDGET_SRC, accessibilityWidgetSettings } from "@/lib/accessibility-widget";
import { COOKIE_BANNER_LOADER } from "@/lib/cookie-banner";
import "@clerk/ui/themes/shadcn.css";
import "../globals.css";

/**
 * This IS the root layout — it owns <html> and <body>.
 *
 * It lives under [locale] rather than at src/app/ because `lang` and `dir` have
 * to come from the route parameter. A root layout one level up would have to
 * hardcode them, which is exactly the assumption being removed. Next supports
 * nesting the root layout in the dynamic segment for this reason.
 */

// One face for everything, Hebrew and Latin alike. Headings used to be set in
// a serif (Frank Ruhl Libre); globals.css now points --font-serif at this too,
// so every `font-display` heading follows without touching its markup.
//
// The font file lives in the repo (src/app/fonts) instead of coming from
// next/font/google, because the Google download failed a CI build once
// (2026-12-05) and the build should not depend on reaching Google. It is
// Rubik's variable font (SIL OFL, see Rubik-OFL.txt), cut to weights 400-700
// and to the Hebrew, Latin, Latin Extended (Turkish ğ, ş, ı) and Cyrillic
// (Russian) ranges the old setup loaded. Rubik has no Chinese glyphs; those
// fall back to the system's CJK face, which is what Chinese readers expect.
const rubik = localFont({
  src: "../fonts/Rubik.woff2",
  variable: "--font-sans",
  weight: "400 700",
  display: "swap",
});

/** Pre-render both locales rather than resolving them per request. */
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

/** Tints the mobile browser bar to match the navy header. */
export const viewport: Viewport = { themeColor: "#0e2f55" };

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getDictionary(locale);
  // The link preview (WhatsApp, Facebook, LinkedIn) is English for every locale:
  // the sender's own language must not decide what an international recipient
  // sees. The page title and description stay in the page's language.
  const share = (await getDictionary("en")).meta;

  return {
    metadataBase: new URL("https://dentalcomparing.com"),
    title: { default: t.meta.title, template: "%s | DentalCompare" },
    description: t.meta.description,
    // Tells search engines these are translations of one another rather than
    // duplicate pages. x-default points at the default locale.
    alternates: {
      canonical: `/${locale}`,
      languages: {
        ...Object.fromEntries(locales.map((l) => [intlLocale[l], `/${l}`])),
        "x-default": `/${defaultLocale}`,
      },
    },
    openGraph: {
      type: "website",
      locale: intlLocale.en.replace("-", "_"),
      siteName: "DentalCompare",
      title: share.ogTitle,
      description: share.ogDescription,
    },
    twitter: { card: "summary_large_image" },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  // A path like /de/... reaches here with an unsupported segment. 404 rather
  // than fall back silently, so a broken link stays visible.
  if (!isLocale(locale)) notFound();

  const typedLocale = locale as Locale;
  const dictionary = await getDictionary(typedLocale);

  return (
    <html
      lang={typedLocale}
      dir={dir[typedLocale]}
      className={`${rubik.variable} h-full antialiased`}
    >
      <head>
        {/* Cookie-consent banner (Data Lock), public pages only. Keep it first:
            React hoists Next's own async chunks above it, but every other
            third-party script has to come after. */}
        <script dangerouslySetInnerHTML={{ __html: COOKIE_BANNER_LOADER }} />
        {/* Settings for the accessibility toolbar loaded at the end of <body>. */}
        <script dangerouslySetInnerHTML={{ __html: accessibilityWidgetSettings(typedLocale) }} />
      </head>
      <body className="bg-background text-foreground flex min-h-full flex-col">
        {/* Skip link (WCAG 2.4.1): the first thing a keyboard user tabs to.
            Hidden until focused; every page's <main> carries id="main-content". */}
        <a
          href="#main-content"
          // Light chip so it stands out against the navy header; padding is
          // set under focus: because not-sr-only resets it to 0.
          className="bg-cream text-teal-deep focus-visible:outline-teal sr-only rounded-md text-sm font-semibold shadow-lg focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:px-4 focus:py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {dictionary.common.skipToContent}
        </a>
        <ClerkProvider
          localization={clerkLocalization(typedLocale)}
          appearance={{ theme: shadcn, options: clerkLegalPages(typedLocale) }}
        >
          {/* The dictionary is already loaded on the server; the provider hands
              client components their strings without a second fetch, and only
              this locale's copy ever reaches the browser. */}
          <I18nProvider locale={typedLocale} dictionary={dictionary}>
            {children}
            <Toaster position="top-center" richColors closeButton />
          </I18nProvider>
        </ClerkProvider>
        {/* Accessibility toolbar (Vee), every page. afterInteractive because it
            inserts itself at the top of <body>: any earlier and React finds a
            page that differs from the server's and renders it all again. */}
        <Script
          src={ACCESSIBILITY_WIDGET_SRC}
          strategy="afterInteractive"
          crossOrigin="anonymous"
          data-cfasync="false"
        />
      </body>
    </html>
  );
}
