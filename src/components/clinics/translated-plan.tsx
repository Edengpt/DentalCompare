"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Languages, Loader2, RotateCcw } from "lucide-react";
import { useLocale, useT } from "@/i18n/provider";
import { format } from "@/i18n/format";
import { asLocale, dir, intlLocale } from "@/i18n/config";
import { Button } from "@/components/ui/button";
import type { ClinicTranslationView } from "@/server/treatment-translation";
import type { TranslatedItem } from "@/lib/treatment-translation/schema";

/** How often to ask again while the translation is still running. */
const POLL_MS = 5000;
/** Stop polling after this long; a reload picks it up again. */
const POLL_LIMIT_MS = 10 * 60 * 1000;

const RUNNING = new Set<ClinicTranslationView["status"]>(["PENDING", "PROCESSING"]);

/**
 * The patient's treatment plan in the clinic's language, when the clinic asks
 * for it.
 *
 * Opening the request shows the original file and a button; nothing is
 * translated, or paid for, until the clinic presses it. With no translation
 * the original is always shown; with one, it is a click away.
 *
 * The translation is a reading aid, never the source of truth: every flagged
 * line says why, and the original file stays available (and is what the
 * header tells the clinic to check prices and tooth numbers against).
 */
export function TranslatedPlan({
  requestDentistId,
  original,
}: {
  requestDentistId: string;
  /** The original file viewer, rendered by the server page. */
  original: React.ReactNode;
}) {
  const [view, setView] = useState<ClinicTranslationView | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [pollStart, setPollStart] = useState(() => Date.now());

  const url = `/api/clinics/requests/${requestDentistId}/translation`;

  const load = useCallback(async () => {
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) setView((await res.json()) as ClinicTranslationView);
  }, [url]);

  // One timer drives both the first load (immediately) and polling while a
  // translation that was pressed for is running; it stops once a final state
  // arrives, and never runs while the clinic has not asked for anything.
  const running = view === null || RUNNING.has(view.status);
  useEffect(() => {
    if (!running || Date.now() - pollStart > POLL_LIMIT_MS) return;
    const id = setTimeout(() => void load(), view === null ? 0 : POLL_MS);
    return () => clearTimeout(id);
  }, [running, view, load, pollStart]);

  async function start() {
    setStarting(true);
    setStartError(null);
    try {
      const res = await fetch(url, { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setStartError(data.error ?? "failed");
      } else {
        setPollStart(Date.now());
      }
      // The press creates the job before it answers, so this already shows it.
      await load();
    } catch {
      setStartError("failed");
    } finally {
      setStarting(false);
    }
  }

  // Still loading: the clinic gets the original file straight away.
  if (view === null) return <>{original}</>;
  return (
    <PlanCard
      view={view}
      original={original}
      starting={starting}
      startError={startError}
      onStart={start}
    />
  );
}

/**
 * What the card shows for one state of the translation. Pure, so every state
 * can be rendered and checked: no translation yet (a button, and the original),
 * running, failed, blocked by a limit, and done.
 */
