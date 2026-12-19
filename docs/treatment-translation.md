# Treatment-plan translation

The patient's treatment plan (PDF or image, in any language) is translated into
the language of a clinic **when that clinic presses "Translate the plan"**. The
clinic sees a structured table on its request page, with the original file one
click away. Nothing is translated at delivery or by opening the page, so a clinic
that does not press costs nothing, and a clinic that can read the plan as it is
need not press at all.

## Flow

1. A clinic opens the request page. The page reads
   `GET /api/clinics/requests/{requestDentistId}/translation`, which **never
   starts anything**. It answers with the state (`NONE` when nothing has been
   asked for), whether pressing would start a translation (`canStart`), why it
   would not (`blocked`) and how many the clinic has left (`remaining`). With no
   translation the clinic sees the original file at once, a button and the count.
2. The clinic presses it: `POST` on the same route runs
   `requestTranslationForClinic`. It checks the gates below, then
   `startTranslation` reads the file, hashes it (SHA-256) and creates one
   `TreatmentTranslation` row for the clinic's `Dentist.locale`, charged to the
   clinic (`startedByDentistId`). The row exists before the route answers, so the
   page shows progress straight away. The model call itself runs after the
   response (`after()`). A second clinic in the same language finds the finished
   row and reuses it: its press costs nothing and uses none of its allowance.
3. `processTranslationJob` works through one row:
   - Checks the monthly limit (see below).
   - Claims it atomically (`updateMany` from `PENDING` to `PROCESSING`).
   - Checks that the file hash still matches and that a PDF has at most 10 pages.
   - Calls the extractor.
   - Validates the output: Zod, tooth-number checks and review flags.
   - Stores the result encrypted and sets the status to `COMPLETED` or
     `NEEDS_REVIEW`.
4. On failure the row returns to `PENDING`, with backoff of 2, 4, 8 and 16
   minutes. It becomes `FAILED` on a permanent error or after 5 attempts.
   Failures are recorded as fixed error codes only.
5. Looking also carries on a job that was pressed for and is due or stuck, since
   the clinic already asked. A failed translation can be tried again by pressing
   again, except when the failure is permanent (a file over 10 pages, an
   unreadable PDF, a refusal, a replaced or missing file): then there is no button,
   because pressing cannot help. Pressing is rate limited to 10 an hour per clinic.
6. A daily cron, `/api/cron/retry-translations` (08:30 UTC), is the safety net.
   It only retries jobs that already exist; it never starts a translation
   nobody asked for. It is daily because the Hobby plan allows no more often.
   On Pro, change it to `*/15 * * * *`.

States: `PENDING → PROCESSING → COMPLETED | NEEDS_REVIEW | FAILED`. `NONE` is
what the API returns when no row exists yet. When translation is not available at
all (no API key) the page shows only the original file, with no card.

## Each clinic's monthly allowance

A clinic may start **10 translations per calendar month** (UTC):
`TRANSLATION_CLINIC_MONTHLY_LIMIT` (`0` turns it off for every clinic).

- It counts translations the clinic *was given* (`completedAt`), plus one being
  made right now. A call that failed does not use it up, so a fault on our side
  never costs a clinic its allowance. Failed calls still count towards the overall
  monthly cap below, which is what bounds a loop of failures.
- A translation is charged to the clinic whose press made it. Another clinic in
  the same language reads the same result for free, and a press on a translation
  that already exists or is being made is never refused for lack of allowance.
- A retry after a failure is charged to the clinic that presses.
- Over the allowance, the card says so and shows the original; there is no button.
- The page shows how many are left ("translations left this month: N").
- This is a first number, not a measured one: not every plan needs translating.

## Monthly limit

Spend is capped by a number of model calls per calendar month (UTC), set with
`TRANSLATION_MONTHLY_LIMIT` (default **100**, about 13 USD at the estimated
0.13 USD per translation; `0` turns translation off).

- The check runs before a job is claimed. Over the limit, a waiting job becomes
  `FAILED` with `errorCode = monthly_limit_reached`, uses no attempt and makes
  no model call. A job already running is allowed to finish.
- The clinic sees "automatic translation is paused" and the original file, and
  no button while the cap holds.
- It logs `translation.monthly_limit_reached` at `error` level once per
  stopped job, so it reaches Sentry.
- It does not resume by itself: once there is room (a new month, or a raised
  limit) the clinic can press again. A stopped job is never started by looking.
- Usage is the sum of `attempts` of jobs created this month. Attempts are
  counted when a job is claimed, so a run that fails before reaching the model
  also counts. Jobs running at the same moment can overshoot the limit by a few
  calls. A retried job that began last month is counted in its own month.
- It limits calls, not money: a long document costs more than a short one.
  The Anthropic console's monthly spend limit is the hard stop; set both.

## Files

