"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useT } from "@/i18n/provider";
import { format } from "@/i18n/format";
import { ConfirmDialog } from "@/components/request/confirm-dialog";
import {
  extendClinicTrial,
  grantBonusRequests,
  overrideClinicPlan,
  resetMonthlyRequests,
  setBillingPaused,
  setClinicSuspended,
  setFoundingClinic,
  setVerifiedBadge,
  type ClinicActionResult,
} from "@/server/clinic-admin-actions";

type Tier = "FREE" | "BASIC" | "PRO" | "FEATURED";

export type ClinicControlState = {
  approved: boolean;
  suspended: boolean;
  verified: boolean;
  founding: boolean;
  billingPaused: boolean;
  hasSubscription: boolean;
  tier: Tier | null;
};

const SELECTABLE: Array<Exclude<Tier, "FEATURED">> = ["FREE", "BASIC", "PRO"];

/**
 * One button that asks first. Every action on this panel changes a live clinic,
 * so none of them runs on the first click: the dialog names the clinic and says
 * what will happen.
 */
function Action({
  label,
  title,
  body,
  run,
  tone = "primary",
  disabled,
}: {
  label: string;
  title: string;
  body?: string;
  run: () => Promise<ClinicActionResult>;
  tone?: "primary" | "quiet" | "danger";
  disabled?: boolean;
}) {
  const t = useT().admin;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();

  const confirm = () =>
    start(async () => {
      const result = await run();
      if (!result.ok) return void toast.error(result.error);
      toast.success(t.ctlDone);
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <button
        type="button"
        disabled={disabled || pending}
        onClick={() => setOpen(true)}
        className="border-border/60 text-foreground hover:bg-muted inline-flex h-10 items-center rounded-lg border px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50"
      >
        {label}
      </button>
      <ConfirmDialog
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
        pending={pending}
        title={title}
        confirmLabel={t.ctlConfirm}
        tone={tone}
        irreversible={false}
      >
        {body ? <p className="text-muted-foreground text-sm">{body}</p> : null}
      </ConfirmDialog>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-border/60 bg-card space-y-4 rounded-lg border p-5">
      <h2 className="text-foreground font-semibold">{title}</h2>
      <div className="flex flex-wrap items-center gap-2.5">{children}</div>
    </section>
  );
}

export function ClinicControlPanel({
  dentistId,
  clinicName,
  state,
}: {
  dentistId: string;
  clinicName: string;
  state: ClinicControlState;
}) {
  const t = useT().admin;
  const [plan, setPlan] = useState<Exclude<Tier, "FEATURED">>(
    state.tier && state.tier !== "FEATURED" ? state.tier : "BASIC",
  );
  const tierName: Record<Exclude<Tier, "FEATURED">, string> = {
    FREE: t.tierFree,
    BASIC: t.tierBasic,
    PRO: t.tierPro,
  };
  const paidPlan = state.tier === "BASIC" || state.tier === "PRO";
  const sub = state.hasSubscription;

  return (
    <div className="space-y-5">
      {/* Clinic-level actions. */}
      <Section title={t.ctlManage}>
        {state.approved ? (
          <>
            <Action
              label={state.suspended ? t.ctlUnsuspend : t.ctlSuspend}
              title={format(state.suspended ? t.ctlUnsuspendTitle : t.ctlSuspendTitle, { clinic: clinicName })}
              body={state.suspended ? undefined : t.ctlSuspendBody}
              tone={state.suspended ? "primary" : "danger"}
              run={() => setClinicSuspended(dentistId, !state.suspended)}
            />
            <Action
              label={state.verified ? t.ctlVerifyOff : t.ctlVerifyOn}
              title={format(state.verified ? t.ctlVerifyTitleOff : t.ctlVerifyTitleOn, { clinic: clinicName })}
              body={t.ctlVerifyBody}
              tone={state.verified ? "danger" : "primary"}
              run={() => setVerifiedBadge(dentistId, !state.verified)}
            />
          </>
        ) : null}
        <Action
          label={state.founding ? t.ctlFoundingOff : t.ctlFoundingOn}
          title={format(state.founding ? t.ctlFoundingTitleOff : t.ctlFoundingTitleOn, { clinic: clinicName })}
          body={t.ctlFoundingBody}
          disabled={!sub || !paidPlan}
          run={() => setFoundingClinic(dentistId, !state.founding)}
        />
      </Section>

      {/* Plan, trial and quota. */}
      <Section title={t.ctlPlanHeading}>
        <div role="radiogroup" aria-label={t.ctlPlanHeading} className="flex gap-1.5">
          {SELECTABLE.map((tier) => (
            <button
              key={tier}
              type="button"
              role="radio"
              aria-checked={plan === tier}
              onClick={() => setPlan(tier)}
              className={
                plan === tier
                  ? "bg-teal-deep text-cream h-10 rounded-lg px-4 text-sm font-semibold"
                  : "border-border/60 text-foreground hover:bg-muted h-10 rounded-lg border px-4 text-sm font-semibold"
              }
            >
              {tierName[tier]}
              {state.tier === tier ? " ✓" : ""}
            </button>
          ))}
        </div>
        <Action
          label={t.ctlPlanSet}
          title={format(t.ctlPlanTitle, { clinic: clinicName, plan: tierName[plan] })}
          body={t.ctlPlanBody}
          disabled={!sub || state.tier === plan}
          run={() => overrideClinicPlan(dentistId, plan)}
        />
      </Section>

      <Section title={t.ctlTrialHeading}>
        {([14, 30] as const).map((days) => (
          <Action
            key={days}
            label={days === 14 ? t.ctlTrialAdd14 : t.ctlTrialAdd30}
            title={format(t.ctlTrialTitle, { clinic: clinicName, days })}
            body={t.ctlTrialBody}
            disabled={!sub || !paidPlan}
            run={() => extendClinicTrial(dentistId, days)}
          />
        ))}
      </Section>

      <Section title={t.ctlQuotaHeading}>
        <Action
          label={t.ctlBonus}
          title={format(t.ctlBonusTitle, { clinic: clinicName })}
          body={t.ctlBonusBody}
          disabled={!sub}
          run={() => grantBonusRequests(dentistId)}
        />
        <Action
          label={t.ctlReset}
          title={format(t.ctlResetTitle, { clinic: clinicName })}
          body={t.ctlResetBody}
          disabled={!sub}
          run={() => resetMonthlyRequests(dentistId)}
        />
      </Section>

      <Section title={t.ctlBillingHeading}>
        <Action
          label={state.billingPaused ? t.ctlResume : t.ctlPause}
          title={format(state.billingPaused ? t.ctlResumeTitle : t.ctlPauseTitle, { clinic: clinicName })}
          body={t.ctlPauseBody}
          disabled={!sub}
          run={() => setBillingPaused(dentistId, !state.billingPaused)}
        />
      </Section>
    </div>
  );
}
