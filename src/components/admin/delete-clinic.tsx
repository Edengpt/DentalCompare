"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useT } from "@/i18n/provider";
import { format } from "@/i18n/format";
import { ConfirmDialog } from "@/components/request/confirm-dialog";
import { deleteClinic } from "@/server/clinic-admin-actions";

/**
 * Permanent deletion, behind a typed-name confirmation. A subscription belongs
 * to exactly one clinic, so deleting one deletes the other: this is the single
 * button for both the clinic page and the subscriptions list.
 */
export function DeleteClinic({
  dentistId,
  clinicName,
  redirectTo,
  label,
}: {
  dentistId: string;
  clinicName: string;
  /** Where to go once it is gone; stay and refresh when omitted (a list page). */
  redirectTo?: string;
  label?: string;
}) {
  const t = useT().admin;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const matches = typed.trim() === clinicName.trim();

  const confirm = () =>
    start(async () => {
      const result = await deleteClinic(dentistId, typed);
      if (!result.ok) return void toast.error(result.error);
      toast.success(t.ctlDone);
      setOpen(false);
      if (redirectTo) router.push(redirectTo);
      router.refresh();
    });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTyped("");
          setOpen(true);
        }}
        className="inline-flex h-10 items-center rounded-lg border border-red-300 px-4 text-sm font-semibold text-red-700 hover:bg-red-50"
      >
        {label ?? t.ctlDelete}
      </button>
      <ConfirmDialog
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
        pending={pending}
        title={format(t.ctlDeleteTitle, { clinic: clinicName })}
        confirmLabel={t.ctlDeleteConfirm}
        tone="danger"
        confirmDisabled={!matches}
      >
        <p>{t.ctlDeleteBody}</p>
        <label className="mt-3 block text-sm">
          <span className="text-foreground font-medium">{t.ctlDeleteTypeLabel}</span>
          <input
            type="text"
            value={typed}
            onChange={(ev) => setTyped(ev.target.value)}
            autoComplete="off"
            className="border-border/60 bg-background mt-1 h-10 w-full rounded-lg border px-3 text-sm"
          />
        </label>
      </ConfirmDialog>
    </>
  );
}
