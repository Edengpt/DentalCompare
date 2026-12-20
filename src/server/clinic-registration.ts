"use server";

import { getDictionary } from "@/i18n/get-dictionary";
import { getRequestLocale } from "@/i18n/request-locale";
import { format } from "@/i18n/format";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import {
  SPECIALTIES,
  TREATMENTS,
  SUBSCRIPTION_CONTRACT_VERSION,
  RATE_LIMITS,
  SPOKEN_LANGUAGES,
} from "@/lib/constants";
import { rateLimit } from "@/lib/rate-limit";
import { createPendingSubscription } from "@/server/subscriptions";
import { getSubscriptionPricing } from "@/lib/subscription-pricing";
import type { SubscriptionProvider, SubscriptionTier } from "@/generated/prisma/enums";
import { foundingPriceMinor } from "@/lib/founding";
import { providerForCountry } from "@/lib/subscription";
import { foundingSlotsLeft } from "@/server/founding";
import { requiredDocKinds, missingDocKinds, isClinicDocumentBlobUrl } from "@/lib/clinic-documents";
import { isOwnBlobUrl } from "@/lib/blob-store";
import { sendNewClinicAdminEmail } from "@/server/subscription-notifications";
import {
  clinicRegistrationSchema,
  readRegistrationFields,
  type RegistrationErrorKey,
} from "@/lib/clinic-registration-schema";

async function clientIp(): Promise<string> {
  const fwd = (await headers()).get("x-forwarded-for");
  return fwd?.split(",")[0]?.trim() || "unknown";
}

export type RegisterClinicResult = { ok: true } | { ok: false; error: string };

/**
 * Reads a multi-select field (checkboxes that share a name) and keeps only the
 * values that belong to the allowed canonical set — so the form can never store
 * a free-typed value the rest of the app can't translate or filter on.
 */
function pickAllowed(formData: FormData, field: string, allowed: readonly string[]): string[] {
  const set = new Set(allowed);
  const chosen = formData.getAll(field).filter((v): v is string => typeof v === "string");
  return [...new Set(chosen)].filter((v) => set.has(v));
}

/**
 * Public, unauthenticated clinic self-registration. Creates a Dentist row that
 * is INACTIVE and flagged `submittedBySelf` — it stays out of the patient-facing
 * directory until an admin approves it (toggles it active). Records acceptance
 * of the subscription contract (timestamp + version) for audit.
 */
