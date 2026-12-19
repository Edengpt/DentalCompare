"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Languages, Loader2 } from "lucide-react";
import { useLocale, useT } from "@/i18n/provider";
import { Button } from "@/components/ui/button";

/**
 * Offered above the comparison when some clinic wrote text or attached
 * documents that have not been read in the patient's language yet.
 *
 * It starts the translation and reloads the page: the result is shown by the
 * comparison table itself, as plain text beside the original, so nothing here
 * has to carry it. `patientLimitReached` swaps the button for a message.
 */
export function TranslateQuotes({
  requestId,
  patientLimitReached,
}: {
  requestId: string;
  patientLimitReached: boolean;
}) {
  const t = useT().quoteTranslation;
  const locale = useLocale();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/requests/${requestId}/translate-quotes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setMessage(data.error ?? t.genericError);
        return;
      }
      if (data.message) setMessage(data.message);
      // What was saved is read by the page, so a reload is what shows it.
      startTransition(() => router.refresh());
    } catch {
      setMessage(t.genericError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-border/60 bg-card mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <div className="min-w-0">
        <p className="text-foreground inline-flex items-center gap-2 text-sm font-semibold">
          <Languages className="text-teal-deep h-4 w-4 shrink-0" />
          {t.barTitle}
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          {patientLimitReached ? t.limitPatient : t.barText}
        </p>
        {message && (
          <p role="status" className="text-alert mt-2 text-xs">
            {message}
          </p>
        )}
      </div>
      {!patientLimitReached && (
        <Button type="button" size="sm" onClick={run} disabled={busy}>
          {busy ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t.translating}
            </>
          ) : (
            t.cta
          )}
        </Button>
      )}
    </div>
  );
}
