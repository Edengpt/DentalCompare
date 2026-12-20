/**
 * The official opening of the site to patients.
 *
 * Until patients can use the site, a clinic has nothing to be trialled on, so
 * the free trial must not run — and nothing may be charged. `PATIENT_LAUNCH_AT`
 * (an ISO date, set in the deployment environment) is the one place that date
 * lives. Unset, or already in the past, the trial simply starts at approval, as
 * it always did.
 */
export function patientLaunchAt(env: Record<string, string | undefined> = process.env): Date | null {
  const raw = env.PATIENT_LAUNCH_AT?.trim();
  if (!raw) return null;
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * When a clinic's trial begins: its approval, or the launch if that comes later.
 * A clinic approved before launch therefore gets its full trial days after
 * launch rather than burning them on an empty marketplace.
 */
export function trialStartFor(
  approvedAt: Date,
  env: Record<string, string | undefined> = process.env,
): Date {
  const launch = patientLaunchAt(env);
  return launch && launch.getTime() > approvedAt.getTime() ? launch : approvedAt;
}
