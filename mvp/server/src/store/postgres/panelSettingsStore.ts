import type { Pool } from 'pg';
import { DashboardStoreError, asInstant, inTransaction, pgErrorCode, requiredText } from './storeSupport.js';

/**
 * Per-account Home panel settings (NEWS-447). One row says whether one account
 * shows one panel kind. Defaults live here, in code, so a row exists only when
 * a reader changed something. See docs/decisions/2026-12-18-home-panel-settings.md.
 *
 * - `trackers` is always on and cannot be hidden.
 * - `morning` is the operator's: on by default for the operator, and not a
 *   setting at all for any other account (it stays off and is never listed).
 * - `moving`, `topics` and `cfp` start on and any account may hide them.
 * - `stories` and `quiet` start off and any account may turn them on (NEWS-518):
 *   a followed story with news is already in the trackers line and What's moving.
 */

export const ALWAYS_ON_PANELS = ['trackers'] as const;
export const TOGGLE_PANELS = ['moving', 'stories', 'topics', 'cfp', 'quiet'] as const;
/** The toggles that start off: a reader opts in to them. */
const DEFAULT_OFF_PANELS: readonly PanelKind[] = ['stories', 'quiet'];
export const OPERATOR_PANELS = ['morning'] as const;

export type PanelKind =
  | (typeof ALWAYS_ON_PANELS)[number]
  | (typeof TOGGLE_PANELS)[number]
  | (typeof OPERATOR_PANELS)[number];

/** Panels in Home's fixed order. */
export const PANEL_KINDS: readonly PanelKind[] = ['trackers', 'morning', 'moving', 'stories', 'topics', 'cfp', 'quiet'];

export type PanelSettings = Partial<Record<PanelKind, boolean>>;

const FOREIGN_KEY_VIOLATION = '23503';

export function isPanelKind(value: string): value is PanelKind {
  return (PANEL_KINDS as readonly string[]).includes(value);
}

/** The kinds this account may see listed: everything but Morning, unless it is the operator. */
export function panelKindsFor(admin: boolean): PanelKind[] {
  return PANEL_KINDS.filter((kind) => kind !== 'morning' || admin);
}

/** Whether a kind is shown with no saved row. */
export function defaultVisible(kind: PanelKind, admin: boolean): boolean {
  if (kind === 'morning') return admin;
  return !DEFAULT_OFF_PANELS.includes(kind);
}

/** Whether this account may change the kind at all. */
export function isSettable(kind: PanelKind, admin: boolean): boolean {
  if (kind === 'morning') return admin;
  return (TOGGLE_PANELS as readonly string[]).includes(kind);
}

/**
 * Every panel kind this account lists, with its value: the saved row, else the
 * default. Always-on kinds are true whatever a row says. Morning is left out
 * for a non-operator, so a reader can always trust `morning === undefined`
 * to mean "not for this account".
 */
export async function readPanelSettings(pool: Pool, userId: string, admin: boolean): Promise<PanelSettings> {
  const user = requiredText(userId, 'userId');
  const result = await pool.query<{ kind: string; visible: boolean }>(
    'SELECT kind, visible FROM user_panel_settings WHERE user_id = $1',
    [user],
  );
  const saved = new Map(result.rows.map((row) => [row.kind, row.visible]));
  const settings: PanelSettings = {};
  for (const kind of panelKindsFor(admin)) {
    settings[kind] = isSettable(kind, admin) ? (saved.get(kind) ?? defaultVisible(kind, admin)) : true;
  }
  return settings;
}

/** Whether one account shows one panel. Morning is false for anyone but the operator. */
export async function panelVisible(pool: Pool, userId: string, admin: boolean, kind: PanelKind): Promise<boolean> {
  return (await readPanelSettings(pool, userId, admin))[kind] === true;
}

/**
 * Save changes in one transaction. Every kind must be one this account may
 * change; the caller checks first, and a kind that is not settable here throws.
 * A value equal to the default removes the row, so a row exists only while a
 * reader's choice differs from the default.
 */
export async function writePanelSettings(
  pool: Pool,
  userId: string,
  admin: boolean,
  changes: PanelSettings,
  at: string = new Date().toISOString(),
): Promise<void> {
  const user = requiredText(userId, 'userId');
  const when = asInstant(at, 'updatedAt');
  const entries = Object.entries(changes) as [PanelKind, boolean][];
  for (const [kind] of entries) {
    if (!isSettable(kind, admin)) throw new DashboardStoreError(`panel ${kind} is not a setting for this account`);
  }
  if (entries.length === 0) return;
  try {
    await inTransaction(pool, async (client) => {
      for (const [kind, visible] of entries) {
        if (visible === defaultVisible(kind, admin)) {
          await client.query('DELETE FROM user_panel_settings WHERE user_id = $1 AND kind = $2', [user, kind]);
          continue;
        }
        await client.query(
          `INSERT INTO user_panel_settings (user_id, kind, visible, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, kind)
           DO UPDATE SET visible = EXCLUDED.visible, updated_at = EXCLUDED.updated_at`,
          [user, kind, visible, when],
        );
      }
    });
  } catch (error) {
    if (pgErrorCode(error) === FOREIGN_KEY_VIOLATION) {
      throw new DashboardStoreError('panel settings refer to a missing user', { cause: error });
    }
    throw error;
  }
}
