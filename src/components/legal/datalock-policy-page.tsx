import { Header } from "@/components/shared/header";
import { Footer } from "@/components/shared/footer";
import type { Locale } from "@/i18n/config";

/**
 * An intentionally empty page that Data Lock fills with the policy managed in
 * its account: the tag (src/lib/cookie-banner.ts) looks for [data-dl-policy]
 * and replaces the element's content. Until the banner is enabled there, the
 * page stays blank. Our own documents remain at /privacy and /cookies.
 */
export function DataLockPolicyPage({
  kind,
  locale,
}: {
  kind: "privacy" | "cookies";
  locale: Locale;
}) {
  return (
    <>
      <Header />
      <main id="main-content" className="min-h-[60vh] flex-1">
        {/* The tag may fill the element before React hydrates it, hence the
            empty inner HTML and the suppressed warning. */}
        <div
          className="dl-policy-live mx-auto max-w-3xl px-6 py-12 leading-relaxed lg:px-10 lg:py-16"
          data-dl-policy={kind}
          data-dl-locale={locale}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: "" }}
        />
      </main>
      <Footer />
    </>
  );
}
