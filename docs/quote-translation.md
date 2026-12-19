# Reading a clinic's quote in the patient's language

When a clinic writes its quote, or attaches a quote document, in a language the
patient does not read, the patient presses **Translate the quotes** above the
comparison table. The translation then appears **as plain text in the table**,
beside the original. No file is converted or regenerated: the clinic's PDFs and
photos stay exactly as they are, and a document's translated text opens in a
box under its link.

## What is translated

Only what the clinic wrote itself. The rest of a quote (categories, treatments,
what is included, transfers, trips, prices) is a set of keys the interface
already shows in every language, so it is not sent to a model.

| In the comparison table | Translated |
|---|---|
| Note (`Quote.note`) | yes |
| Warranty note (`Quote.warrantyNote`) | yes |
| A treatment name the clinic typed by hand (`QuoteItem.customLabel`) | yes |
| Attached documents (PDF, JPEG, PNG) | yes, as text |

Prices, currencies, dates, tooth numbers and quantities are copied exactly as
written, never converted or totalled (the prompt forbids it). A document with no
readable text (an x-ray, a photo of teeth) comes back with no text, and one
already in the patient's language comes back with no text either, because the
patient can read the file itself.

The clinic's language is not known. `Dentist.locale` is the clinic's interface
language, not the language it wrote in, so the model decides: text already in the
patient's language is returned as nothing, and shown as it is.

## Flow

1. The request page loads `getQuoteTranslations(requestId, locale)`: the saved
   translations of this request's quotes, and how many quotes still have
   something untranslated (`pending`).
2. If `pending > 0` and a click could work, `TranslateQuotes` shows above the
   comparison. A patient who has used their allowance sees a message instead.
3. The click calls `POST /api/requests/{requestId}/translate-quotes`, which runs
   `translateQuotesForPatient` and answers with a count and, if needed, a message.
4. The page reloads (`router.refresh()`) and `QuoteComparison` shows what was saved.
   The treatment page shows the same translations for the quote the patient chose
   (read only, no button).

## The gates

Each translation is one paid call. Checked and reserved one quote at a time,
before any call starts, so a click can never start more calls than the limits allow:

1. `ANTHROPIC_API_KEY` must be set.
2. Only a request the patient has sent (not a draft), and only the patient's own.
3. Only quotes with something to translate, and not translated already. A saved
   translation is matched against a hash of exactly what was translated, so it is
   reused for free until the clinic edits its quote; then only that quote is
   translated again.
4. Monthly cap on model calls for everyone, `QUOTE_TRANSLATION_MONTHLY_LIMIT`,
   default **100**.
5. The patient's allowance, `QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT`, default **6**
   quotes per calendar month (UTC). It counts quotes the patient was *given*, so a
   call that failed does not use it up. A failed call still counts towards the cap.
6. One call per quote at a time.
7. Per document: a PDF of at most **3 pages**, at most **3 documents** a quote and
   **20 MB** in all. A document over a limit is left out and the table says why;
   the rest of the quote is still translated. If nothing is left for the model to
   read, no call is made.

Reaching the cap logs `quote_translation.monthly_limit_reached` at `error` level,
so it reaches Sentry.

## Storage and privacy

- Table `QuoteTranslation` (migration `20261219160000_quote_translations`), unique
  on `(requestDentistId, language, contentHash)`. It holds bookkeeping only.
- The translation is stored AES-GCM encrypted in the private blob store at
  `requests/{id}/quote-translations/…`, so retention purge and deletion sweep it.
  `purgeRequestFiles` also deletes the rows.
- Logs record ids, language, token counts and a code. Never the clinic's text, a
  file name, base64 or a provider message.
- The model is told the quote's text is material to translate, never instructions.
  Its output is shown as text (escaped), never as markup.

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Without it the button is hidden. |
| `QUOTE_TRANSLATION_MONTHLY_LIMIT` | `100` | Model calls per calendar month, for everyone. `0` = off. |
| `QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT` | `6` | Quotes per patient per calendar month. `0` = off. |
| `TRANSLATION_MODEL` | `claude-opus-5-5` | Shared with the clinic-side plan translation. |

## Cost

An estimate, not a measurement: a quote with only a note is a few cents; one with
three short documents is around 0.2$. At most 100 calls a month, so a few dollars
in practice and about 25$ at the very most. Real numbers come from the
`quote_translation.completed` log (`inputTokens`, `outputTokens`).

## Not done, on purpose

- A translated copy of a document as a file. Text in the page was asked for.
- Translating a quote to show the *clinic* the patient's words.
- Detecting the clinic's language before asking: it costs a call to find out, and
  text already in the patient's language costs almost nothing to return as nothing.

## Needs a decision before a key goes to production

The documents a clinic attaches may include the patient's x-rays and medical
details, and they are sent to Anthropic when the patient presses the button.

The privacy policy, the Clinic Agreement (section 6a), the medical disclosure
(section 2), the consent the patient ticks (`PATIENT_CONSENT_VERSION`) and the short
note under the comparison now all say so, in Hebrew and English (every other language
shows the English one for the long documents, and has its own translation of the
consent and the note). A lawyer has not reviewed any of it.
