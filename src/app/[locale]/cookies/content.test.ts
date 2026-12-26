import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALE_COOKIE } from "@/i18n/config";
import { START_PREFERENCES_COOKIE } from "@/lib/start-preferences";
import CookiesContentEn from "./content.en";
import CookiesContentHe from "./content.he";

const en = renderToStaticMarkup(createElement(CookiesContentEn));
const he = renderToStaticMarkup(createElement(CookiesContentHe));

describe("cookie policy", () => {
  it("has the same sections and lists in Hebrew and English", () => {
    for (const tag of [/<h2/g, /<li/g]) {
      expect(he.match(tag)!.length).toBe(en.match(tag)!.length);
    }
  });

  it("names the cookies we set ourselves and those the scan misses", () => {
    const names = [LOCALE_COOKIE, START_PREFERENCES_COOKIE, "ccbv_consent", "_vp_sessionjs_cookie"];
    for (const html of [en, he]) for (const name of names) expect(html).toContain(name);
  });

  it("holds one Data Lock list, in the language of the text around it", () => {
    expect(en.match(/data-dl-policy="cookies"/g)).toHaveLength(1);
    expect(en).toContain('data-dl-locale="en"');
    expect(he.match(/data-dl-policy="cookies"/g)).toHaveLength(1);
    expect(he).toContain('data-dl-locale="he"');
  });
});