| Path | What |
|---|---|
| `src/lib/treatment-translation/schema.ts` | Zod schemas: `ModelOutput` is what the model returns, `TranslatedPlan` is what we store. Also holds `SCHEMA_VERSION`. |
| `src/lib/treatment-translation/validate.ts` | Pure validation and review flags (`low_confidence` < 0.7, `illegible`, `invalid_tooth_number`, `unknown_numbering`, `ambiguous`). |
| `src/lib/treatment-translation/tooth-numbering.ts` | FDI, Universal and Palmer range checks, including lists and ranges. |
| `src/lib/treatment-translation/prompt.ts` | One English system prompt with the target language as a parameter. Byte-stable, so it caches. |
| `src/lib/treatment-translation/json-schema.ts` | Zod schema converted to a JSON schema that structured outputs accept. |
| `src/lib/treatment-translation/pdf.ts` | Page count with `pdf-lib`; `MAX_PDF_PAGES = 10`. |
| `src/server/llm/*` | The `DocumentExtractor` adapter: `AnthropicExtractor`, `FallbackExtractor` and `getExtractor()`. |
| `src/server/treatment-translation.ts` | Jobs, retries, storage and reading for clinics. |
| `src/components/clinics/translated-plan.tsx` | The clinic UI. |

## Environment variables

| Variable | Required | Default | Notes |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | for the feature | none | Without it, nothing is scheduled and the retry route answers 503. |
| `TRANSLATION_MONTHLY_LIMIT` | no | `100` | Model calls per calendar month (UTC), for everyone. `0` = off. Invalid values fall back to 100. |
| `TRANSLATION_CLINIC_MONTHLY_LIMIT` | no | `10` | Translations one clinic may start per calendar month (UTC). `0` = off. Invalid values fall back to 10. |
| `TRANSLATION_MODEL` | no | `claude-opus-5-5` | The primary model. |
| `TRANSLATION_FALLBACK_MODEL` | no | none | A model to try only when the primary refuses. |
| `TRANSLATION_PROVIDER` | no | `anthropic` | The only provider today; it is the seam for adding others. |
| `FILE_ENCRYPTION_KEY` | yes in production | none | The existing key. Results are encrypted with it. |
| `CRON_SECRET` | yes | none | The existing secret, used by the cron. |

## Storage and database

- Migration `20261219120000_treatment_translations` adds the `TranslationStatus`
  enum and the `TreatmentTranslation` table. The table is unique on
  `(requestId, fileSha256, targetLanguage, schemaVersion)`, which is the cache
  key, and cascades on request delete. It is applied by `migrate-on-build`
  during the production build.
- Results are stored in the **private** blob store at
  `requests/{requestId}/translations/{sha16}-{locale}-v{schema}.json` (plus a
  random suffix), AES-GCM encrypted (`DCE1`).
  - They sit inside the request folder, so retention purge and request or
    account deletion sweep them automatically.
  - `purgeRequestFiles` also deletes the rows.
- The database holds no medical content: only status, codes, model name and
  source language.

## Privacy

- Logs carry ids, codes, counts, token usage and timings only.
- Logs never carry document text, base64, file names or provider error messages.
- The API route and the reader apply the same access rule as `/api/files`:
  the request must have been delivered to this clinic, and otherwise the answer
  is 404 with `Cache-Control: private, no-store`.

## Decisions and trade-offs

- **No PDF-to-image rendering.** Claude reads PDFs natively, both the text
  layer and an image of every page, so scanned PDFs work without `pdfjs` or
  `canvas`, which are heavy on Vercel. If a class of PDFs fails, add rendering
  behind the adapter.
- **One pass, then verification in code.** The model extracts and translates
  in one call with structured outputs. Our code, not the model, decides what
  needs review. A second cross-check pass is a follow-up.
- **Prices are never converted.** `originalAmounts` holds what is printed, as
  `rawText` plus an optional number and ISO currency.
- **The cache is scoped to the request**, not shared across requests with the
  same file, so purge and ownership stay simple.
- **Structured outputs instead of a forced tool call.** Current models reject a
  forced `tool_choice`.
- **Client-side fallback on refusal.** The installed SDK (0.113) predates the
  documented server-side `fallbacks` beta, so `FallbackExtractor` handles
  refusals instead. Rate limits and outages are not routed to the fallback;
  the job retries them later.

## Edge cases

| Case | Outcome |
|---|---|
| The patient replaces the file | `file_replaced`. The next run creates a new row for the new hash. |
| The file was purged | `file_missing` (FAILED). The clinic page shows the existing "files deleted" notice. |
| A PDF longer than 10 pages, or one that cannot be parsed | `too_many_pages` / `invalid_pdf`, permanent, and the model is not called. |
| The document is not a treatment plan, or is unreadable | Stored as `NEEDS_REVIEW` with the plan-level reason. |
| `after()` is cut off by the function timeout | The row stays `PROCESSING` and is reclaimed after 15 minutes, by the next look at the page or by the cron. |
| A clinic changes its locale later | Pressing creates the job for the new language, charged to the clinic. |
| Two clinics in the same language | The first press makes it and pays; the second reads it for free. |
| The overall monthly limit is reached | `monthly_limit_reached`; the clinic can press again once there is room. |
| The clinic's own allowance is used | No button; the original is shown. |

## Follow-ups

- Accept WEBP at patient upload. The pipeline already supports it; the upload
  gate (`storage.ts`, magic bytes, copy in 7 languages) does not yet.
- A second verification pass, or a cross-model check, on `NEEDS_REVIEW` plans.
- A downloadable PDF of the translated plan for the clinic.
- A clinic setting to change `Dentist.locale`.
- Translating the X-ray report.
- Upgrade `@anthropic-ai/sdk` and switch to server-side `fallbacks`.
- On the Pro plan, run the cron every 15 minutes.
