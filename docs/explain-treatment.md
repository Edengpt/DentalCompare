# "Explain my treatment plan" button

The patient presses a button and gets a plain-language explanation of each item
in their treatment plan, plus questions worth asking the clinics. Each fresh
explanation is one paid call to Claude, so the button is fenced in.

## The gates

A click passes through these in order. The first that stops it decides the
answer (`explainForPatient` in `src/server/treatment-explanation.ts`):

| # | Gate | Stops with | Costs the patient's allowance? |
|---|---|---|---|
| 1 | Only for a request the patient has sent (any status except `DRAFT`). Checked on the server as well as in the page. | `not_sent` | no |
| 2 | Already explained (same request, file and language)? The saved answer is returned. | none, it succeeds | **no, and no model call** |
| 3 | `ANTHROPIC_API_KEY` must be set. | `unavailable` | no |
| 4 | A PDF may have at most **3 pages** (`EXPLAIN_MAX_PDF_PAGES`). Images are not counted. | `too_long` | no |
| 5 | Monthly cap on model calls, `EXPLAIN_MONTHLY_LIMIT`, default **100**. | `monthly_limit` | no |
| 6 | Daily allowance per patient: **3 per 24 hours** (`RATE_LIMITS.explainTreatment`). | `rate_limited` | this is the allowance |
| 7 | One call per file at a time. | `busy` | yes |

The checks that cost nothing run first, so a refused click never uses up the
allowance.

## The page

`request/[id]/page.tsx` shows the card only for a request that is not a draft
and has a treatment file. The card:
- shows a saved explanation straight away, with no button;
- shows the button only when a click could work (`explainAvailable()`: a key is
  set and the month has room);
- shows nothing when there is no saved explanation and no way to make one.

## Saved explanations

- Table `TreatmentExplanation` (migration `20261219140000_treatment_explanations`),
  unique on `(requestId, fileUrl, language)`. The file is identified by its
  blob URL, which changes when the patient replaces it, so a new file gets a new
  explanation without reading the old one to find out.
- The explanation itself is stored AES-GCM encrypted, in the private blob store at
  `requests/{id}/explanations/…`, so retention purge and deletion sweep it.
  `purgeRequestFiles` also deletes the rows. The row holds only bookkeeping.
- The language is the patient's page language. The same file read in another
  language is explained again, and paid for again.

## Monthly cap

- `EXPLAIN_MONTHLY_LIMIT` is the number of model calls per calendar month (UTC).
  Invalid values fall back to 100, and `0` turns the button off.
- Usage is the sum of `attempts` over rows created this month. Failed calls
  count, because a failed call can still be billed. Calls running at the same
  moment can overshoot the cap by a few. A call made this month for a row created
  last month is counted in the month the row was created.
- The cap counts calls, not money: a 3-page file costs more than a 1-page file.
  It is separate from the translation cap (`TRANSLATION_MONTHLY_LIMIT`); the two
  share one API key and one Anthropic budget. Set a monthly spend limit in the
  Anthropic console as well.
- Reaching the cap logs `explain.monthly_limit_reached` at `error` level, so it
  reaches Sentry.

## Logs

`explain.completed` records the request id, language, model, input and output
tokens and the time. `explain.failed` records a code such as `http_529`.
Neither ever contains the file, the explanation or a provider message. Real cost
per click can be worked out from the token counts.

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Without it the button is hidden (unless an explanation is already saved). |
| `EXPLAIN_MONTHLY_LIMIT` | `100` | Model calls per calendar month (UTC). `0` = off. |

## Model

`claude-sonnet-5` (in `explain-treatment.ts`), 4,000 output tokens at most. The
request forces a tool call and leaves thinking at the model's default. That
combination has not been run against the live API in this change; check one
real call when a key exists. Switching to a newer model may need changes, because
some newer models reject a forced tool call.

## Follow-ups

- Measure a real call, then decide whether lower effort or a cheaper model is
  accurate enough for patient-facing text.
- The privacy policy says Anthropic processes the plan "only when you press the
  button". The clinic-side translation (PR #59) also sends the plan to Anthropic,
  without a button press. The policy and consent text need to cover that before
  the key is set in production.
