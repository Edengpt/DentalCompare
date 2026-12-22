import { LEGAL_ENTITY } from "@/lib/legal-entity";
import { Section, P, List } from "@/components/legal/legal-layout";

export const accessibilityTitleEn = "Accessibility Statement";

const link = "text-teal-deep font-semibold underline underline-offset-4";

/** The statement Vee supplied with the accessibility toolbar (21.12.2026). */
export default function AccessibilityContentEn() {
  const c = LEGAL_ENTITY.accessibilityCoordinator;
  return (
    <>
      <P>
        {c.nameEn} is responsible for setting up and operating the website:
        https://www.dentalcomparing.com. We attach great importance to providing equal service to
        all citizens and to improving the service given to people with disabilities. We invest
        considerable resources in making our website and digital assets accessible, so that the
        company&rsquo;s services are more available to people with disabilities.
      </P>
      <P>
        In Israel, about 20 percent of the population are people with disabilities who need digital
        accessibility in order to consume information and general services. Making the website of{" "}
        {c.nameEn} accessible is intended to make it more available, friendly and comfortable to use
        for people with special needs arising, among other things, from various motor disabilities,
        cognitive impairments, short-sightedness, blindness or colour blindness, hearing
        impairments, and for senior citizens.
      </P>
      <P>
        This website was made accessible by the website accessibility company &ldquo;Vee Website
        Accessibility&rdquo;.
      </P>
      <Section heading="Accessibility level of the website - AA">
        <P>
          Vee adapted the accessibility of the website to the common browsers and to use on mobile
          phones as far as possible, and used the screen readers JAWS and NVDA in its tests.
        </P>
        <P>
          It adheres to the requirements of the Equal Rights for Persons with Disabilities
          Regulations (Israeli Standard 5568), 5773-2013, at level AA, and also implements the
          recommendations of the WCAG 2.2 document by the W3C.
        </P>
        <P>
          The website was made accessible in accordance with the Government ICT Authority guidelines
          for making web browser applications accessible.
        </P>
      </Section>
      <Section heading="How do I switch to accessible mode?">
        <P>
          An accessibility icon is placed on the website (usually at the side of the page). Clicking
          the icon opens the accessibility menu. After choosing the suitable function in the menu,
          wait for the page to load and for the display to change as needed.
        </P>
        <P>
          To cancel an action, click the function in the menu a second time. The accessibility
          settings can be reset at any time.
        </P>
        <P>
          The software works in the popular browsers: Chrome, Firefox, Safari and Opera, subject to
          the manufacturers&rsquo; terms. Browsing in accessible mode is recommended in Chrome.
        </P>
        <P>
          The website provides a semantic structure for assistive technologies and supports the
          customary pattern of keyboard operation with the arrow keys, Enter, and Esc to leave menus
          and windows.
        </P>
        <P>
          For the best browsing experience with screen reader software, we recommend using the
          latest version of NVDA.
        </P>
      </Section>
      <Section heading="Fixes and adjustments made on the website:">
        <List
          items={[
            "Screen reader adaptation - the website is adapted to assistive technologies such as NVDA and JAWS.",
            "The means of navigation on the website are simple and clear.",
            "The content of the website is written in a clear, orderly and hierarchical way.",
            "The website is adapted to viewing in modern browsers.",
            "The website display is adapted to a variety of screens and resolutions.",
            "All pages of the website have a fixed structure (H1/H2/H3 and so on).",
            "All images on the website have an alternative text description (alt).",
          ]}
        />
      </Section>
      <Section heading="Functions of the accessibility software:">
        <List
          items={[
            "Screen reader adaptation - the website is adapted to assistive technologies such as NVDA and JAWS.",
            "Stop flashing - stops moving elements and blocks animations.",
            "Skip to content - skips the main menu directly to the content.",
            "Keyboard navigation adaptation.",
            "Increase / decrease text size.",
            "Spacing between letters / words / lines.",
            "Contrast and colour - high, inverted, black and white.",
            "Readable font.",
            "Highlight links.",
            "Reading guide.",
            "Change of mouse cursor icon.",
            "Image descriptions.",
          ]}
        />
      </Section>
      <Section heading="Exclusions">
        <P>
          It is important to note that despite our efforts to make all pages and elements of the
          website accessible, parts or features may be found that were not made properly accessible
          or have not yet been made accessible.
        </P>
        <P>
          We work to improve the accessibility of our website all the time, as part of our
          commitment to enable the whole population to use it, including people with disabilities.
        </P>
      </Section>
      <Section heading="Contact us about accessibility">
        <P>
          If you encountered an accessibility problem on the website, we will be glad to receive
          comments and requests through our accessibility coordinator:
        </P>
        <P>
          So that we can handle the problem in the best way, we strongly recommend including details
          that are as complete as possible:
        </P>
        <List
          items={[
            "A description of the problem.",
            "The action you tried to perform.",
            "A link to the page you were browsing.",
            "The browser type and version.",
            "The operating system.",
            "The type of assistive technology (if you used one).",
          ]}
        />
        <P>
          We will do our best to make the website accessible in the best possible way and to answer
          enquiries as professionally and quickly as possible.
        </P>
        <P>Accessibility coordinator:</P>
        <List
          items={[
            c.nameEn,
            <a key="phone" className={link} href={`tel:${c.phone}`} dir="ltr">
              {c.phone}
            </a>,
            <a key="email" className={link} href={`mailto:${c.email}`} dir="ltr">
              {c.email}
            </a>,
          ]}
        />
        <P>Accessibility statement last updated: {LEGAL_ENTITY.accessibilityStatementUpdated}</P>
      </Section>
    </>
  );
}
