/**
 * NEWS-450: a planned-maintenance notice on /healthz.
 *
 * MAINTENANCE_NOTICE (text) and MAINTENANCE_UNTIL (an ISO 8601 time with an offset or Z) are read
 * once at startup. Both must be set and valid, or the notice is ignored and one warning is logged.
 * Once `until` has passed the notice drops out of the body (checked per request, no log).
 */

export const MAINTENANCE_NOTICE_MAX_CHARS = 280;

const ISO_WITH_ZONE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

/** Shape plus real calendar values: Date.parse alone lets 2026-02-30 roll into March. */
function parseStrictIso(value: string): number {
  const m = ISO_WITH_ZONE.exec(value);
  if (!m) return Number.NaN;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return Number.NaN;
  if (hour > 23 || minute > 59 || second > 59) return Number.NaN;
  return Date.parse(value);
}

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
  const untilMs = parseStrictIso(untilRaw);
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
