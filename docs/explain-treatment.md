# "Explain my treatment plan"

> **Status (2026-12-19): not shown anywhere.** The button was taken out of the
> patient's request flow, to be placed on a page of its own later. What remains
> is the part that is worth keeping: the limits, the saved explanations and the
> model call. There is no route and no component, so nothing in the app can
> start a call. To bring it back, add a thin route and a card that call
> `explainForPatient`; the versions that existed are in git history (commits
> `e31a8ee` and `3378016` on `feat/explain-limits`).

What it did: the patient presses a button and gets a plain-language explanation
of each item in **their own** treatment plan (the file they uploaded), plus
questions worth asking the clinics. It never explained the clinics' quotes; those
are read by `docs/quote-translation.md`. Each fresh explanation is one paid call
to Claude, so it is fenced in.

## The gates

A click passes through these in order. The first that stops it decides the
answer (`explainForPatient` in `src/server/treatment-explanation.ts`):

| # | Gate | Stops with | Uses the patient's allowance? |
|---|---|---|---|
| 1 | Only for a request the patient has sent (any status except `DRAFT`). Checked on the server as well as in the page. | `not_sent` | no |
| 2 | Already explained (same request, file and language)? The saved answer is returned. | none, it succeeds | **no, and no model call** |
| 3 | `ANTHROPIC_API_KEY` must be set. | `unavailable` | no |
| 4 | A PDF may have at most **3 pages** (`EXPLAIN_MAX_PDF_PAGES`). Images are not counted. | `too_long` | no |
| 5 | Monthly cap on model calls, `EXPLAIN_MONTHLY_LIMIT`, default **100**. | `monthly_limit` | no |
| 6 | Allowance per patient: **1 explanation per calendar month** (`EXPLAIN_PATIENT_MONTHLY_LIMIT`). | `rate_limited` | this is the allowance |
| 7 | One call per file at a time. | `busy` | no |

The checks that cost nothing run first, so a refused click never uses up the
allowance.

## Where it was

`request/[id]/page.tsx` showed a card below the files, for a request that was not
a draft and had a treatment file: the saved explanation if there was one, the
button only when a click could work (`explainAvailable()`), and nothing
otherwise. Both are gone from the page. `explainAvailable()`,
`explainPatientUsage()` and `getCachedExplanation()` are what a new page would
call to decide what to show.

## The patient's allowance

- One explanation per patient per calendar month (UTC), across all their requests.
  It is a count of what the patient was **given** (`TreatmentExplanation.completedAt`),
  not of attempts: a call that failed does not use it up, so a fault on our side
  never costs the patient their explanation. Failed calls still count towards the
  overall monthly cap, which is what bounds a loop of failures.
- A different language of the same file is another explanation, and counts again.
- Re-reading an explanation already given is free and unlimited.
- A call running right now counts, so two clicks cannot both get through for the
  same patient. The file being asked about is left out of that count, so a second
  click on a running call is answered `busy`, not "used up". Two clicks at the
  same moment on two different requests can both get through.
- The count comes from our own table, not from `RateLimit`: that table's sweep
  deletes anything older than 24 hours, which cannot hold a monthly window.
- When a patient has used it, the card says so (and when they can ask again)
  instead of offering a button that would be refused.
- `EXPLAIN_PATIENT_MONTHLY_LIMIT` changes the number without a code change.
  Invalid values fall back to 1, and `0` turns the button off for everyone.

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
| `EXPLAIN_MONTHLY_LIMIT` | `100` | Model calls per calendar month (UTC), for everyone together. `0` = off. |
| `EXPLAIN_PATIENT_MONTHLY_LIMIT` | `1` | Explanations per patient per calendar month (UTC). `0` = off. |

## Model

`claude-sonnet-5` (in `explain-treatment.ts`), 4,000 output tokens at most. The
request forces a tool call and leaves thinking at the model's default. That
combination has not been run against the live API in this change; check one
real call when a key exists. Switching to a newer model may need changes, because
some newer models reject a forced tool call.

## Follow-ups

- Measure a real call, then decide whether lower effort or a cheaper model is
  accurate enough for patient-facing text.
- The privacy policy no longer describes this feature: its sentence about the
  explanation button was replaced by the translation wording, since the button is
  not in the flow. When the feature returns on its own page, say in the policy what
  is sent (the patient's plan, not the x-ray), when (only when the patient presses),
  and that the explanation is kept encrypted and deleted with the files.
