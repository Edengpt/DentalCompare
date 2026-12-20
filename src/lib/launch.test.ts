import { describe, it, expect } from "vitest";
import { patientLaunchAt, trialStartFor } from "./launch";

const approved = new Date("2026-12-25T10:00:00Z");

describe("patientLaunchAt", () => {
  it("is null when unset or malformed", () => {
    expect(patientLaunchAt({})).toBeNull();
    expect(patientLaunchAt({ PATIENT_LAUNCH_AT: "  " })).toBeNull();
    expect(patientLaunchAt({ PATIENT_LAUNCH_AT: "soon" })).toBeNull();
  });
  it("reads an ISO date", () => {
    expect(patientLaunchAt({ PATIENT_LAUNCH_AT: "2027-02-01T00:00:00Z" })?.toISOString()).toBe(
      "2027-02-01T00:00:00.000Z",
    );
  });
});

describe("trialStartFor", () => {
  it("starts at approval when no launch date is set", () => {
    expect(trialStartFor(approved, {})).toEqual(approved);
  });
  it("waits for a launch that is still ahead", () => {
    expect(trialStartFor(approved, { PATIENT_LAUNCH_AT: "2027-02-01T00:00:00Z" }).toISOString()).toBe(
      "2027-02-01T00:00:00.000Z",
    );
  });
  it("starts at approval when the launch has already happened", () => {
    expect(trialStartFor(approved, { PATIENT_LAUNCH_AT: "2026-11-01T00:00:00Z" })).toEqual(approved);
  });
});
