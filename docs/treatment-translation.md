# Treatment-plan translation

The patient's treatment plan (PDF or image, in any language) is read and
translated into the language of each clinic it was delivered to. The clinic sees
a structured table on its request page, with the original file one click away.

## Flow

1. `fulfillRequest` delivers the request to clinics. If anything was sent, it
   calls `scheduleTranslations(requestId)`, which runs after the response
   (`after()`).
2. `runTranslationsForRequest` reads the treatment file once and hashes it
   (SHA-256). It then upserts one `TreatmentTranslation` row per distinct
   `Dentist.locale` among the delivered clinics, and runs every row still
   `PENDING`.
3. `processTranslationJob` works through one row:
   - Claims it atomically (`updateMany` from `PENDING` to `PROCESSING`).
   - Checks that the file hash still matches and that a PDF has at most 10 pages.
   - Calls the extractor.
   - Validates the output: Zod, tooth-number checks and review flags.
   - Stores the result encrypted and sets the status to `COMPLETED` or
     `NEEDS_REVIEW`.
4. On failure the row returns to `PENDING`, with backoff of 2, 4, 8 and 16
   minutes. It becomes `FAILED` on a permanent error or after 5 attempts.
   Failures are recorded as fixed error codes only.
5. A clinic opening the request polls
   `GET /api/clinics/requests/{requestDentistId}/translation`. That call also
   restarts any job that is due or stuck. `POST` on the same route is the
   clinic's "try again" (3 per hour).
6. A daily cron, `/api/cron/retry-translations` (08:30 UTC), is the safety net.
   It is daily because the Hobby plan allows no more often. On Pro, change it
   to `*/15 * * * *`.

States: `PENDING → PROCESSING → COMPLETED | NEEDS_REVIEW | FAILED`. `NONE` is
what the API returns when no row exists yet.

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
| `after()` is cut off by the function timeout | The row stays `PROCESSING` and is reclaimed after 15 minutes, by the next page view or by the cron. |
| A clinic changes its locale later | Opening the request creates the job for the new language. |

## Follow-ups

- Accept WEBP at patient upload. The pipeline already supports it; the upload
  gate (`storage.ts`, magic bytes, copy in 7 languages) does not yet.
- A second verification pass, or a cross-model check, on `NEEDS_REVIEW` plans.
- A downloadable PDF of the translated plan for the clinic.
- A clinic setting to change `Dentist.locale`.
- Translating the X-ray report.
- Upgrade `@anthropic-ai/sdk` and switch to server-side `fallbacks`.
- On the Pro plan, run the cron every 15 minutes.
