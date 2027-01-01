import express, { Router, type ErrorRequestHandler, type Request, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { feedRecords } from '../feeds/sourceRecords.js';
import { ArtifactLinkTakenError } from '../store/postgres/artifactStore.js';
import { findAgentByTokenHash } from '../store/postgres/agentStore.js';
import { DUE_LIMIT, listDueStories } from '../store/postgres/dueChecks.js';
import { ENTRIES_LIMIT, LIST_LIMIT, listIngestedStories, listStoryEntries, readIngested, readWatchInstructions } from '../store/postgres/ingestStore.js';
import { recordFeedReport } from '../store/postgres/feedReports.js';
import { RemoveForbiddenError, softRemove } from '../store/postgres/softRemove.js';
import { DashboardStoreError, pgErrorCode } from '../store/postgres/storeSupport.js';
import type { Writer } from '../store/postgres/writer.js';
import { createAgentUseRecorder } from './agentLastUsed.js';
import { hashAgentToken, looksLikeAgentToken, sameTokenHash } from './agentToken.js';
import { changeKindOf, notifyChange, type ChangeKind } from '../stream/changeFeed.js';
import { parseFeedReport } from './feedReport.js';
import type { IngestConfig } from './openIngest.js';
import { IngestInputError, LIMITS, isIngestKind, parseItem, type ParsedItem } from './parse.js';

/**
 * The ingest contract (NEWS-228): one authenticated route for everything an
 * agent posts, and a read-back. Mounted at /api/ingest ahead of the JSON
 * parser and the session guard: an agent signs in with its own token, never a
 * session (NEWS-263). The contract is documented in docs/INGEST.md.
 */

type Logger = (message: string) => void;

type ItemResult = {
  index?: number;
  kind?: string;
  id?: string;
  status: number;
  outcome?: string;
  /** NEWS-452: the admin set who can see this story, and the re-post kept that owner. */
  ownerKept?: true;
  /** NEWS-522: the fields the admin set on the site, which the re-post left as they are. */
  fieldsKept?: string[];
  /** NEWS-515: the artifact that already holds the link this post sent. */
  artifactId?: string;
  error?: string;
  reason?: string;
};

const STATUS_BY_REASON = { invalid: 422, missing: 422, conflict: 409 } as const;

/** The cursor is the last story id of a page, in an envelope only this route writes. */
function makeCursor(after: string): string {
  return Buffer.from(JSON.stringify({ v: 1, after }), 'utf8').toString('base64url');
}

function readCursor(cursor: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor) || cursor.length > 1024) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { v, after } = value as Record<string, unknown>;
    if (v !== 1 || typeof after !== 'string' || after === '') return null;
    return makeCursor(after) === cursor ? after : null;
  } catch {
    return null;
  }
}

function bearer(req: Request): string | null {
  const header = req.get('authorization') ?? '';
  const match = /^Bearer (\S+)$/i.exec(header);
  return match?.[1] ?? null;
}

/** Errors that mean the database cannot be reached, not that the post is wrong. */
function unreachable(error: unknown): boolean {
  const code = pgErrorCode(error);
  if (code !== null && /^(08|57P)/.test(code)) return true;
  if (code === '53300') return true;
  if (code !== null && /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH)$/.test(code)) return true;
  const message = error instanceof Error ? error.message : '';
  return /^(timeout exceeded when trying to connect|Connection terminated)/i.test(message);
}

/** A remove body is exactly `{ reason }`, trimmed, 1 to 500 characters (NEWS-265). */
function removeBody(body: unknown): { reason: string } | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: 'invalid' };
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== 'reason' || typeof record.reason !== 'string') return { error: 'invalid' };
  const reason = record.reason.trim();
  if (reason === '') return { error: 'reason is required' };
  if (reason.length > 500) return { error: 'reason is longer than 500 characters' };
  return { reason };
}

