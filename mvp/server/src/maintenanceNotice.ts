/**
 * NEWS-450: a planned-maintenance notice on /healthz.
 *
 * MAINTENANCE_NOTICE (text) and MAINTENANCE_UNTIL (an ISO 8601 time with an offset or Z) are read
 * once at startup. Both must be set and valid, or the notice is ignored and one warning is logged.
 * Once `until` has passed the notice drops out of the body (checked per request, no log).
 */

export const MAINTENANCE_NOTICE_MAX_CHARS = 280;

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;

export type MaintenanceNotice = { notice: string; untilMs: number; until: string };

export function readMaintenanceNotice(
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void = (m) => console.warn(m),
): MaintenanceNotice | null {
  const notice = (env.MAINTENANCE_NOTICE ?? '').trim();
  const untilRaw = (env.MAINTENANCE_UNTIL ?? '').trim();
  if (!notice && !untilRaw) return null;

  if (!notice || !untilRaw) {
    warn('Maintenance notice ignored: set both MAINTENANCE_NOTICE and MAINTENANCE_UNTIL.');
    return null;
  }
  const untilMs = ISO_WITH_ZONE.test(untilRaw) ? Date.parse(untilRaw) : Number.NaN;
  if (Number.isNaN(untilMs)) {
    warn('Maintenance notice ignored: MAINTENANCE_UNTIL must be an ISO 8601 time with a zone, such as 2026-12-20T06:00:00Z.');
    return null;
  }
  if (notice.length > MAINTENANCE_NOTICE_MAX_CHARS) {
    warn(`Maintenance notice ignored: MAINTENANCE_NOTICE is over ${MAINTENANCE_NOTICE_MAX_CHARS} characters.`);
    return null;
  }
  return { notice, untilMs, until: new Date(untilMs).toISOString() };
}

/** The fields to add to the /healthz body: none when there is no notice or it has expired. */
export function activeMaintenanceFields(
  config: MaintenanceNotice | null,
  nowMs: number,
): { notice: string; until: string } | Record<string, never> {
  if (!config || nowMs >= config.untilMs) return {};
  return { notice: config.notice, until: config.until };
}
