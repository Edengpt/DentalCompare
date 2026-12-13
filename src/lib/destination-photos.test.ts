import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { DESTINATION_PHOTOS } from "./destination-photos";

describe("DESTINATION_PHOTOS", () => {
  it("points every entry at a file that ships in public/", () => {
    const missing = Object.values(DESTINATION_PHOTOS)
      .map((p) => p.src)
      .filter((src) => !existsSync(path.join(process.cwd(), "public", src)));
    expect(missing).toEqual([]);
  });

  it("links every photo to the text of its licence", () => {
    for (const p of Object.values(DESTINATION_PHOTOS)) {
      const version = /^(CC BY(?:-SA)?) (\d\.\d)$/.exec(p.license);
      const expected = version
        ? `https://creativecommons.org/licenses/${version[1] === "CC BY" ? "by" : "by-sa"}/${version[2]}/`
        : "https://creativecommons.org/publicdomain/zero/1.0/";
      expect(p.licenseUrl).toBe(expected);
    }
  });

  it("credits every photo with an author, a licence and a source", () => {
    for (const p of Object.values(DESTINATION_PHOTOS)) {
      expect(p.author).not.toBe("");
      expect(p.license).toMatch(/^(CC0|CC BY(-SA)? \d\.\d)$/);
      expect(p.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    }
  });
});
