import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryConfig } from 'pg';

/**
 * Why a write was refused: the input is wrong (`invalid`), it names a row that
 * does not exist (`missing`), or it clashes with a row already stored
 * (`conflict`). The ingest route turns these into 422, 422 and 409.
 */
export type StoreErrorReason = 'invalid' | 'missing' | 'conflict';

export class DashboardStoreError extends Error {
  readonly reason: StoreErrorReason;

  constructor(message: string, options?: { cause?: unknown; reason?: StoreErrorReason }) {
    super(message, options);
    this.name = 'DashboardStoreError';
    this.reason = options?.reason ?? 'invalid';
  }
}

/**
 * The `ORDER BY` for locking more than one story row (NEWS-329): branches before
 * hubs, then id by byte order. A stored story's role changes only when a draft is published (NEWS-522),
 * and no other row points at a draft.
 * docs/decisions/2026-12-26-story-lock-order.md
 */
export const STORY_LOCK_ORDER = `role = 'hub', id COLLATE "C"`;

const FOREIGN_KEY_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';
/** A value too large to store, such as one past what an index row holds. */
const PROGRAM_LIMIT_EXCEEDED = '54000';
/** Other integrity and data errors: NOT NULL, CHECK, bad text for a type. */
const INVALID_CODES = new Set(['23502', '23514', '23P01']);

/** `story_id` becomes `storyId`, the name the post uses. */
function fieldName(column: string): string {
  return column.replace(/_([a-z])/g, (_all, letter: string) => letter.toUpperCase());
}

/**
 * The message for a missing reference (NEWS-273): the field and the id that
 * was not found, such as `storyId qa:none does not exist`. Postgres words the
 * detail as `Key (story_id)=(qa:none) is not present in table "stories".`;
 * only the column and the value are used, so no constraint or table name
 * reaches the caller.
 */
function missingReference(error: unknown): string {
  const detail =
    typeof error === 'object' && error !== null && 'detail' in error && typeof error.detail === 'string'
      ? error.detail
      : '';
  const found = /^Key \((\w+)\)=\((.*)\) is not present in table /s.exec(detail);
  return found ? `${fieldName(found[1] as string)} ${found[2] as string} does not exist` : 'refers to a row that does not exist';
}

/**
 * One mapping from Postgres errors to store errors (NEWS-228). A missing
 * reference is `missing`, a duplicate key is `conflict`, and a broken rule
 * (NOT NULL, CHECK, or a value Postgres cannot read, class 22) is `invalid`.
 * The message names the constraint, never the SQL. Anything else, such as a
 * lost connection, is returned unchanged for the caller to treat as a fault.
 *
 * `tooLong` is for a write whose value has no length check of its own: a value
 * too large to store is then `invalid` with that message (NEWS-505). Postgres
 * does not always name the index, so the caller says which field it was.
 */
export function storeErrorFrom(error: unknown, tooLong?: string): unknown {
  if (error instanceof DashboardStoreError) return error;
  const code = pgErrorCode(error);
  if (code === null) return error;
  const constraint =
    typeof error === 'object' && error !== null && 'constraint' in error && typeof error.constraint === 'string'
      ? ` (${error.constraint})`
      : '';
  if (code === FOREIGN_KEY_VIOLATION) {
    return new DashboardStoreError(missingReference(error), {
      cause: error,
      reason: 'missing',
    });
  }
  if (code === PROGRAM_LIMIT_EXCEEDED && tooLong !== undefined) {
    return new DashboardStoreError(tooLong, { cause: error, reason: 'invalid' });
  }
  if (code === UNIQUE_VIOLATION) {
    return new DashboardStoreError(`a row with this key already exists${constraint}`, {
      cause: error,
      reason: 'conflict',
    });
  }
  if (INVALID_CODES.has(code) || code.startsWith('22')) {
    return new DashboardStoreError(`breaks a rule of the store${constraint}`, {
      cause: error,
      reason: 'invalid',
    });
  }
  return error;
}

export const CALLER_ID = /^[A-Za-z0-9._:-]{1,200}$/;

/** An id the caller supplies: 1 to 200 letters, digits, `.`, `_`, `:` or `-`. */
export function asId(value: string, label: string): string {
  if (typeof value !== 'string' || !CALLER_ID.test(value)) {
    throw new DashboardStoreError(
      `${label} must be 1 to 200 letters, digits, '.', '_', ':' or '-'`,
    );
  }
  return value;
}

/** A caller id when given, otherwise a new random one. */
export function idOrNew(value: string | null | undefined, label: string): string {
  return value === null || value === undefined ? randomUUID() : asId(value, label);
}

