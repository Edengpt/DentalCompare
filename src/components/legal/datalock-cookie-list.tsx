/**
 * The list of cookies Data Lock's scan found, filled in by its tag
 * (src/lib/cookie-banner.ts), so it follows new scans without a deploy.
 *
 * The tag replaces the content only once its list has arrived. Until then, and
 * wherever the tag is missing, the visitor sees a link that reloads the page.
 * Having the element here also stops the tag's "auto insert" setting from
 * adding a second copy at the bottom of the page.
 */
export function DataLockCookieList({ language }: { language: "he" | "en" }) {
  const fallback =
    language === "he"
      ? 'הרשימה נטענת מ-Data Lock. אם היא לא מופיעה, <a href="" class="underline">טען את העמוד מחדש</a>.'
      : 'The list is loading from Data Lock. If it does not appear, <a href="" class="underline">reload the page</a>.';
  return (
    <div
      className="dl-policy-live text-muted-foreground"
      data-dl-policy="cookies"
      data-dl-locale={language}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: `<p>${fallback}</p>` }}
    />
  );
}
