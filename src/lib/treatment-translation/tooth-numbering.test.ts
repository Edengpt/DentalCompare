import { describe, expect, it } from "vitest";
import { checkToothReference, toothTokens } from "./tooth-numbering";

describe("toothTokens", () => {
  it("splits lists, ranges and slashes", () => {
    expect(toothTokens("11, 12")).toEqual(["11", "12"]);
    expect(toothTokens("11-13")).toEqual(["11", "13"]);
    expect(toothTokens("14/15")).toEqual(["14", "15"]);
    expect(toothTokens("UR6")).toEqual(["UR6"]);
  });
});

describe("checkToothReference", () => {
  it.each(["11", "18", "28", "38", "48", "51", "55", "85", "24, 25", "11-13"])(
    "accepts FDI %s",
    (ref) => expect(checkToothReference(ref, "FDI")).toBe("valid"),
  );

  it.each(["19", "10", "49", "56", "9", "91", "1A", "11, 19"])("rejects FDI %s", (ref) =>
    expect(checkToothReference(ref, "FDI")).toBe("invalid"),
  );

  it("accepts Universal 1-32 and A-T", () => {
    for (const ref of ["1", "16", "32", "A", "t"]) {
      expect(checkToothReference(ref, "Universal")).toBe("valid");
    }
  });

  it("rejects Universal numbers out of range", () => {
    for (const ref of ["0", "33", "U"]) {
      expect(checkToothReference(ref, "Universal")).toBe("invalid");
    }
  });

  it("accepts Palmer quadrant notation", () => {
    expect(checkToothReference("UR6", "Palmer")).toBe("valid");
    expect(checkToothReference("ll e", "Palmer")).toBe("invalid");
    expect(checkToothReference("LLE", "Palmer")).toBe("valid");
    expect(checkToothReference("UR9", "Palmer")).toBe("invalid");
  });

  it("cannot judge an unknown system", () => {
    expect(checkToothReference("14", "unknown")).toBe("unknown_system");
  });

  it("treats an empty reference as invalid", () => {
    expect(checkToothReference(" , ", "FDI")).toBe("invalid");
  });
});
