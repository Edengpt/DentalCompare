import { describe, expect, it } from "vitest";
import { locales } from "@/i18n/config";
import { accessibilityWidgetSettings } from "./accessibility-widget";

function argsFor(locale: (typeof locales)[number]) {
  const window: { args?: Record<string, unknown> } = {};
  new Function("window", accessibilityWidgetSettings(locale))(window);
  return window.args!;
}

describe("accessibility widget", () => {
  it("links to the statement in the page's own language", () => {
    for (const locale of locales) {
      expect(argsFor(locale).accessibility_policy).toMatch(
        new RegExp(`^https://[^/]+/${locale}/accessibility$`),
      );
    }
  });

  it("falls back to English, not Hebrew, where Vee lacks the language", () => {
    expect(argsFor("he").language).toBe("HE");
    expect(argsFor("zh").language).toBe("EN");
    expect(argsFor("tr").language).toBe("EN");
  });
});