function failure(error: unknown, warn: Logger, what: string): ItemResult {
  if (error instanceof IngestInputError) {
    return { status: 422, error: error.message, reason: 'invalid' };
  }
  if (error instanceof DashboardStoreError) {
    const refused = { status: STATUS_BY_REASON[error.reason], error: error.message, reason: error.reason };
    return error instanceof ArtifactLinkTakenError ? { ...refused, artifactId: error.artifactId } : refused;
  }
  if (unreachable(error)) {
    warn(`Ingest: database unreachable during ${what}`);
    return { status: 503, error: 'the database cannot be reached; retry later', reason: 'unavailable' };
  }
  // Log only what the error is, never its text: a driver message can carry values.
  const name = error instanceof Error ? error.name : typeof error;
  warn(`Ingest: unexpected ${name} (${pgErrorCode(error) ?? 'no code'}) during ${what}`);
  return { status: 500, error: 'the item could not be stored', reason: 'error' };
}

/** The kind and id of a raw item, when they are readable, for its result. */
function namesOf(value: unknown): { kind?: string; id?: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const { kind, id, day } = value as { kind?: unknown; id?: unknown; day?: unknown };
  const named: { kind?: string; id?: string } = {};
  if (typeof kind === 'string') named.kind = kind;
  if (typeof id === 'string') named.id = id;
  else if (kind === 'cfp_day_note' && typeof day === 'string') named.id = day;
  return named;
}

function parseOrFail(value: unknown, warn: Logger): ParsedItem | ItemResult {
  try {
    return parseItem(value);
  } catch (error) {
    return { ...namesOf(value), ...failure(error, warn, 'parse') };
  }
}

async function runParsed(
  pool: Pool,
  writer: Writer,
  parsed: ParsedItem | ItemResult,
  warn: Logger,
): Promise<ItemResult> {
  if (!('put' in parsed)) return parsed;
  const named = { kind: parsed.kind, id: parsed.id };
  try {
    const result = await parsed.put(pool, writer);
    const done: ItemResult = { ...named, id: result.id, status: result.outcome === 'created' ? 201 : 200, outcome: result.outcome };
    if (result.ownerKept === true) done.ownerKept = true;
    if (result.fieldsKept !== undefined) done.fieldsKept = result.fieldsKept;
    return done;
  } catch (error) {
    return { ...named, ...failure(error, warn, `${parsed.kind} put`) };
  }
}

/** The live-push kinds (NEWS-384) of the items that were written and changed something. */
function changedKinds(results: readonly ItemResult[]): ChangeKind[] {
  const kinds: ChangeKind[] = [];
  for (const result of results) {
    if (result.status !== 200 && result.status !== 201) continue;
    if (result.outcome === 'unchanged' || result.kind === undefined) continue;
    const kind = changeKindOf(result.kind);
    if (kind !== null) kinds.push(kind);
  }
  return kinds;
}