export function PlanCard({
  view,
  original,
  starting,
  startError,
  onStart,
}: {
  view: ClinicTranslationView;
  original: React.ReactNode;
  starting: boolean;
  /** A code from the route ("clinic_limit", ...), turned into words here. */
  startError: string | null;
  onStart: () => void;
}) {
  const t = useT().treatmentTranslation;
  const uiLocale = useLocale();
  const [showOriginal, setShowOriginal] = useState(false);
  const running = RUNNING.has(view.status);

  /** The words for a press that did not start a translation. */
  const refusal = (code: unknown) => {
    if (code === "clinic_limit") return t.clinicLimit;
    if (code === "monthly_limit" || code === "unavailable") return t.unavailable;
    if (code === "file_missing") return t.errors.file_missing;
    return t.retryFailed;
  };

  const plan = view.plan;
  const planLocale = plan ? asLocale(plan.targetLanguage) : uiLocale;
  const sourceName = plan
    ? (new Intl.DisplayNames([intlLocale[uiLocale]], { type: "language" }).of(
        plan.sourceLanguage,
      ) ?? plan.sourceLanguage)
    : null;

  // Translation is not available at all (no key): the clinic just gets the
  // original file, with no card to explain.
  if (!plan && view.blocked === "unavailable") return <>{original}</>;

  return (
    <section className="border-border/60 bg-card space-y-4 rounded-lg border p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-foreground inline-flex items-center gap-2 font-semibold">
            <Languages className="text-teal-deep h-4 w-4" />
            {t.title}
          </h3>
          <p className="text-muted-foreground mt-1 text-xs">{t.subtitle}</p>
        </div>
        {plan && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={showOriginal}
            onClick={() => setShowOriginal((v) => !v)}
          >
            {showOriginal ? t.tabTranslated : t.tabOriginal}
          </Button>
        )}
      </header>

      {plan && showOriginal ? (
        original
      ) : (
        <div aria-live="polite" className="space-y-4">
          {view.status === "NONE" && (
            <div className="space-y-2 text-sm">
              <p className="text-muted-foreground">{t.translatePrompt}</p>
              {view.canStart && (
                <Button type="button" size="sm" onClick={onStart} disabled={starting}>
                  {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {starting ? t.statusPending : t.translateCta}
                </Button>
              )}
              {view.canStart && view.remaining !== null && (
                <p className="text-muted-foreground text-xs">
                  {format(t.remaining, { count: view.remaining })}
                </p>
              )}
              {view.blocked && <p className="text-muted-foreground">{refusal(view.blocked)}</p>}
              {startError && <p className="text-destructive text-xs">{refusal(startError)}</p>}
            </div>
          )}

          {running && (
            <p className="text-muted-foreground inline-flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              {view.status === "PROCESSING" ? t.statusProcessing : t.statusPending}
            </p>
          )}

          {view.status === "FAILED" && (
            <div className="space-y-2 text-sm">
              <p className="text-foreground font-medium">{t.statusFailed}</p>
              <p className="text-muted-foreground">
                {t.errors[(view.errorCode ?? "default") as keyof typeof t.errors] ??
                  t.errors.default}
              </p>
              {/* Only offered when pressing could help: not for a file that is too
                  long, and not while a limit holds. */}
              {view.canStart && (
                <Button type="button" size="sm" onClick={onStart} disabled={starting}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  {starting ? t.retrying : t.retry}
                </Button>
              )}
              {view.canStart && view.remaining !== null && (
                <p className="text-muted-foreground text-xs">
                  {format(t.remaining, { count: view.remaining })}
                </p>
              )}
              {view.blocked && <p className="text-muted-foreground">{refusal(view.blocked)}</p>}
              {startError && <p className="text-destructive text-xs">{refusal(startError)}</p>}
            </div>
          )}

          {plan && (
            <div className="space-y-4">
              {plan.requiresHumanReview && (
                <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-medium">{t.needsReview}</p>
                    <ul className="mt-1 list-disc ps-5">
                      {plan.reviewReasons.map((r) => (
                        <li key={r}>{t.planReasons[r]}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {sourceName && (
                <p className="text-muted-foreground text-xs">
                  {format(t.sourceLanguage, { lang: sourceName })}
                </p>
              )}

              {plan.items.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t.noItems}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" dir={dir[planLocale]}>
                    <thead>
                      <tr className="text-muted-foreground border-border/60 border-b text-start text-xs">
                        <th className="py-2 pe-3 text-start font-medium">{t.colTooth}</th>
                        <th className="py-2 pe-3 text-start font-medium">{t.colProcedure}</th>
                        <th className="py-2 pe-3 text-start font-medium">{t.colQty}</th>
                        <th className="py-2 text-start font-medium">{t.colPrice}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.items.map((item, i) => (
                        <ItemRow key={i} item={item} t={t} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {plan.rawSummaryTranslated && (
                <div dir={dir[planLocale]}>
                  <p className="text-muted-foreground text-xs font-medium">{t.summary}</p>
                  <p className="text-foreground text-sm whitespace-pre-wrap">
                    {plan.rawSummaryTranslated}
                  </p>
                </div>
              )}

              {plan.warnings.length > 0 && (
                <div dir={dir[planLocale]}>
                  <p className="text-muted-foreground text-xs font-medium">{t.warnings}</p>
                  <ul className="text-foreground list-disc ps-5 text-sm">
                    {plan.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {!plan && original}
    </section>
  );
}

function ItemRow({
  item,
  t,
}: {
  item: TranslatedItem;
  t: ReturnType<typeof useT>["treatmentTranslation"];
}) {
  const tooth = [item.toothNumber, item.surfaces].filter(Boolean).join(" ") || item.archOrQuadrant;
  return (
    <tr
      className={`border-border/40 border-b align-top ${item.needsReview ? "bg-amber-50/60" : ""}`}
    >
      {/* Tooth numbers and prices are copied as written; always LTR digits. */}
      <td className="py-2 pe-3 font-mono whitespace-nowrap" dir="ltr">
        {tooth || "—"}
        {item.numberingSystem !== "unknown" && item.toothNumber && (
          <span className="text-muted-foreground ms-1 text-[10px]">{item.numberingSystem}</span>
        )}
      </td>
      <td className="py-2 pe-3">
        <p className="text-foreground font-medium">{item.procedureNameTranslated}</p>
        <p className="text-muted-foreground text-xs">
          {t.originalLabel} <span dir="auto">{item.procedureNameOriginal}</span>
        </p>
        {item.notesTranslated && <p className="text-xs">{item.notesTranslated}</p>}
        {item.ambiguityNote && <p className="text-xs text-amber-800">{item.ambiguityNote}</p>}
        {item.needsReview && (
          <p className="mt-1 flex flex-wrap gap-1">
            {item.reviewReasons.map((r) => (
              <span
                key={r}
                className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900"
              >
                {t.itemReasons[r]}
              </span>
            ))}
          </p>
        )}
      </td>
      <td className="py-2 pe-3">{item.quantity ?? "—"}</td>
      <td className="py-2 whitespace-nowrap" dir="ltr">
        {item.originalAmounts.length > 0
          ? item.originalAmounts.map((a, i) => <div key={i}>{a.rawText}</div>)
          : "—"}
      </td>
    </tr>
  );
}