/** The longest id that points at another row: as long as a caller id (NEWS-505). */
export const ID_MAX = 200;

function refuseLongId(value: string, label: string): string {
  if (value.length > ID_MAX) throw new DashboardStoreError(`${label} is longer than ${ID_MAX} characters`);
  return value;
}

/**
 * A required id of another row, trimmed. Only its length is checked here: an
 * unknown one is answered where the row is looked up. Without the limit a very
 * long one fails in an index, which reads as a server fault (NEWS-505).
 */
export function requiredPointer(value: string, label: string): string {
  return refuseLongId(requiredText(value, label), label);
}

/** The same for an optional id: missing, null or blank is NULL. */
export function optionalPointer(value: string | null | undefined, label: string): string | null {
  const id = optionalText(value);
  return id === null ? null : refuseLongId(id, label);
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export function requiredText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new DashboardStoreError(`${label} is required`);
  return trimmed;
}

/** Optional text: missing, null, or blank all store as NULL. */
export function optionalText(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

export const ZONED_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|z|[+-]\d{2}:?\d{2})$/;

/**
 * A point in time, returned as a UTC ISO string. The input must say its zone:
 * a zoneless time would be read in the server's own zone. Accepted (NEWS-228):
 * a `T`, `t` or space between date and time, and `Z`, `z`, `±HH:MM` or `±HHMM`.
 */
export function asInstant(value: string, label: string): string {
  const trimmed = value.trim();
  const match = ZONED_TIMESTAMP.exec(trimmed);
  if (!match) {
    throw new DashboardStoreError(`${label} must be a timestamp with a zone offset`);
  }
  const [, date, time, zone] = match as unknown as [string, string, string, string];
  const offset =
    zone === 'Z' || zone === 'z'
      ? 'Z'
      : zone.includes(':')
        ? zone
        : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const offsetMinutes = offset === 'Z' ? 0 : Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4));
  if (offset !== 'Z' && (Number(offset.slice(4)) > 59 || offsetMinutes > 18 * 60)) {
    throw new DashboardStoreError(`${label} has a zone offset that does not exist`);
  }
  const parsed = Date.parse(`${date}T${time}${offset}`);
  // Date.parse rolls Feb 30 over into March. Refuse it, as asCalendarDate does.
  if (Number.isNaN(parsed) || !isRealDate(trimmed.slice(0, 10))) {
    throw new DashboardStoreError(`${label} must be a timestamp`);
  }
  return new Date(parsed).toISOString();
}

export function optionalInstant(value: string | null | undefined, label: string): string | null {
  if (value === null || value === undefined) return null;
  return asInstant(value, label);
}

export const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a YYYY-MM-DD that exists on the calendar. */
function isRealDate(date: string): boolean {
  if (!CALENDAR_DATE.test(date)) return false;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
}

/** A calendar date, YYYY-MM-DD, with no time and no zone. */
export function asCalendarDate(value: string, label: string): string {
  const trimmed = value.trim();
  if (!isRealDate(trimmed)) {
    throw new DashboardStoreError(`${label} must be a date (YYYY-MM-DD)`);
  }
  return trimmed;
}

export function optionalCalendarDate(
  value: string | null | undefined,
  label: string,
): string | null {
  if (value === null || value === undefined) return null;
  return asCalendarDate(value, label);
}

/** 00:00 UTC of a calendar date, as a UTC ISO string. */
export function utcMidnight(date: string): string {
  return new Date(`${date}T00:00:00Z`).toISOString();
}

export function asInteger(value: number, label: string): number {
  if (!Number.isInteger(value)) throw new DashboardStoreError(`${label} must be a whole number`);
  return value;
}

export function asJsonObject(value: JsonObject, label: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DashboardStoreError(`${label} must be a JSON object`);
  }
  return value;
}

export function pgErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  return typeof error.code === 'string' ? error.code : null;
}

/**
 * A query that gives up after `timeLeftMs` milliseconds (NEWS-499). It is pg's
 * `query_timeout`, a client-side limit: the promise rejects and the pool closes
 * that connection instead of using it again, but Postgres may keep running the
 * query. pg reads the value when the query is sent, so the time spent waiting
 * for a connection is already taken off.
 */
export function limitedQuery(text: string, values: unknown[], timeLeftMs: () => number): QueryConfig {
  // @types/pg lists query_timeout for a client but not for one query, which pg also reads.
  const query: QueryConfig & { readonly query_timeout: number } = {
    text,
    values,
    get query_timeout() {
      return timeLeftMs();
    },
  };
  return query;
}

/** Runs work in one transaction on one pooled client. */
export async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      // Keep the first error. The connection is unusable, so drop it from the pool.
      broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