export function createIngestRouter(
  config: IngestConfig | undefined,
  options: {
    warn?: Logger;
    log?: Logger;
    now?: () => Date;
    /** Called after a write commits, before the answer (NEWS-486: clears the public featured cache). */
    onWrite?: () => void;
  } = {},
): Router {
  const onWrite = options.onWrite ?? (() => undefined);
  const warn = options.warn ?? ((message) => console.error(message));
  const log = options.log ?? ((message) => console.log(message));
  const now = options.now ?? (() => new Date());
  const router = Router();
  const recordUse = config?.pool ? createAgentUseRecorder(config.pool, warn) : () => undefined;
  const refuse: (res: express.Response) => void = (res) => {
    res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'a valid ingest token is required' });
  };

  // A missing or malformed token is refused before anything else, without a
  // database call. Agents are looked up once the schema is ready.
  const tokenShape: RequestHandler = (req, res, next) => {
    const given = bearer(req);
    if (given === null || !looksLikeAgentToken(given)) {
      refuse(res);
      return;
    }
    if (!config?.pool) {
      res.status(503).json({ error: 'ingest has no database configured', reason: 'unavailable' });
      return;
    }
    res.locals.ingestTokenHash = hashAgentToken(given);
    next();
  };

  // The token is looked up by its hash, and the stored hash compared in
  // constant time. An unknown token and a disabled agent get the same 401.
  const agent: RequestHandler = (_req, res, next) => {
    const hash = res.locals.ingestTokenHash as string;
    findAgentByTokenHash(config?.pool as Pool, hash).then(
      (found) => {
        if (found === null || !found.enabled || !sameTokenHash(found.tokenHash, hash)) {
          refuse(res);
          return;
        }
        res.locals.ingestAgentId = found.id;
        res.locals.ingestAgentName = found.name;
        recordUse(found.id);
        next();
      },
      (error: unknown) => {
        const { status, ...rest } = failure(error, warn, 'token lookup');
        res.status(status).json(rest);
      },
    );
  };

  const schemaReady: RequestHandler = (_req, res, next) => {
    config?.ready().then(
      () => next(),
      (error: unknown) => {
        warn(`Ingest: the dashboard schema is not ready (${pgErrorCode(error) ?? 'no code'})`);
        res.status(503).json({ error: 'the database cannot be reached; retry later', reason: 'unavailable' });
      },
    );
  };

  // The token is checked before the body is read, so an unauthenticated caller
  // cannot make the server parse a large body.
  router.use(tokenShape);
  router.use(schemaReady);
  router.use(agent);
  router.use(express.json({ limit: '1mb' }));

  router.post('/', async (req, res) => {
    const pool = config?.pool as Pool;
    const writer: Writer = { agentId: res.locals.ingestAgentId as string };
    const body: unknown = req.body;
    const batch =
      typeof body === 'object' && body !== null && !Array.isArray(body) && 'items' in body
        ? (body as { items: unknown }).items
        : undefined;
    if (batch === undefined) {
      const result = await runParsed(pool, writer, parseOrFail(body, warn), warn);
      onWrite();
      const { status, ...rest } = result;
      res.status(status).json(rest);
      await notifyChange(pool, changedKinds([result]), warn);
      return;
    }
    const extra = Object.keys(body as object).filter((key) => key !== 'items');
    if (extra.length > 0) {
      res.status(422).json({ error: `a batch has only items; unknown field ${extra[0]}`, reason: 'invalid' });
      return;
    }
    if (!Array.isArray(batch) || batch.length === 0 || batch.length > LIMITS.batch) {
      res.status(422).json({ error: `items must be a list of 1 to ${LIMITS.batch} items`, reason: 'invalid' });
      return;
    }
    const parsed = batch.map((item) => parseOrFail(item, warn));
    const rows = parsed.reduce((sum, item) => sum + ('rows' in item ? item.rows : 0), 0);
    if (rows > LIMITS.requestRows) {
      res.status(422).json({
        error: `a request may write up to ${LIMITS.requestRows} rows, nested rows included; send a smaller batch`,
        reason: 'invalid',
      });
      return;
    }
    // In order, each in its own transaction: an entry can follow its story in one batch.
    const results: ItemResult[] = [];
    for (const [index, item] of parsed.entries()) {
      results.push({ index, ...(await runParsed(pool, writer, item, warn)) });
    }
    onWrite();
    res.status(200).json({ results });
    // Each item committed in its own transaction above; one notify names every kind that changed.
    await notifyChange(pool, changedKinds(results), warn);
  });

  // The list read (NEWS-264): the stories this agent may see, by id, in pages.
  router.get('/story', async (req, res) => {
    const { limit, cursor } = req.query;
    let size: number = LIST_LIMIT.default;
    if (limit !== undefined) {
      if (typeof limit !== 'string' || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > LIST_LIMIT.max) {
        res.status(422).json({ error: `limit must be an integer from 1 to ${LIST_LIMIT.max}`, reason: 'invalid' });
        return;
      }
      size = Number(limit);
    }
    let after: string | null = null;
    if (cursor !== undefined) {
      after = typeof cursor === 'string' ? readCursor(cursor) : null;
      if (after === null) {
        res.status(422).json({ error: 'cursor is not one this route issued', reason: 'invalid' });
        return;
      }
    }
    try {
      const page = await listIngestedStories(
        config?.pool as Pool,
        { agentId: res.locals.ingestAgentId as string },
        { limit: size, after },
      );
      res.json({ items: page.items, nextCursor: page.next === null ? null : makeCursor(page.next) });
    } catch (error) {
      const { status, ...rest } = failure(error, warn, 'story list');
      res.status(status).json(rest);
    }
  });

  // The due read (NEWS-378): this agent's stories whose next check has come.
  router.get('/due', async (req, res) => {
    const extra = Object.keys(req.query).filter((key) => key !== 'limit');
    if (extra.length > 0) {
      res.status(422).json({ error: `the due read takes only limit; unknown parameter ${extra[0]}`, reason: 'invalid' });
      return;
    }
    const { limit } = req.query;
    let size: number = DUE_LIMIT.default;
    if (limit !== undefined) {
      if (typeof limit !== 'string' || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > DUE_LIMIT.max) {
        res.status(422).json({ error: `limit must be an integer from 1 to ${DUE_LIMIT.max}`, reason: 'invalid' });
        return;
      }
      size = Number(limit);
    }
    const agentId = res.locals.ingestAgentId as string;
    try {
      const page = await listDueStories(config?.pool as Pool, { agentId }, { now: now(), limit: size });
      const late = page.items.filter((item) => item.state === 'late').length;
      const missed = page.items.filter((item) => item.state === 'missed').length;
      log(`Ingest: due read by agent ${agentId}: ${page.items.length}${page.more ? '+' : ''} due (${late} late, ${missed} missed)`);
      res.json({ items: page.items, more: page.more });
    } catch (error) {
      const { status, ...rest } = failure(error, warn, 'due read');
      res.status(status).json(rest);
    }
  });

  // The recent-entries read (NEWS-420): a story's latest entries, newest first, for the
  // agent checking it. Visibility follows the story read-back.
  router.get('/story/:id/entries', async (req, res) => {
    const extra = Object.keys(req.query).filter((key) => key !== 'limit');
    if (extra.length > 0) {
      res.status(422).json({ error: `the entries read takes only limit; unknown parameter ${extra[0]}`, reason: 'invalid' });
      return;
    }
    const { limit } = req.query;
    let size: number = ENTRIES_LIMIT.default;
    if (limit !== undefined) {
      if (typeof limit !== 'string' || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > ENTRIES_LIMIT.max) {
        res.status(422).json({ error: `limit must be an integer from 1 to ${ENTRIES_LIMIT.max}`, reason: 'invalid' });
        return;
      }
      size = Number(limit);
    }
    const agentId = res.locals.ingestAgentId as string;
    const storyId = req.params.id ?? '';
    try {
      const items = await listStoryEntries(config?.pool as Pool, { agentId }, storyId, size);
      if (items === null) {
        res.status(404).json({ error: 'no story with this id' });
        return;
      }
      log(`Ingest: entries read by agent ${agentId}: ${items.length} ${items.length === 1 ? 'entry' : 'entries'}`);
      res.json({ storyId, items });
    } catch (error) {
      const { status, ...rest } = failure(error, warn, 'entries read');
      res.status(status).json(rest);
    }
  });

  // A feed's run report (NEWS-551): how the run went, for the admin's Agents page. It stores no
  // content, so it is no ingest kind, and only the agent named in the feed's record may send it.
  router.post('/feed-report', async (req, res) => {
    const parsed = parseFeedReport(req.body);
    if ('error' in parsed) {
      res.status(422).json({ error: parsed.error, reason: 'invalid' });
      return;
    }
    try {
      const feed = feedRecords().find((record) => record.id === parsed.feed);
      if (feed === undefined) {
        res.status(422).json({ error: 'no feed with this id in feeders/sources.json', reason: 'invalid' });
        return;
      }
      if (feed.agent.toLowerCase() !== (res.locals.ingestAgentName as string).toLowerCase()) {
        res.status(403).json({ error: `only the agent named ${feed.agent} reports for this feed`, reason: 'forbidden' });
        return;
      }
      await recordFeedReport(config?.pool as Pool, feed.id, parsed.report, now());
      res.status(200).json({ ok: true });
    } catch (error) {
      const { status, ...rest } = failure(error, warn, 'feed report');
      res.status(status).json(rest);
    }
  });

  router.post('/:kind/:id/remove', async (req, res) => {
    const { kind, id } = req.params;
    if (!isIngestKind(kind)) {
      res.status(404).json({ error: 'unknown kind' });
      return;
    }
    const parsed = removeBody(req.body);
    if ('error' in parsed) {
      res.status(422).json({ error: parsed.error, reason: 'invalid' });
      return;
    }
    try {
      const result = await softRemove(
        config?.pool as Pool,
        { agentId: res.locals.ingestAgentId as string },
        kind,
        id ?? '',
        parsed.reason,
      );
      onWrite();
      res.status(200).json({ kind, id, outcome: result.outcome });
      const changed = changeKindOf(kind);
      if (result.outcome === 'removed' && changed !== null) await notifyChange(config?.pool as Pool, [changed], warn);
    } catch (error) {
      if (error instanceof RemoveForbiddenError) {
        res.status(403).json({ error: error.message, reason: 'forbidden' });
        return;
      }
      if (error instanceof DashboardStoreError && error.reason === 'missing') {
        res.status(404).json({ error: `no ${kind} with this id` });
        return;
      }
      const { status, ...rest } = failure(error, warn, `${kind} remove`);
      res.status(status).json(rest);
    }
  });

  router.get('/:kind/:id', async (req, res) => {
    const { kind, id } = req.params;
    if (!isIngestKind(kind)) {
      res.status(404).json({ error: 'unknown kind' });
      return;
    }
    try {
      const reader = { agentId: res.locals.ingestAgentId as string };
      const found = await readIngested(config?.pool as Pool, kind, id ?? '', reader);
      if (found === null) {
        res.status(404).json({ error: `no ${kind} with this id` });
        return;
      }
      // Beside the item, not in it: an agent that posts the item back must not send them (NEWS-522).
      const watchInstructions =
        kind === 'story' ? await readWatchInstructions(config?.pool as Pool, id ?? '', reader) : null;
      res.json({ kind, item: found, ...(watchInstructions === null ? {} : { watchInstructions }) });
    } catch (error) {
      const { status, ...rest } = failure(error, warn, `${kind} read`);
      res.status(status).json(rest);
    }
  });

  router.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  const bodyErrors: ErrorRequestHandler = (error, _req, res, next) => {
    const type = (error as { type?: string }).type;
    if (type === 'entity.too.large') {
      res.status(413).json({ error: 'the body is larger than 1 MB; send a smaller batch', reason: 'invalid' });
      return;
    }
    if (type === 'entity.parse.failed') {
      res.status(400).json({ error: 'the body is not valid JSON', reason: 'invalid' });
      return;
    }
    // Any other body error (charset, encoding, an aborted request): a fixed
    // message with its own status, never Express's default page or a stack.
    const status = (error as { status?: unknown }).status;
    if (typeof type === 'string' || (typeof status === 'number' && status >= 400 && status < 500)) {
      res
        .status(typeof status === 'number' && status >= 400 && status < 500 ? status : 400)
        .json({ error: 'the body could not be read', reason: 'invalid' });
      return;
    }
    warn(`Ingest: unexpected ${error instanceof Error ? error.name : typeof error} while reading a request`);
    res.status(500).json({ error: 'the request could not be handled', reason: 'error' });
    void next;
  };
  router.use(bodyErrors);
  return router;
}