export async function registerClinic(formData: FormData): Promise<RegisterClinicResult> {
  const e = (await getDictionary(await getRequestLocale())).errors;
  const ip = await clientIp();
  const rl = await rateLimit(
    `clinic-join:${ip}`,
    RATE_LIMITS.clinicRegister.limit,
    RATE_LIMITS.clinicRegister.windowMs,
  );
  if (!rl.allowed) {
    return { ok: false, error: e.tooManyRegistrations };
  }

  // The same rules the wizard enforced step by step. The browser's verdict is
  // not trusted — it is re-reached here from the raw form.
  const parsed = clinicRegistrationSchema.safeParse(readRegistrationFields(formData));
  if (!parsed.success) {
    const key = parsed.error.issues[0]?.message as RegistrationErrorKey;
    // "This field is required" is how the wizard phrases it beside a field; a
    // form-level refusal names the form instead.
    return { ok: false, error: key === "fieldRequired" ? e.requiredFields : e[key] };
  }
  const {
    contactName,
    dentistName,
    clinicName,
    email,
    phone: phoneRaw,
    city,
    address,
    experienceYears,
    plan,
    tier: chosenTier,
  } = parsed.data;

  // Optional logo: only accept a URL produced by our own blob upload endpoint.
  const logoRaw = String(formData.get("profileImageUrl") ?? "").trim();
  const profileImageUrl = logoRaw && isOwnBlobUrl(logoRaw, "public") ? logoRaw : null;

  // The country has to be one we actually operate in. Trusting the submitted
  // value would let a clinic attach itself to a draft country that has no
  // currency and no licence requirements configured.
  const country = await db.country.findFirst({
    where: { code: parsed.data.countryCode, isActive: true },
    select: { code: true, insurers: true, defaultLocale: true, requiredDocs: true },
  });
  if (!country) {
    return { ok: false, error: e.mustPickCountry };
  }

  // Documents are read against THIS country's list, exactly like the payer list
  // below: what a clinic must show is a property of where it operates.
  const requiredKinds = requiredDocKinds(country.requiredDocs);
  const docKinds = formData
    .getAll("documentKind")
    .filter((v): v is string => typeof v === "string");
  const docUrls = formData.getAll("documentUrl").filter((v): v is string => typeof v === "string");
  const docTypes = formData
    .getAll("documentType")
    .filter((v): v is string => typeof v === "string");

  const documents = docKinds
    .map((kind, i) => ({ kind, url: docUrls[i] ?? "", contentType: docTypes[i] ?? "" }))
    .filter((d) => d.url !== "" && requiredKinds.includes(d.kind));

  const missing = missingDocKinds(
    requiredKinds,
    documents.map((d) => d.kind),
  );
  if (missing.length > 0) {
    return { ok: false, error: format(e.missingDocuments, { kinds: missing.join(", ") }) };
  }

  // A URL arrives here as a plain string the browser sent. Accepting one we did
  // not produce would let a clinic name any file on the internet as its licence
  // — including another clinic's private medical file, which an admin would
  // then open.
  if (documents.some((d) => !isClinicDocumentBlobUrl(d.url))) {
    return { ok: false, error: e.invalidDocument };
  }

  // Read the number against the clinic's own country, so a Hungarian clinic can
  // type its local format and still be stored as canonical E.164. Clinic phones
  // are a contact detail rather than an SMS gate, so an unparseable one is kept
  // as typed rather than blocking the registration.
  const phone = normalizePhone(phoneRaw, country.code) ?? phoneRaw;

  const existing = await db.dentist.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    return { ok: false, error: e.clinicEmailTaken };
  }

  const setupToken = randomUUID();
  const provider: SubscriptionProvider = providerForCountry(country.code);
  // Pro is sold on volume alone: more requests a month, never a better place
  // in results. Featured (paid exposure) is not offered here.
  const tier: SubscriptionTier = plan === "FREE" || chosenTier === "FREE" ? "FREE" : chosenTier;
  const billingPlan = plan === "YEARLY" ? "YEARLY" : "MONTHLY";
  const pricing = await getSubscriptionPricing(provider, tier);

  // Both writes must succeed or fail together: an orphaned Dentist with no
  // subscription would prevent the clinic from ever re-registering.
  const dentistId = await db.$transaction(async (tx) => {
    const dentist = await tx.dentist.create({
      data: {
        clinicName,
        dentistName,
        contactName,
        email,
        phone,
        city,
        address,
        experienceYears: Math.floor(experienceYears),
        specialties: pickAllowed(formData, "specialties", SPECIALTIES),
        treatments: pickAllowed(formData, "treatments", TREATMENTS),
        spokenLanguages: pickAllowed(formData, "spokenLanguages", SPOKEN_LANGUAGES),
        countryCode: country.code,
        locale: country.defaultLocale,
        // Validated against THIS country's payer list, not a global constant —
        // otherwise a clinic could claim an affiliation that doesn't exist where
        // it operates.
        insurerAffiliations: pickAllowed(formData, "insurerAffiliations", country.insurers),
        profileImageUrl,
        isActive: false,
        submittedBySelf: true,
        agreedToTermsAt: new Date(),
        termsVersion: SUBSCRIPTION_CONTRACT_VERSION,
      },
      select: { id: true },
    });

    const regularMinor =
      billingPlan === "MONTHLY" ? pricing.monthlyPriceMinor : pricing.yearlyPriceMinor;
    // A founding place goes to paid registrations only: the free tier costs
    // nothing to discount. Counted inside the transaction, see founding.ts.
    const isFounding = tier !== "FREE" && (await foundingSlotsLeft(tx, country.code)) > 0;
    await createPendingSubscription(
      {
        dentistId: dentist.id,
        plan: billingPlan,
        setupToken,
        priceMinor: isFounding ? foundingPriceMinor(regularMinor, pricing.currency) : regularMinor,
        regularPriceMinor: isFounding ? regularMinor : null,
        isFounding,
        currency: pricing.currency,
        trialDays: pricing.trialDays,
        trialRequestCap: pricing.trialRequestCap,
        monthlyRequestCap: pricing.monthlyRequestCap,
        provider,
        tier,
      },
      tx,
    );

    // In the same transaction as the clinic itself: a clinic row with no
    // documents can never be approved and can never re-register, because its
    // email is already taken.
    await tx.clinicDocument.createMany({
      data: documents.map((d) => ({
        dentistId: dentist.id,
        kind: d.kind,
        blobUrl: d.url,
        contentType: d.contentType,
      })),
    });
    return dentist.id;
  });

  // Tell the operator, so a clinic is not left waiting for someone to look. It
  // cannot fail the registration: the clinic is already saved.
  await sendNewClinicAdminEmail({
    dentistId,
    clinicName,
    clinicEmail: email,
    city,
    countryCode: country.code,
    planLabel: tier === "FREE" ? "Free" : `${tier} (${billingPlan})`,
    documentCount: documents.length,
  });

  return { ok: true };
}
