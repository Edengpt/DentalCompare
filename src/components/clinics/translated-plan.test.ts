import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import he from "@/i18n/dictionaries/he";
import { I18nProvider } from "@/i18n/provider";
import multipage from "@/lib/treatment-translation/__fixtures__/multipage-pdf.json";
import { validateModelOutput } from "@/lib/treatment-translation/validate";
import type { ClinicTranslationView } from "@/server/treatment-translation";
import { PlanCard } from "./translated-plan";

const t = he.treatmentTranslation;
const ORIGINAL = "ORIGINAL-FILE-VIEWER";

const none: ClinicTranslationView = {
  status: "NONE",
  errorCode: null,
  plan: null,
  canStart: true,
  blocked: null,
  remaining: 10,
};

function render(
  view: ClinicTranslationView,
  extra: { starting?: boolean; startError?: string | null } = {},
) {
  const card = createElement(PlanCard, {
    view,
    original: createElement("div", null, ORIGINAL),
    starting: extra.starting ?? false,
    startError: extra.startError ?? null,
    onStart: () => undefined,
  });
  return renderToStaticMarkup(
    // The provider's props type makes `children` required, which createElement
    // only accepts as a prop; the lint rule against that is for JSX.
    // eslint-disable-next-line react/no-children-prop
    createElement(I18nProvider, { locale: "he", dictionary: he, children: card }),
  );
}

describe("PlanCard before a clinic has asked", () => {
  it("shows the original file at once, with a button and how many translations are left", () => {
    const html = render(none);
    expect(html).toContain(ORIGINAL);
    expect(html).toContain(t.translateCta);
    expect(html).toContain(t.translatePrompt);
    expect(html).toContain("10");
    expect(html).toContain(t.remaining.replace("{count}", "10"));
    // Nothing has been translated, so there is nothing to toggle to.
    expect(html).not.toContain(t.tabOriginal);
    expect(html).not.toContain(t.tabTranslated);
  });

  it("shows a pressed button as working, not as a new offer", () => {
    const html = render(none, { starting: true });
    expect(html).toContain("disabled");
    expect(html).not.toContain(t.translateCta);
  });

  it("offers no button once the clinic's allowance is used, and says so", () => {
    const html = render({ ...none, canStart: false, blocked: "clinic_limit", remaining: null });
    expect(html).toContain(ORIGINAL);
    expect(html).not.toContain(t.translateCta);
    expect(html).toContain(t.clinicLimit);
  });

  it("offers no button while the overall cap holds", () => {
    const html = render({ ...none, canStart: false, blocked: "monthly_limit", remaining: null });
    expect(html).not.toContain(t.translateCta);
    expect(html).toContain(t.unavailable);
    expect(html).toContain(ORIGINAL);
  });

  it("is just the original file, with no card, when translation is not available at all", () => {
    const html = render({ ...none, canStart: false, blocked: "unavailable", remaining: null });
    expect(html).toContain(ORIGINAL);
    expect(html).not.toContain(t.title);
    expect(html).not.toContain(t.translatePrompt);
  });

  it("puts a refused press into words", () => {
    expect(render(none, { startError: "clinic_limit" })).toContain(t.clinicLimit);
    expect(render(none, { startError: "failed" })).toContain(t.retryFailed);
  });
});

describe("PlanCard while a pressed translation runs", () => {
  it.each([
    ["PENDING", t.statusPending],
    ["PROCESSING", t.statusProcessing],
  ] as const)("shows %s as progress, with the original and no button", (status, text) => {
    const html = render({ ...none, status, canStart: false, remaining: null });
    expect(html).toContain(text);
    expect(html).toContain(ORIGINAL);
    expect(html).not.toContain(t.translateCta);
  });
});

describe("PlanCard after a failure", () => {
  it("offers a try again when one could help", () => {
    const html = render({
      ...none,
      status: "FAILED",
      errorCode: "retries_exhausted",
      canStart: true,
      remaining: 7,
    });
    expect(html).toContain(t.statusFailed);
    expect(html).toContain(t.retry);
    expect(html).toContain(t.remaining.replace("{count}", "7"));
    expect(html).toContain(ORIGINAL);
  });

  it("says why, and offers nothing, when pressing again cannot help", () => {
    const html = render({
      ...none,
      status: "FAILED",
      errorCode: "too_many_pages",
      canStart: false,
      remaining: null,
    });
    expect(html).toContain(t.errors.too_many_pages);
    expect(html).not.toContain(t.retry);
    expect(html).toContain(ORIGINAL);
  });

  it("explains a stop by a limit, without a button", () => {
    const html = render({
      ...none,
      status: "FAILED",
      errorCode: "monthly_limit_reached",
      canStart: false,
      blocked: "monthly_limit",
      remaining: null,
    });
    expect(html).toContain(t.errors.monthly_limit_reached);
    expect(html).not.toContain(t.retry);
  });
});

describe("PlanCard once translated", () => {
  const plan = validateModelOutput(multipage, "he");
  const done: ClinicTranslationView = {
    status: "COMPLETED",
    errorCode: null,
    plan,
    canStart: false,
    blocked: null,
    remaining: null,
  };

  it("shows the translated table first, and the original one click away", () => {
    const html = render(done);
    expect(html).toContain("Implant incl. abutment");
    expect(html).toContain(t.tabOriginal);
    expect(html).not.toContain(ORIGINAL);
    expect(html).not.toContain(t.translateCta);
  });

  it("keeps prices as the document printed them", () => {
    expect(render(done)).toContain("1.450,00 €");
  });
});
