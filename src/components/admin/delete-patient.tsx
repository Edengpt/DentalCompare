"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useT } from "@/i18n/provider";
import { format } from "@/i18n/format";
import { ConfirmDialog } from "@/components/request/confirm-dialog";
import { deletePatient } from "@/server/patient-admin-actions";

/** Permanent patient deletion, behind a typed-email confirmation. */
export function DeletePatient({ userId, email }: { userId: string; email: string }) {
  const t = useT().admin;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase();

  const confirm = () =>
    start(async () => {
      const result = await deletePatient(userId, typed);
      if (!result.ok) return void toast.error(result.error);
      toast.success(t.ctlDone);
      setOpen(false);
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
        className="inline-flex h-9 items-center rounded-lg border border-red-300 px-3 text-sm font-semibold text-red-700 hover:bg-red-50"
      >
        {t.patientDeleteBtn}
      </button>
      <ConfirmDialog
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
        pending={pending}
        title={format(t.patientDeleteTitle, { patient: email })}
        confirmLabel={t.ctlDeleteConfirm}
        tone="danger"
        confirmDisabled={!matches}
      >
        <p>{t.patientDeleteBody}</p>
        <label className="mt-3 block text-sm">
          <span className="text-foreground font-medium">{t.patientDeleteTypeLabel}</span>
          <input
            type="text"
            dir="ltr"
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
