import { describe, expect, it } from "vitest";
import { checkEnv } from "./env";

const CORE_OK = {
  DATABASE_URL: "postgresql://u:p@host/db",
  CLERK_SECRET_KEY: "sk_live_x",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_x",
  CLERK_WEBHOOK_SIGNING_SECRET: "whsec_x",
  NEXT_PUBLIC_APP_URL: "https://dentalcomparing.com",
  BLOB_READ_WRITE_TOKEN: "t",
  LOGO_BLOB_READ_WRITE_TOKEN: "t",
  CRON_SECRET: "s",
  RESEND_API_KEY: "re_x",
  ADMIN_EMAILS: "a@b.c",
  FILE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

describe("checkEnv", () => {
  it("rejects an encryption key of the wrong length", () => {
    const env = { ...CORE_OK, FILE_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") };
    expect(checkEnv(env, true).errors).toEqual([
      "FILE_ENCRYPTION_KEY: must be 32 bytes, base64-encoded",
    ]);
  });

  it("passes a complete core config", () => {
    expect(checkEnv(CORE_OK, true).errors).toEqual([]);
  });

  it("names a missing core variable without printing values", () => {
    const { errors } = checkEnv({ ...CORE_OK, DATABASE_URL: "" }, true);
    expect(errors).toEqual(["DATABASE_URL: missing"]);
  });

  it("rejects a malformed core variable", () => {
    const { errors } = checkEnv({ ...CORE_OK, CLERK_SECRET_KEY: "pk_live_x" }, true);
    expect(errors).toEqual(["CLERK_SECRET_KEY: must start with sk_"]);
  });

  it("warns about a half-configured feature but not an error", () => {
    const r = checkEnv({ ...CORE_OK, PAYPLUS_API_KEY: "k" }, true);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toContain(
      "PayPlus payments (Israeli clinics) is half-configured: missing PAYPLUS_SECRET_KEY, PAYPLUS_PAYMENT_PAGE_UID, PAYPLUS_WEBHOOK_SECRET",
    );
  });

  it("flags sandbox/test credentials only in production", () => {
    const env = { ...CORE_OK, PAYPLUS_API_BASE: "https://restapidev.payplus.co.il/api/v1.0" };
    const msg = "PAYPLUS_API_BASE points at the PayPlus sandbox in production";
    expect(checkEnv(env, true).warnings).toContain(msg);
    expect(checkEnv(env, false).warnings).not.toContain(msg);
  });
});
