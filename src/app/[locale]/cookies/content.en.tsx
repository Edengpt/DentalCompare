import { DataLockCookieList } from "@/components/legal/datalock-cookie-list";
import { Section, P, List } from "@/components/legal/legal-layout";
import { SITE_CONFIG } from "@/lib/constants";

export const cookiesTitleEn = "Cookie Policy";

/**
 * The consent, category and preference texts come from Data Lock's policy
 * template. Section 4 also lists the cookies its scan has not picked up.
 */
export default function CookiesContentEn() {
  return (
    <>
      <P>
        This policy explains how {SITE_CONFIG.name} uses cookies and similar technologies, and how
        you can control them.
      </P>
      <Section heading="1. What are cookies?">
        <P>
          Cookies are small text files downloaded to your computer, mobile phone, or other device
          when you visit a website. They may allow the website to recognise your device, remember
          your choices, improve your experience, analyse website performance, and, where you have
          consented, personalise content or advertising.
        </P>
      </Section>
      <Section heading="2. Which cookies we use">
        <P>
          The service currently uses <strong>essential cookies only</strong>, needed for it to
          function:
        </P>
        <List
          items={[
            "Authentication and sign-in cookies (managed through Clerk) — these keep you signed in and secure your session.",
            "Basic security and operational cookies — to prevent abuse.",
            "Cookies that hold your choices — site language, consent preferences and accessibility toolbar settings.",
          ]}
        />
        <P>
          We do not currently use third-party advertising or marketing tracking cookies. If any are
          added in future (analytics or advertising, for example), we will update this policy and
          ask for consent where required.
        </P>
      </Section>
      <Section heading="3. Cookie categories">
        <P>
          Data Lock scans and maps the site periodically. Cookies are divided into the categories
          below. Except for strictly necessary cookies, they are activated only with your consent. A
          category described here is not necessarily in use: section 4 lists what was actually
          found.
        </P>
        <List
          items={[
            <span key="0">
              <strong>Strictly necessary cookies:</strong> essential for core functions such as
              navigation, access to secure areas, and saving privacy preferences. The site may not
              function properly without them, and this category cannot be disabled.
            </span>,
            <span key="1">
              <strong>Preference / functional cookies:</strong> allow the site to remember choices
              made previously, such as language, region, or other preferences, to provide a more
              personalised experience.
            </span>,
            <span key="2">
              <strong>Performance / analytics cookies:</strong> help the site operator understand
              how visitors interact with the site (for example, which pages are popular and how long
              visitors remain), using aggregated or analytical information to improve performance.
            </span>,
            <span key="3">
              <strong>Targeting / marketing cookies:</strong> may be used to follow activity across
              websites, display relevant or personalised advertising, and measure the effectiveness
              of advertising campaigns.
            </span>,
          ]}
        />
      </Section>
      <Section heading="4. The cookies on this site">
        <DataLockCookieList language="en" />
        <P>Other cookies the site uses:</P>
        <List
          items={[
            <span key="0">
              <code dir="ltr">NEXT_LOCALE</code> — DentalCompare. Keeps the site language you chose.
              Expires after 1 year.
            </span>,
            <span key="1">
              <code dir="ltr">dc_start</code> — DentalCompare. Keeps the treatment type and country
              you chose in the homepage search. Expires after 1 day.
            </span>,
            <span key="2">
              <code dir="ltr">ccbv_consent, ccbv_uid</code> — Data Lock. Keep your consent choice
              and a random identifier used to record it. Expire after 1 year.
            </span>,
            <span key="3">
              <code dir="ltr">_vp_sessionjs_cookie</code> — Vee. Keeps the settings you chose in the
              accessibility toolbar. Expires after 1 day.
            </span>,
            <span key="4">
              <code dir="ltr">vp_cache_exp_*</code> — Vee. Lets the accessibility toolbar load
              quickly. Expires after about 1 hour.
            </span>,
          ]}
        />
        <P>
          Clerk, Data Lock and Vee also keep similar operational information in the browser&rsquo;s
          local storage (localStorage).
        </P>
      </Section>
      <Section heading="5. Consent management with Data Lock">
        <P>
          To support your right to privacy and control over your information, the site uses Data
          Lock&rsquo;s consent-management system, which runs on the site&rsquo;s public pages:
        </P>
        <List
          items={[
            <span key="0">
              <strong>Pre-consent blocking of tracking tools:</strong> non-essential cookies,
              scripts, and third-party tracking systems are blocked when you first enter the site
              and remain blocked until you give active, informed consent through the consent notice.
            </span>,
            <span key="1">
              <strong>Scanning and classification:</strong> the site is scanned periodically to
              identify cookies and similar technologies and classify them by purpose, source,
              activity and duration, helping keep the list in section 4 current.
            </span>,
            <span key="2">
              <strong>Consent records:</strong> the system records and secures visitors’ privacy
              choices and changes to them, so that evidence and reports can be produced for
              compliance reviews or lawful regulatory requests.
            </span>,
          ]}
        />
        <P>
          The system is intended to ensure that tracking, or transfers of personal information to
          third parties such as advertising networks, do not take place without your prior, explicit
          consent through the consent notice.
        </P>
      </Section>
      <Section heading="6. Essential cookies need no consent">
        <P>
          Essential cookies are necessary to provide the service and therefore do not require prior
          consent. Non-essential cookies, if and when they are introduced, will be set only with
          your agreement.
        </P>
      </Section>
      <Section heading="7. Controlling your cookie preferences">
        <List
          items={[
            <span key="0">
              <strong>Privacy preferences on the site:</strong> you may change or withdraw your
              consent at any time by clicking the Data Lock cookie icon in the corner of the screen
              on the site’s public pages.
            </span>,
            <span key="1">
              <strong>Browser settings:</strong> most browsers allow you to block or delete cookies
              through their settings. Blocking all cookies, including essential ones, may prevent
              you from signing in and impair the availability of certain services.
            </span>,
          ]}
        />
      </Section>
      <Section heading="8. Contact">
        <P>For questions about cookies: {SITE_CONFIG.supportEmail}.</P>
      </Section>
    </>
  );
}
