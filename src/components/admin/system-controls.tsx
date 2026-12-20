"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useT } from "@/i18n/provider";
import { format } from "@/i18n/format";
import { ConfirmDialog } from "@/components/request/confirm-dialog";
import { setBillingLive, setFoundingControl, setPreLaunchMode } from "@/server/system-actions";
import { toggleCountryActive } from "@/server/country-actions";
import { cn } from "@/lib/utils";

type CountryRow = { code: string; name: string; isActive: boolean } | { code: string; missing: true };

function StatePill({ on }: { on: boolean }) {
  const t = useT().admin;
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-0.5 text-xs font-bold",
        on ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground",
      )}
    >
      {on ? t.sysOn : t.sysOff}
    </span>
  );
}

function Card({ title, body, pill, children }: { title: string; body?: string; pill?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-border/60 bg-card space-y-3 rounded-lg border p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-foreground font-semibold">{title}</h2>
        {pill}
      </div>
      {body ? <p className="text-muted-foreground text-sm leading-relaxed">{body}</p> : null}
      <div className="flex flex-wrap items-center gap-2.5">{children}</div>
    </section>
  );
}

/** A switch that asks before it flips: every one of these changes the live site. */
function Switch({
  on,
  title,
  run,
}: {
  on: boolean;
  title: string;
  run: () => Promise<{ ok: boolean; error?: string; armed?: number }>;
}) {
  const t = useT().admin;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const confirm = () =>
    start(async () => {
      const result = await run();
      if (!result.ok) return void toast.error(result.error ?? "");
      toast.success(
        result.armed ? format(t.sysTrialsStarted, { count: result.armed }) : t.ctlDone,
      );
      setOpen(false);
      router.refresh();
    });
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={pending}
        className="bg-teal-deep text-cream h-10 rounded-lg px-5 text-sm font-semibold disabled:opacity-50"
      >
        {on ? t.sysTurnOff : t.sysTurnOn}
      </button>
      <ConfirmDialog
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
        pending={pending}
        title={title}
        confirmLabel={t.ctlConfirm}
        tone="primary"
        irreversible={false}
      />
    </>
  );
}

export function SystemControls({
  preLaunchMode,
  billingLive,
  foundingCap,
  foundingPaused,
  foundingTaken,
  perCountry,
  countries,
}: {
  preLaunchMode: boolean;
  billingLive: boolean;
  foundingCap: number;
  foundingPaused: boolean;
  foundingTaken: number;
  perCountry: number;
  countries: CountryRow[];
}) {
  const t = useT().admin;
  const router = useRouter();
  const [cap, setCap] = useState(String(foundingCap));
  const [pending, start] = useTransition();

  const saveCap = () =>
    start(async () => {
      const result = await setFoundingControl({ cap: Number(cap) });
      if (!result.ok) return void toast.error(result.error);
      toast.success(t.ctlDone);
      router.refresh();
    });
  const togglePause = () =>
    start(async () => {
      const result = await setFoundingControl({ paused: !foundingPaused });
      if (!result.ok) return void toast.error(result.error);
      toast.success(t.ctlDone);
      router.refresh();
    });
  const toggleCountry = (code: string) =>
    start(async () => {
      const result = await toggleCountryActive(code);
      if (!result.ok) return void toast.error(result.error);
      toast.success(t.ctlDone);
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <Card title={t.sysPreLaunch} body={t.sysPreLaunchBody} pill={<StatePill on={preLaunchMode} />}>
        <Switch
          on={preLaunchMode}
          title={preLaunchMode ? t.sysPreLaunchOffTitle : t.sysPreLaunchOnTitle}
          run={() => setPreLaunchMode(!preLaunchMode)}
        />
      </Card>

      <Card title={t.sysBilling} body={t.sysBillingBody} pill={<StatePill on={billingLive} />}>
        <Switch
          on={billingLive}
          title={billingLive ? t.sysBillingOffTitle : t.sysBillingOnTitle}
          run={() => setBillingLive(!billingLive)}
        />
      </Card>

      <Card
        title={t.sysFounding}
        body={`${format(t.sysFoundingClaimed, { taken: foundingTaken, cap: foundingCap })} ${format(t.sysFoundingPerCountry, { perCountry })}`}
        pill={foundingPaused ? <span className="text-alert text-xs font-bold">{t.sysFoundingPausedNote}</span> : undefined}
      >
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t.sysFoundingCap}</span>
          <input
            type="number"
            min={0}
            max={1000}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            className="border-border/60 bg-background h-10 w-24 rounded-lg border px-3 text-sm"
          />
        </label>
        <button
          type="button"
          onClick={saveCap}
          disabled={pending || cap === String(foundingCap)}
          className="border-border/60 text-foreground hover:bg-muted h-10 rounded-lg border px-4 text-sm font-semibold disabled:opacity-50"
        >
          {t.sysFoundingSave}
        </button>
        <button
          type="button"
          onClick={togglePause}
          disabled={pending}
          className="border-border/60 text-foreground hover:bg-muted h-10 rounded-lg border px-4 text-sm font-semibold disabled:opacity-50"
        >
          {foundingPaused ? t.sysFoundingResume : t.sysFoundingPause}
        </button>
      </Card>

      <Card title={t.sysCountries} body={t.sysCountriesBody}>
        <ul className="grid w-full gap-2 sm:grid-cols-2">
          {countries.map((c) => (
            <li
              key={c.code}
              className="border-border/60 flex items-center justify-between rounded-lg border px-4 py-2.5"
            >
              {"missing" in c ? (
                <>
                  <span className="text-muted-foreground text-sm">
                    {c.code} · {t.sysCountryMissing}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-foreground text-sm font-medium">{c.name}</span>
                  <span className="flex items-center gap-2">
                    <StatePill on={c.isActive} />
                    <button
                      type="button"
                      onClick={() => toggleCountry(c.code)}
                      disabled={pending}
                      aria-label={`${c.name}: ${c.isActive ? t.sysTurnOff : t.sysTurnOn}`}
                      className="border-border/60 hover:bg-muted h-8 rounded-md border px-3 text-xs font-semibold disabled:opacity-50"
                    >
                      {c.isActive ? t.sysTurnOff : t.sysTurnOn}
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
