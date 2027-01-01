import {
  attachEntryArtifacts,
  attachStoryArtifact,
  entryArtifactIds,
  hasLiveArtifact,
  readArtifact,
  storyArtifactIds,
} from './artifactStore.js';
import { refuseFutureTime } from './futureTime.js';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import {
  STORY_INSERT_SQL,
  checkPrivateStoryRules,
  insertBreakingItem,
  insertCfpRoundupItem,
  insertEntry,
  insertEntrySources,
  insertMorningItem,
  prepareBreakingItem,
  prepareCfpDayNote,
  prepareCfpRoundupItem,
  prepareEntry,
  prepareMorningItem,
  prepareStory,
  readBreakingItem,
  readCfpDayNote,
  readCfpRoundupItem,
  readMorningItem,
  readStory,
  readStoryEntry,
  storyParams,
  writeCfpDayNote,
  type BreakingItemInput,
  type BreakingItemRecord,
  type CfpDayNoteRecord,
  type CfpRoundupItemInput,
  type CfpRoundupItemRecord,
  type EntryDraft,
  type EntrySourceRecord,
  type MorningItemInput,
  type MorningItemRecord,
  type Queryable,
  type StoryEntryInput,
  type StoryEntryRecord,
  type StoryInput,
  type StoryRecord,
} from './dashboardStore.js';
import { isHttpUrl } from './missingLinks.js';
import { panelModuleRefs } from './jsonShapes.js';
import {
  DashboardStoreError,
  asId,
  inTransaction,
  pgErrorCode,
  requiredPointer,
  requiredText,
  storeErrorFrom,
  STORY_LOCK_ORDER,
  type JsonObject,
} from './storeSupport.js';
import {
  prepareStoryDate,
  prepareStoryLink,
  prepareStoryPanel,
  prepareStorySource,
  prepareStoryTag,
  type StoryDateInput,
  type StoryDateRecord,
  type StoryLinkRecord,
  type StoryPanelInput,
  type StoryPanelRecord,
  type StorySourceInput,
  type StorySourceRecord,
  type StoryTagRecord,
} from './storyDetailStore.js';
import {
  entryPrecision,
  storyRole,
  storyStatus,
  type EntryPrecision,
  type StoryRole,
  type StoryStatus,
} from './vocabulary.js';
import { writerName, writerParams, type Writer, type WriterName } from './writer.js';

/**
 * Retry-safe writes for the ingest contract (NEWS-228). Every post carries its
 * own id, and each put runs in one transaction:
 *
 * - A story is created, or its own fields are replaced. Its nested rows are
 *   created or updated by their own ids, and nothing is deleted by leaving it
 *   out. Its role and hub cannot change.
 * - Entries, Breaking items, CFP items and Morning items are fixed once
 *   written: the same id with the same content changes nothing, and with
 *   different content it is a conflict.
 * - A CFP footer note is keyed by its day, and a new note replaces the old.
 * - An entry or Breaking item locks its story row, then applies the private-story
 *   check, in the same transaction as the write (NEWS-278).
 *
 * Every put records its writer (NEWS-263) on each row it writes or changes.
 * A row that a post leaves as it was keeps the writer it had, so the same
 * fixed item posted again by another agent is `unchanged` and keeps its
 * first writer. A story keeps its creator; its last writer moves whenever a
 * post changes it or one of its nested rows.
 */

/** What the admin can set on the site that an agent's re-post then leaves alone (NEWS-522). */
/** The agent that checks the stories made on the site (docs/RUNBOOK.md, the Claude runner). */
export const SITE_STORY_AGENT = 'Claude runner';

export const KEPT_FIELDS = ['title', 'categories', 'cadence'] as const;
export type KeptField = (typeof KEPT_FIELDS)[number];

export type PutOutcome = 'created' | 'updated' | 'unchanged';
/**
 * `ownerKept` (NEWS-452): the admin set who can see this story, so an agent's
 * re-post that would set, change or clear its owner kept the admin's owner.
 * `fieldsKept` (NEWS-522): what the post would have changed of the fields the admin set.
 */
export type PutResult = { outcome: PutOutcome; id: string; ownerKept?: true; fieldsKept?: KeptField[] };

type Nested<T> = Omit<T, 'storyId' | 'id'> & { id: string };

export type StoryPost = Omit<StoryInput, 'hubId'> & {
  id: string;
  hubId?: string | null;
  sources?: Array<Nested<StorySourceInput>>;
  tags?: Array<{ slug: string; name: string }>;
  categoryIds?: string[];
  dates?: Array<Nested<StoryDateInput>>;
  panels?: Array<Nested<StoryPanelInput>>;
  links?: Array<{ toStoryId: string; note: string }>;
  /** Artifacts attached to the story itself (NEWS-515). One left out stays attached. */
  artifactIds?: string[];
  /**
   * The site's Edit details (NEWS-343): `categoryIds` is the whole list, and a category
   * left out is taken off the story. An agent post only adds categories.
   */
  replaceCategories?: boolean;
  /** The site's Edit details (NEWS-343): a removed story is refused, checked under the row lock. */
  refuseRemoved?: boolean;
};

export type EntryPost = StoryEntryInput & {
  id: string;
  tags?: Array<{ slug: string; name: string }>;
  /** Artifacts behind the entry, in the order shown (NEWS-515). Fixed with the entry. */
  artifactIds?: string[];
};

const UNIQUE_VIOLATION = '23505';

/** A changed nested row takes the post's writer; an unchanged one keeps its own. */
const WRITER_FROM_EXCLUDED =
  'written_by_agent_id = EXCLUDED.written_by_agent_id, written_by_user_id = EXCLUDED.written_by_user_id';

type WriterValues = [string | null, string | null];

type StoryOwner = {
  /** NEWS-522: the admin's unpublished story, which an agent is recorded as creating. */
  draft: boolean;
  owner_user_id: string | null;
  created_by_agent_id: string | null;
  created_by_user_id: string | null;
};

type StoryGuardRow = StoryOwner & {
  role: string;
  hub_id: string | null;
  removed_at: Date | null;
  visibility_set_at: Date | null;
  title: string;
  cadence: string | null;
  next_check_at: Date | null;
  draft: boolean;
  admin_kept: string[];
};

const STORY_GUARD_SQL =
  `SELECT role, hub_id, owner_user_id, created_by_agent_id, created_by_user_id, removed_at, visibility_set_at,
          title, cadence, next_check_at, draft, admin_kept
     FROM stories WHERE id = $1`;

function createdBy(row: StoryOwner, writer: Writer): boolean {
  const [agentId, userId] = writerParams(writer);
  return agentId !== null ? row.created_by_agent_id === agentId : row.created_by_user_id === userId;
}

/**
 * A private story belongs to the agent that created it (NEWS-263): any other
 * writer is refused. A story with no creator (written before agents and not
 * claimed) has no one it belongs to, so a private one is refused for all.
 * A draft (NEWS-522) is also open to the admin who made it, its owner.
 */
function privateToAnother(row: StoryOwner, writer: Writer): boolean {
  if (row.draft && 'userId' in writer && row.owner_user_id === writer.userId) return false;
  return row.owner_user_id !== null && !createdBy(row, writer);
}

function missingStory(storyId: string): DashboardStoreError {
  return new DashboardStoreError(`storyId ${storyId} does not exist`, { reason: 'missing' });
}

function refuseIfPrivate(row: StoryGuardRow | undefined, storyId: string, writer: Writer): void {
  if (row !== undefined && privateToAnother(row, writer)) throw missingStory(storyId);
}

/** A new entry or Breaking item on a story this caller can see, after it was removed. */
function refuseIfRemoved(row: StoryGuardRow | undefined, storyId: string): void {
  if (row?.removed_at != null) throw new DashboardStoreError(`storyId ${storyId} is removed`);
}

/**
 * A new branch or story link must not point at a removed story (NEWS-335). A
 * private story this caller cannot see is left to answer as a live one does.
 * This is a plain read, after the write that points at the story: that row's
 * foreign key holds FOR KEY SHARE (a branch's hub is also locked FOR SHARE by
 * checkPrivateStoryRules), which softRemove's FOR UPDATE waits for, and a
 * removal already under way made the write wait for its commit.
 */
async function refuseNewPointerAtRemoved(
  client: PoolClient,
  targetId: string,
  writer: Writer,
  what: 'hubId' | 'link to',
): Promise<void> {
  const row = (await client.query<StoryGuardRow>(STORY_GUARD_SQL, [targetId])).rows[0];
  if (row?.removed_at != null && !privateToAnother(row, writer)) {
    throw new DashboardStoreError(`${what} ${targetId} is removed`);
  }
}

/**
 * The correction rules, before insert, so a check or unique violation is not
 * what the caller sees. The target row is locked: a second correction of it
 * waits, then finds the first. A removed target is allowed. A target that is
 * itself a correction is not, even after that correction is removed.
 */
async function assertCanCorrect(
  client: PoolClient,
  entryId: string,
  storyId: string,
  corrects: string,
  writer: Writer,
): Promise<void> {
  if (corrects === entryId) {
    throw new DashboardStoreError(`corrects ${corrects} is this entry`);
  }
  const found = await client.query<StoryOwner & { story_id: string; corrects: string | null }>(
    `SELECT e.story_id, e.corrects, s.draft, s.owner_user_id, s.created_by_agent_id, s.created_by_user_id
       FROM story_entries e
       JOIN stories s ON s.id = e.story_id
      WHERE e.id = $1
      FOR UPDATE OF e`,
    [corrects],
  );
  const target = found.rows[0];
  if (target === undefined || privateToAnother(target, writer)) {
    throw new DashboardStoreError(`corrects ${corrects} does not exist`, { reason: 'missing' });
  }
  if (target.story_id !== storyId) {
    throw new DashboardStoreError(`corrects ${corrects} belongs to another story`);
  }
  if (target.corrects !== null) {
    throw new DashboardStoreError(`corrects ${corrects} is a correction`);
  }
  const live = await client.query(
    `SELECT 1 FROM story_entries WHERE corrects = $1 AND removed_at IS NULL`,
    [corrects],
  );
  if ((live.rowCount ?? 0) > 0) {
    throw new DashboardStoreError(`corrects ${corrects} is already corrected`);
  }
}

/** The first key of the advisory lock posts take. The two-key form is apart from the one-key locks. */
const STORY_POST_LOCKS = 540;

/**
 * Posts of one story id take turns (NEWS-540). A second first post would
 * otherwise list its rows before the first one's story exists, take the hub, and
 * then wait for the branch, which is out of order beside a reassign.
 *
 * The post takes this lock once, before it locks any story row, and no other
 * writer takes it, so no circle of waits can pass through it. Two ids with the
 * same hash only wait for each other a little longer.
 *
 * Returns whether the story was not stored yet when the post asked for its turn.
 */
async function takeTurnForStory(client: PoolClient, id: string): Promise<boolean> {
  const before = await client.query('SELECT 1 FROM stories WHERE id = $1', [id]);
  await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [STORY_POST_LOCKS, id]);
  return before.rowCount === 0;
}

/**
 * Lock the story rows a post will need, before it writes (NEWS-329), so two
 * posts whose stories link each other cannot deadlock. Every writer that holds
 * more than one story takes them in STORY_LOCK_ORDER. A stored story's role
 * never changes, so the order holds between the read and the locks.
 *
 * Each row gets the strongest lock any later step takes on it, so none is
 * upgraded: the post's own story FOR UPDATE, its hub FOR SHARE
 * (checkPrivateStoryRules), and the target of a new link FOR KEY SHARE (the
 * foreign key). A link already stored is not checked again and takes nothing;
 * links are never deleted, so it is still there when the post writes it. A row
 * that does not exist is skipped, and no lock refuses anything: the checks that
 * follow answer for it. The post has already had its turn for this id
 * (takeTurnForStory), so no other post can add its story between the list and the
 * locks.
 */
async function lockStoriesInOrder(
  client: PoolClient,
  id: string,
  hubId: string | null,
  linkTargets: string[],
): Promise<void> {
  const rows = await client.query<{ id: string }>(
    `SELECT s.id FROM stories s
      WHERE s.id = $1 OR s.id = $2
         OR (s.id = ANY($3::text[])
             AND NOT EXISTS (SELECT 1 FROM story_links l WHERE l.from_story_id = $1 AND l.to_story_id = s.id))
      ORDER BY ${STORY_LOCK_ORDER}`,
    [id, hubId, linkTargets],
  );
  // One statement per row: the strengths differ, and they are taken in this order.
  for (const row of rows.rows) {
    const strength = row.id === id ? 'UPDATE' : row.id === hubId ? 'SHARE' : 'KEY SHARE';
    await client.query(`SELECT 1 FROM stories WHERE id = $1 FOR ${strength}`, [row.id]);
  }
}

/**
 * Lock the story, then apply the private-story rules (NEWS-278).
 *
 * An entry or Breaking write takes FOR SHARE on that one story as its first
 * lock and never upgrades it. FOR SHARE does not conflict with FOR SHARE, so
 * two item writes do not wait on each other. It does conflict with the FOR
 * UPDATE that putStory takes on its own story, so one of those waits; an item
 * write never locks a second story, so the two cannot cycle. A batch runs each
 * item in its own transaction. A row that is not there yet locks nothing; the
 * insert's foreign key then holds FOR KEY SHARE, which blocks putStory's FOR
 * UPDATE, and recheckStoryVisible reads that stable row without taking a new
 * lock.
 */
async function lockStoryForShare(
  client: PoolClient,
  storyId: string,
  writer: Writer,
): Promise<StoryGuardRow | undefined> {
  const row = (await client.query<StoryGuardRow>(`${STORY_GUARD_SQL} FOR SHARE`, [storyId])).rows[0];
  refuseIfPrivate(row, storyId, writer);
  return row;
}

/**
 * Read the story again after the insert. A plain read, not FOR SHARE: the
 * insert already holds the foreign key's FOR KEY SHARE, and upgrading that to
 * FOR SHARE deadlocks with a putStory that is waiting to take FOR UPDATE.
 */
async function recheckStoryVisible(client: PoolClient, storyId: string, writer: Writer): Promise<void> {
  const row = (await client.query<StoryGuardRow>(STORY_GUARD_SQL, [storyId])).rows[0];
  refuseIfPrivate(row, storyId, writer);
}

function conflict(message: string): DashboardStoreError {
  return new DashboardStoreError(message, { reason: 'conflict' });
}

function noRepeats(ids: string[], what: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new DashboardStoreError(`${what} ${id} is listed twice`);
    seen.add(id);
  }
}

/** Refuse nested ids that already belong to another story. */
async function ownNestedIds(
  client: PoolClient,
  table: 'story_sources' | 'story_dates' | 'story_panels',
  storyId: string,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const taken = await client.query<{ id: string }>(
    `SELECT id FROM ${table} WHERE id = ANY($1::text[]) AND story_id <> $2 ORDER BY id LIMIT 1`,
    [ids, storyId],
  );
  const first = taken.rows[0];
  if (first) throw conflict(`${first.id} belongs to another story`);
}

/** Rows a statement wrote; 0 when an upsert found the row already the same. */
async function changed(client: PoolClient, sql: string, params: unknown[]): Promise<number> {
  return (await client.query(sql, params)).rowCount ?? 0;
}

const STORY_UPDATABLE = [
  'title',
  'status',
  'now_summary',
  'now_updated_at',
  'cadence',
  'last_checked_at',
  'next_check_at',
  'unchanged_note',
  'earlier_summary',
  'sources_note',
  'thread_url',
  'owner_user_id',
] as const;

const STORY_UPSERT_SQL = `${STORY_INSERT_SQL}
  ON CONFLICT (id) DO UPDATE SET ${STORY_UPDATABLE.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}
  WHERE (${STORY_UPDATABLE.map((c) => `stories.${c}`).join(', ')})
    IS DISTINCT FROM (${STORY_UPDATABLE.map((c) => `EXCLUDED.${c}`).join(', ')})
  RETURNING (xmax = 0) AS inserted`;

export async function putStory(pool: Pool, writer: Writer, post: StoryPost): Promise<PutResult> {
  const id = asId(post.id, 'id');
  let record = prepareStory({ ...post, id, hubId: post.hubId ?? null });
  const sources = (post.sources ?? []).map((source) =>
    prepareStorySource({ ...source, id: asId(source.id, 'source id'), storyId: id }),
  );
  const dates = (post.dates ?? []).map((date) =>
    prepareStoryDate({ ...date, id: asId(date.id, 'date id'), storyId: id }),
  );
  const panels = (post.panels ?? []).map((panel) =>
    prepareStoryPanel({ ...panel, id: asId(panel.id, 'panel id'), storyId: id }),
  );
  const tags = (post.tags ?? []).map((tag) => prepareStoryTag({ ...tag, storyId: id }));
  let categoryIds = (post.categoryIds ?? []).map((categoryId) =>
    requiredText(categoryId, 'category id'),
  );
  const links = (post.links ?? []).map((link) =>
    prepareStoryLink({ fromStoryId: id, toStoryId: link.toStoryId, note: link.note }),
  );
  noRepeats(sources.map((row) => row.id), 'source');
  noRepeats(dates.map((row) => row.id), 'date');
  noRepeats(panels.map((row) => row.id), 'panel');
  if (panels.filter((row) => row.payload.lead === true).length > 1) {
    throw new DashboardStoreError('panels: only one panel in a post can be the lead');
  }
  noRepeats(tags.map((row) => row.slug), 'tag');
  noRepeats(categoryIds, 'category');
  noRepeats(links.map((row) => row.toStoryId), 'link to');
  const artifactIds = (post.artifactIds ?? []).map((artifactId) => requiredPointer(artifactId, 'artifactId'));
  noRepeats(artifactIds, 'artifactId');

  try {
    return await inTransaction(pool, async (client) => {
      const firstPost = await takeTurnForStory(client, id);
      await lockStoriesInOrder(client, id, record.hubId, links.map((link) => link.toStoryId));
      // Read after the locks; the row is already held, when there is one.
      const existing = await client.query<StoryGuardRow>(`${STORY_GUARD_SQL} FOR UPDATE`, [id]);
      const found = existing.rows[0];
      // A first post that met another writer's first post of this id is not read as
      // a re-post of it: it is told to retry, below the upsert.
      const before = firstPost && found && !createdBy(found, writer) ? undefined : found;
      // Another agent's private story: the id is taken, and nothing else is said about it.
      if (before && privateToAnother(before, writer)) throw conflict(`story id ${id} is taken`);
      if (before && post.refuseRemoved === true) refuseIfRemoved(before, id);
      if (before && (before.role !== record.role || before.hub_id !== record.hubId)) {
        throw conflict("a story's role and hub cannot change");
      }
      // The admin's choice of who can see a story sticks (NEWS-452): once the admin
      // has set it, an agent's re-post keeps that owner and is accepted for the rest.
      let ownerKept = false;
      if (
        before &&
        before.visibility_set_at !== null &&
        'agentId' in writer &&
        before.owner_user_id !== record.ownerUserId
      ) {
        record = { ...record, ownerUserId: before.owner_user_id };
        ownerKept = true;
      }
      const fieldsKept: KeptField[] = [];
      if (before && 'agentId' in writer) {
        // What the admin set on the site stays (NEWS-522); the rest of the post is taken.
        if (before.admin_kept.includes('title') && before.title !== record.title) {
          record = { ...record, title: before.title };
          fieldsKept.push('title');
        }
        if (before.admin_kept.includes('cadence')) {
          if (before.cadence !== record.cadence) fieldsKept.push('cadence');
          // Kept at "no checks": the post can't schedule one either. Kept at a schedule: a post with
          // no next check, from an agent that had none to give, doesn't end the checks.
          const posted = record.nextCheckAt ?? (record.status === 'closed' ? null : (before.next_check_at?.toISOString() ?? null));
          record = { ...record, cadence: before.cadence, nextCheckAt: before.cadence === null ? null : posted };
        }
        if (before.admin_kept.includes('categories')) {
          const stored = await client.query<{ category_id: string }>(
            'SELECT category_id FROM story_categories WHERE story_id = $1',
            [id],
          );
          const has = new Set(stored.rows.map((row) => row.category_id));
          if (categoryIds.some((categoryId) => !has.has(categoryId))) fieldsKept.push('categories');
          categoryIds = [];
        }
        // A draft's checks start when it is published.
        if (before.draft) record = { ...record, nextCheckAt: null };
      }
      // Who can see a story is its creator's call: another agent may re-post a shared story,
      // but not make it private, move it to another owner, or share it.
      if (before && before.owner_user_id !== record.ownerUserId && !createdBy(before, writer)) {
        throw conflict("only the story's creator can change who can see it");
      }
      await checkPrivateStoryRules(client, record);
      const story = await client.query<{ inserted: boolean }>(STORY_UPSERT_SQL, storyParams(record, writer));
      let writes = story.rowCount ?? 0;
      // NEWS-493: a private story carries no featured mark, so sharing it again later
      // does not put it back on the landing page. Not counted as the writer's change.
      if (record.ownerUserId !== null) {
        await client.query('UPDATE stories SET featured_at = NULL WHERE id = $1 AND featured_at IS NOT NULL', [id]);
      }
      const created = story.rows[0]?.inserted === true;
      if (!created) {
        // A re-post, or a first post that met another writer's: check the role and
        // hub against what is stored.
        const stored = await client.query<StoryGuardRow>(STORY_GUARD_SQL, [id]);
        const row = stored.rows[0];
        // Our update has already landed on that row, so its owner can no longer be
        // compared: refuse when another writer created it, and the retry is checked
        // against the stored row like any re-post.
        if (before === undefined && row && !createdBy(row, writer)) {
          throw conflict(`story id ${id} was just created by another writer; retry`);
        }
        if (row && (row.role !== record.role || row.hub_id !== record.hubId)) {
          throw conflict("a story's role and hub cannot change");
        }
      }

      if (created && record.hubId !== null) {
        await refuseNewPointerAtRemoved(client, record.hubId, writer, 'hubId');
      }

      const nested = [
        ['story_sources', sources.map((row) => row.id)],
        ['story_dates', dates.map((row) => row.id)],
        ['story_panels', panels.map((row) => row.id)],
      ] as const;
      for (const [table, ids] of nested) await ownNestedIds(client, table, id, ids);
      const by = writerParams(writer);
      for (const source of sources) writes += await upsertSource(client, source, by);
      for (const date of dates) writes += await upsertDate(client, date, by);
      await checkPanelRefs(client, id, panels);
      for (const panel of panels) writes += await upsertPanel(client, panel, by);
      const newLead = panels.find((row) => row.payload.lead === true);
      if (newLead) writes += await clearOtherLeads(client, id, newLead.id);
      // The upserts only touch rows of this story; a row another story wrote
      // in the meantime is caught here.
      for (const [table, ids] of nested) await ownNestedIds(client, table, id, ids);
      for (const tag of tags) {
        writes += await changed(
          client,
          `INSERT INTO story_tags (id, story_id, slug, name, written_by_agent_id, written_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (story_id, slug) DO UPDATE SET name = EXCLUDED.name,
             ${WRITER_FROM_EXCLUDED}
           WHERE story_tags.name IS DISTINCT FROM EXCLUDED.name`,
          [tag.id, tag.storyId, tag.slug, tag.name, ...by],
        );
      }
      for (const categoryId of categoryIds) {
        // A post has no length limit on a category id, as a stored category may be longer than
        // ID_MAX, so one too long to be a category is only refused here, by the index (NEWS-505).
        writes += await changed(
          client,
          `INSERT INTO story_categories (story_id, category_id, written_by_agent_id, written_by_user_id)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [id, categoryId, ...by],
        ).catch((error: unknown) => {
          throw storeErrorFrom(error, 'categoryIds holds an id too long to store');
        });
      }
      if (post.replaceCategories === true && !(before && 'agentId' in writer && before.admin_kept.includes('categories'))) {
        writes += await changed(
          client,
          'DELETE FROM story_categories WHERE story_id = $1 AND NOT (category_id = ANY($2::text[]))',
          [id, categoryIds],
        );
      }
      for (const link of links) {
        const written = await client.query<{ inserted: boolean }>(
          `INSERT INTO story_links (from_story_id, to_story_id, note, written_by_agent_id, written_by_user_id)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (from_story_id, to_story_id) DO UPDATE SET note = EXCLUDED.note,
             ${WRITER_FROM_EXCLUDED}
           WHERE story_links.note IS DISTINCT FROM EXCLUDED.note
           RETURNING (xmax = 0) AS inserted`,
          [link.fromStoryId, link.toStoryId, link.note, ...by],
        );
        if (written.rows[0]?.inserted === true) {
          await refuseNewPointerAtRemoved(client, link.toStoryId, writer, 'link to');
        }
        writes += written.rowCount ?? 0;
      }
      for (const artifactId of artifactIds) {
        writes += await attachStoryArtifact(client, id, artifactId, writer);
      }
      if (!created && writes > 0) {
        const stored = (await client.query<StoryGuardRow>(STORY_GUARD_SQL, [id])).rows[0];
        if (stored && stored.created_by_agent_id === null && stored.created_by_user_id === null) {
          // Written before agents and not claimed: nothing is changed until the operator claims it.
          throw conflict(
            `story ${id} was written before agents and is not claimed; the operator claims it with npm run agents`,
          );
        }
        // The story or one of its nested rows changed: this writer is its last writer.
        await client.query(
          'UPDATE stories SET written_by_agent_id = $2, written_by_user_id = $3 WHERE id = $1',
          [id, ...by],
        );
      }
      const outcome: PutOutcome = created ? 'created' : writes > 0 ? 'updated' : 'unchanged';
      return {
        id,
        outcome,
        ...(ownerKept ? { ownerKept: true as const } : {}),
        ...(fieldsKept.length > 0 ? { fieldsKept } : {}),
      };
    });
  } catch (error) {
    throw storeErrorFrom(error);
  }
}

async function upsertSource(client: PoolClient, row: StorySourceRecord, by: WriterValues): Promise<number> {
  return changed(
    client,
    `INSERT INTO story_sources
       (id, story_id, outlet, title, url, published_on, via, group_label, note, written_by_agent_id, written_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (id) DO UPDATE SET outlet = EXCLUDED.outlet, title = EXCLUDED.title,
       url = EXCLUDED.url, published_on = EXCLUDED.published_on, via = EXCLUDED.via,
       group_label = EXCLUDED.group_label, note = EXCLUDED.note, ${WRITER_FROM_EXCLUDED}
     WHERE story_sources.story_id = EXCLUDED.story_id
       AND (story_sources.outlet, story_sources.title, story_sources.url, story_sources.published_on,
            story_sources.via, story_sources.group_label, story_sources.note)
       IS DISTINCT FROM (EXCLUDED.outlet, EXCLUDED.title, EXCLUDED.url, EXCLUDED.published_on,
            EXCLUDED.via, EXCLUDED.group_label, EXCLUDED.note)`,
    [row.id, row.storyId, row.outlet, row.title, row.url, row.publishedOn, row.via, row.groupLabel, row.note, ...by],
  );
}

async function upsertDate(client: PoolClient, row: StoryDateRecord, by: WriterValues): Promise<number> {
  return changed(
    client,
    `INSERT INTO story_dates (id, story_id, starts_on, ends_on, label, written_by_agent_id, written_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO UPDATE SET starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
       label = EXCLUDED.label, ${WRITER_FROM_EXCLUDED}
     WHERE story_dates.story_id = EXCLUDED.story_id
       AND (story_dates.starts_on, story_dates.ends_on, story_dates.label)
       IS DISTINCT FROM (EXCLUDED.starts_on, EXCLUDED.ends_on, EXCLUDED.label)`,
    [row.id, row.storyId, row.startsOn, row.endsOn, row.label, ...by],
  );
}

/**
 * A fronts row's branchId must be a branch of this story, and a claims row's entryId or a brief's cited entry
 * an unremoved entry of it (NEWS-454). Rows already stored are not re-checked: this
 * runs on what a post sends.
 */
async function checkPanelRefs(client: PoolClient, storyId: string, panels: StoryPanelRecord[]): Promise<void> {
  for (const panel of panels) {
    const { branchIds, entryIds } = panelModuleRefs(panel.kind, panel.payload);
    for (const branchId of branchIds) {
      const found = await client.query(
        `SELECT 1 FROM stories WHERE id = $1 AND role = 'branch' AND hub_id = $2 AND removed_at IS NULL`,
        [branchId, storyId],
      );
      if (found.rowCount === 0) {
        throw new DashboardStoreError(`fronts payload: branchId ${branchId} is not an unremoved branch of this story`);
      }
    }
    for (const entryId of entryIds) {
      const found = await client.query(
        'SELECT 1 FROM story_entries WHERE id = $1 AND story_id = $2 AND removed_at IS NULL',
        [entryId, storyId],
      );
      if (found.rowCount === 0) {
        throw new DashboardStoreError(`${panel.kind} payload: entryId ${entryId} is not an entry of this story`);
      }
    }
  }
}

async function upsertPanel(client: PoolClient, row: StoryPanelRecord, by: WriterValues): Promise<number> {
  return changed(
    client,
    `INSERT INTO story_panels (id, story_id, kind, title, payload, sort, written_by_agent_id, written_by_user_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
     ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title,
       payload = EXCLUDED.payload, sort = EXCLUDED.sort, ${WRITER_FROM_EXCLUDED}
     WHERE story_panels.story_id = EXCLUDED.story_id
       AND (story_panels.kind, story_panels.title, story_panels.payload, story_panels.sort)
       IS DISTINCT FROM (EXCLUDED.kind, EXCLUDED.title, EXCLUDED.payload, EXCLUDED.sort)`,
    [row.id, row.storyId, row.kind, row.title, JSON.stringify(row.payload), row.sort, ...by],
  );
}

/**
 * A story has one lead panel: a post that names a new lead clears `lead` on every
 * other stored panel of the story, including panels the post leaves out (NEWS-454).
 */
async function clearOtherLeads(client: PoolClient, storyId: string, leadId: string): Promise<number> {
  // The writer stamp stays on those panels: this post did not write them.
  return changed(
    client,
    `UPDATE story_panels SET payload = payload - 'lead'
     WHERE story_id = $1 AND id <> $2 AND payload->'lead' = 'true'::jsonb`,
    [storyId, leadId],
  );
}

/**
 * Write a fixed item once. An item already stored under the id is compared:
 * the same is `unchanged`, anything else is a conflict. Two posts racing on
 * the same id end the same way: the loser's insert hits the key, and it
 * compares against the winner's row.
 */
async function putFixed<T>(
  pool: Pool,
  id: string,
  read: (db: Queryable) => Promise<T | null>,
  same: (stored: T) => boolean,
  write: (client: PoolClient) => Promise<void>,
  what: string,
  beforeWrite?: (client: PoolClient) => Promise<void>,
  /** The one change a stored item may take: true when it was made, false when it does not apply. */
  amend?: (client: PoolClient, stored: T) => Promise<boolean>,
): Promise<PutResult> {
  const settle = (stored: T): PutResult => {
    if (same(stored)) return { id, outcome: 'unchanged' };
    throw conflict(`${what} ${id} is already stored with different content`);
  };
  try {
    return await inTransaction(pool, async (client) => {
      if (beforeWrite) await beforeWrite(client);
      const stored = await read(client);
      if (stored !== null) {
        if (!amend) return settle(stored);
        if (await amend(client, stored)) return { id, outcome: 'updated' as const };
        // A racing post may have made the same change while this one waited: compare with what is stored now.
        return settle((await read(client)) ?? stored);
      }
      await write(client);
      return { id, outcome: 'created' as const };
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) {
      const stored = await read(pool);
      if (stored !== null) return settle(stored);
    }
    throw storeErrorFrom(error);
  }
}

/** Everything an entry says but its sources: its fields and its tags. */
function sameEntryText(draft: EntryDraft, slugs: string[], stored: StoryEntryRecord, storedSlugs: string[]): boolean {
  const { sources: _sources, id: _id, ...fields } = draft;
  const { sources: _storedSources, id: _storedId, ...storedFields } = stored;
  return isDeepStrictEqual(fields, storedFields) && isDeepStrictEqual([...slugs].sort(), [...storedSlugs].sort());
}

function sameEntry(draft: EntryDraft, slugs: string[], stored: StoryEntryRecord, storedSlugs: string[]): boolean {
  if (!sameEntryText(draft, slugs, stored, storedSlugs)) return false;
  const { sources } = draft;
  const { sources: storedSources } = stored;
  if (sources.length !== storedSources.length) return false;
  return sources.every((source, i) => {
    const kept = storedSources[i];
    return (
      kept !== undefined &&
      kept.sourceId === source.sourceId &&
      (source.url === null || source.url === kept.url) &&
      (source.label === null || source.label === kept.label)
    );
  });
}

/**
 * True when each stored citation is still there, as one of its own in the new list: the same
 * outlet, and the same story source when it names one. A story source renamed since is still the
 * same one, unless the post gives the citation another name itself.
 */
function keepsEverySource(stored: EntrySourceRecord[], next: EntrySourceRecord[], sent: EntryDraft['sources']): boolean {
  const left = next.map((source, i) => ({ ...source, named: sent[i]?.label != null }));
  // Those that name a story source go first, so a plain one cannot take their match.
  const byStrictest = [...stored].sort((a, b) => Number(a.sourceId === null) - Number(b.sourceId === null));
  return byStrictest.every((kept) => {
    const at = left.findIndex((s) =>
      kept.sourceId === null ? s.label === kept.label : s.sourceId === kept.sourceId && (s.label === kept.label || !s.named),
    );
    if (at === -1) return false;
    left.splice(at, 1);
    return true;
  });
}

/**
 * Give links to a stored entry that has none (NEWS-547), the one change an entry takes
 * after it is stored. An agent sends the entry again with nothing else changed. False,
 * with nothing written, when the entry has a link already, or was removed, or the new
 * sources have no link or leave out a source the entry names. The entry keeps its
 * writer and the time it arrived.
 */
async function fillEntryLinks(client: PoolClient, draft: EntryDraft): Promise<boolean> {
  if (draft.sources.length === 0) return false;
  // One filler at a time: the second one finds the first one's links.
  const live = await client.query('SELECT 1 FROM story_entries WHERE id = $1 AND removed_at IS NULL FOR UPDATE', [draft.id]);
  if (live.rowCount === 0) return false;
  const current = await readStoryEntry(client, draft.id);
  if (current === null || current.sources.some((source) => isHttpUrl(source.url))) return false;
  await client.query('SAVEPOINT entry_links');
  await client.query('DELETE FROM story_entry_sources WHERE entry_id = $1', [draft.id]);
  const written = await insertEntrySources(client, draft);
  if (written.some((source) => isHttpUrl(source.url)) && keepsEverySource(current.sources, written, draft.sources)) return true;
  await client.query('ROLLBACK TO SAVEPOINT entry_links');
  return false;
}

/** The unremoved entry that corrects this one, if there is one. Not a column. */
async function liveCorrectedBy(db: Queryable, entryId: string): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM story_entries WHERE corrects = $1 AND removed_at IS NULL`,
    [entryId],
  );
  return result.rows[0]?.id ?? null;
}

async function entryTagSlugs(db: Queryable, entryId: string): Promise<string[]> {
  const result = await db.query<{ slug: string }>(
    `SELECT t.slug FROM entry_tags et JOIN story_tags t ON t.id = et.tag_id
     WHERE et.entry_id = $1 ORDER BY t.slug`,
    [entryId],
  );
  return result.rows.map((row) => row.slug);
}

export async function putEntry(
  pool: Pool,
  writer: Writer,
  post: EntryPost,
  now: Date = new Date(),
): Promise<PutResult> {
  const id = asId(post.id, 'id');
  const draft = prepareEntry({ ...post, id });
  const tags = (post.tags ?? []).map((tag) => prepareStoryTag({ ...tag, storyId: draft.storyId }));
  noRepeats(tags.map((tag) => tag.slug), 'tag');
  const slugs = tags.map((tag) => tag.slug);
  const artifactIds = (post.artifactIds ?? []).map((artifactId) => requiredPointer(artifactId, 'artifactId'));
  noRepeats(artifactIds, 'artifactId');
  let storedSlugs: string[] = [];
  let storedArtifactIds: string[] = [];
  let guarded: StoryGuardRow | undefined;
  return putFixed(
    pool,
    id,
    async (db) => {
      const stored = await readStoryEntry(db, id);
      if (stored !== null) {
        storedSlugs = await entryTagSlugs(db, id);
        storedArtifactIds = await entryArtifactIds(db, id);
      }
      return stored;
    },
    (stored) => sameEntry(draft, slugs, stored, storedSlugs) && isDeepStrictEqual(artifactIds, storedArtifactIds),
    async (client) => {
      refuseFutureTime(draft.occurredAt, draft.precision, now);
      refuseIfRemoved(guarded, draft.storyId);
      if (draft.corrects !== null) {
        await assertCanCorrect(client, id, draft.storyId, draft.corrects, writer);
      }
      await insertEntry(client, draft, writer);
      for (const tag of tags) await tagEntry(client, id, tag, writer);
      await attachEntryArtifacts(client, id, artifactIds);
      await recheckStoryVisible(client, draft.storyId, writer);
    },
    'entry',
    async (client) => {
      guarded = await lockStoryForShare(client, draft.storyId, writer);
    },
    async (client, stored) => {
      if (!('agentId' in writer) || guarded?.removed_at != null) return false;
      if (stored.sources.some((source) => isHttpUrl(source.url))) return false;
      if (!sameEntryText(draft, slugs, stored, storedSlugs) || !isDeepStrictEqual(artifactIds, storedArtifactIds)) return false;
      // An entry with a record to rest on is not missing its link. A removed one is nothing to rest on.
      if (await hasLiveArtifact(client, id)) return false;
      return fillEntryLinks(client, draft);
    },
  );
}

/** Tag an entry, creating the tag on its story when the slug is new. A known slug keeps its name. */
async function tagEntry(client: PoolClient, entryId: string, tag: StoryTagRecord, writer: Writer): Promise<void> {
  await client.query(
    `INSERT INTO story_tags (id, story_id, slug, name, written_by_agent_id, written_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (story_id, slug) DO NOTHING`,
    [tag.id, tag.storyId, tag.slug, tag.name, ...writerParams(writer)],
  );
  await client.query(
    `INSERT INTO entry_tags (entry_id, tag_id)
     SELECT $1, id FROM story_tags WHERE story_id = $2 AND slug = $3
     ON CONFLICT DO NOTHING`,
    [entryId, tag.storyId, tag.slug],
  );
}

export async function putMorningItem(
  pool: Pool,
  writer: Writer,
  post: MorningItemInput & { id: string },
): Promise<PutResult> {
  const record = prepareMorningItem({ ...post, id: asId(post.id, 'id') });
  return putFixed<MorningItemRecord>(
    pool,
    record.id,
    (db) => readMorningItem(db, record.id),
    (stored) => isDeepStrictEqual(stored, record),
    (client) => insertMorningItem(client, record, writer),
    'Morning item',
  );
}

export async function putCfpItem(
  pool: Pool,
  writer: Writer,
  post: CfpRoundupItemInput & { id: string },
): Promise<PutResult> {
  const record = prepareCfpRoundupItem({ ...post, id: asId(post.id, 'id') });
  const storyId = record.storyId;
  let guarded: StoryGuardRow | undefined;
  // Like a Breaking item (NEWS-442): the story is locked, a private story of
  // another agent answers as missing, and a new item on a removed story is refused.
  return putFixed<CfpRoundupItemRecord>(
    pool,
    record.id,
    (db) => readCfpRoundupItem(db, record.id),
    (stored) => isDeepStrictEqual(stored, record),
    async (client) => {
      if (storyId !== null) refuseIfRemoved(guarded, storyId);
      await insertCfpRoundupItem(client, record, writer);
      if (storyId !== null) await recheckStoryVisible(client, storyId, writer);
    },
    'CFP item',
    storyId === null
      ? undefined
      : async (client) => {
          guarded = await lockStoryForShare(client, storyId, writer);
        },
  );
}

export async function putBreakingItem(
  pool: Pool,
  writer: Writer,
  post: BreakingItemInput & { id: string },
  now: Date = new Date(),
): Promise<PutResult> {
  const record = prepareBreakingItem({ ...post, id: asId(post.id, 'id') });
  const storyId = record.storyId;
  let guarded: StoryGuardRow | undefined;
  return putFixed<BreakingItemRecord>(
    pool,
    record.id,
    (db) => readBreakingItem(db, record.id),
    (stored) => isDeepStrictEqual(stored, record),
    async (client) => {
      refuseFutureTime(record.occurredAt, 'time', now);
      if (storyId !== null) refuseIfRemoved(guarded, storyId);
      await insertBreakingItem(client, record, writer);
      if (storyId !== null) await recheckStoryVisible(client, storyId, writer);
    },
    'Breaking item',
    storyId === null
      ? undefined
      : async (client) => {
          guarded = await lockStoryForShare(client, storyId, writer);
        },
  );
}

/** The CFP footer for one day. Its id is the day; a new note replaces the old. */
export async function putCfpDayNote(
  pool: Pool,
  writer: Writer,
  post: { day: string; stillWorking: string | null; dropped: string | null },
): Promise<PutResult> {
  const record = prepareCfpDayNote(post);
  try {
    return await inTransaction(pool, async (client) => {
      const before = await client.query('SELECT 1 FROM cfp_day_notes WHERE day = $1 FOR UPDATE', [record.day]);
      const wrote = await writeCfpDayNote(client, record, writer);
      const outcome: PutOutcome = before.rowCount === 0 ? 'created' : wrote ? 'updated' : 'unchanged';
      return { id: record.day, outcome };
    });
  } catch (error) {
    throw storeErrorFrom(error);
  }
}

/** A story as an agent sent it: its fields and every nested row it has. */
export type IngestedStory = StoryRecord & {
  sources: StorySourceRecord[];
  tags: Array<{ slug: string; name: string }>;
  categoryIds: string[];
  dates: StoryDateRecord[];
  panels: StoryPanelRecord[];
  links: StoryLinkRecord[];
  artifactIds: string[];
};

/** A stored `lead: true` in the payload reads back as the panel's own `lead` (NEWS-454). */
function panelWithLead(payload: JsonObject): { payload: JsonObject; lead?: true } {
  if (payload.lead !== true) return { payload };
  const { lead: _lead, ...rest } = payload;
  return { payload: rest, lead: true };
}

async function readIngestedStory(pool: Pool, id: string): Promise<IngestedStory | null> {
  const story = await readStory(pool, id);
  if (story === null) return null;
  const [sources, tags, categories, dates, panels, links] = await Promise.all([
    pool.query<{
      id: string;
      story_id: string;
      outlet: string;
      title: string | null;
      url: string | null;
      published_on: string | null;
      via: string | null;
      group_label: string | null;
      note: string | null;
    }>(
      `SELECT id, story_id, outlet, title, url, published_on::text AS published_on, via, group_label, note
       FROM story_sources WHERE story_id = $1 ORDER BY id`,
      [id],
    ),
    pool.query<{ slug: string; name: string }>(
      'SELECT slug, name FROM story_tags WHERE story_id = $1 ORDER BY slug',
      [id],
    ),
    pool.query<{ category_id: string }>(
      'SELECT category_id FROM story_categories WHERE story_id = $1 ORDER BY category_id',
      [id],
    ),
    pool.query<{ id: string; story_id: string; starts_on: string; ends_on: string | null; label: string }>(
      `SELECT id, story_id, starts_on::text AS starts_on, ends_on::text AS ends_on, label
       FROM story_dates WHERE story_id = $1 ORDER BY starts_on, id`,
      [id],
    ),
    pool.query<{ id: string; story_id: string; kind: string; title: string; payload: JsonObject; sort: number }>(
      'SELECT id, story_id, kind, title, payload, sort FROM story_panels WHERE story_id = $1 ORDER BY sort, id',
      [id],
    ),
    pool.query<{ to_story_id: string; note: string }>(
      'SELECT to_story_id, note FROM story_links WHERE from_story_id = $1 ORDER BY to_story_id',
      [id],
    ),
  ]);
  const artifactIds = await storyArtifactIds(pool, id);
  return {
    ...story,
    artifactIds,
    sources: sources.rows.map((row) => ({
      id: row.id,
      storyId: row.story_id,
      outlet: row.outlet,
      title: row.title,
      url: row.url,
      publishedOn: row.published_on,
      via: row.via,
      groupLabel: row.group_label,
      note: row.note,
    })),
    tags: tags.rows,
    categoryIds: categories.rows.map((row) => row.category_id),
    dates: dates.rows.map((row) => ({
      id: row.id,
      storyId: row.story_id,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      label: row.label,
    })),
    panels: panels.rows.map((row) => ({
      id: row.id,
      storyId: row.story_id,
      kind: row.kind,
      title: row.title,
      ...panelWithLead(row.payload),
      sort: row.sort,
    })),
    links: links.rows.map((row) => ({ fromStoryId: id, toStoryId: row.to_story_id, note: row.note })),
  };
}

export const INGEST_KINDS = ['story', 'entry', 'breaking', 'cfp_item', 'cfp_day_note', 'morning', 'artifact'] as const;
export type IngestKind = (typeof INGEST_KINDS)[number];

/** The agent asking for a read-back (NEWS-263). */
export type IngestReader = { agentId: string };

type WriterRow = { written_by_agent_id: string | null; written_by_user_id: string | null };

type RemovalRow = {
  removed_at: Date | null;
  removed_reason: string | null;
  removed_by_agent_id: string | null;
  removed_by_user_id: string | null;
};

/** Removal on a read-back. Not removed: all three null. Removed: all three set. */
type RemovalRead = {
  removedAt: string | null;
  removedReason: string | null;
  removedBy: WriterName;
};

type Attribution = RemovalRead & { writtenBy: WriterName };

const WRITTEN_KEYS = {
  story_entries: 'id',
  breaking_items: 'id',
  cfp_roundup_items: 'id',
  morning_items: 'id',
  cfp_day_notes: 'day',
  artifacts: 'id',
} as const;

function removalRead(at: Date | null, reason: string | null, by: WriterName | undefined): RemovalRead {
  return {
    removedAt: at === null ? null : at.toISOString(),
    removedReason: reason,
    removedBy: by ?? null,
  };
}

/**
 * Who wrote the row, and who removed it, from one read of the row and one
 * `writerName` call. No second query against `agents`.
 */
async function attribution(pool: Pool, table: keyof typeof WRITTEN_KEYS, key: string): Promise<Attribution> {
  const result = await pool.query<WriterRow & RemovalRow>(
    `SELECT written_by_agent_id, written_by_user_id,
            removed_at, removed_reason, removed_by_agent_id, removed_by_user_id
     FROM ${table} WHERE ${WRITTEN_KEYS[table]} = $1`,
    [key],
  );
  const row = result.rows[0];
  if (row === undefined) return { writtenBy: null, removedAt: null, removedReason: null, removedBy: null };
  const [writtenBy, removedBy] = await writerName(pool, [
    { agentId: row.written_by_agent_id, userId: row.written_by_user_id },
    { agentId: row.removed_by_agent_id, userId: row.removed_by_user_id },
  ]);
  return { writtenBy: writtenBy ?? null, ...removalRead(row.removed_at, row.removed_reason, removedBy) };
}

type StoryAccessRow = WriterRow &
  RemovalRow & {
    owner_user_id: string | null;
    created_by_agent_id: string | null;
    created_by_user_id: string | null;
  };

async function storyAccess(pool: Pool, storyId: string): Promise<StoryAccessRow | null> {
  const result = await pool.query<StoryAccessRow>(
    `SELECT owner_user_id, created_by_agent_id, created_by_user_id, written_by_agent_id, written_by_user_id,
            removed_at, removed_reason, removed_by_agent_id, removed_by_user_id
     FROM stories WHERE id = $1`,
    [storyId],
  );
  return result.rows[0] ?? null;
}

/**
 * A private story, and what hangs on it, reads back only for the agent that
 * created the story (NEWS-263). A story written before agents existed has no
 * creator, so no agent reads it back until the operator claims it.
 */
function hiddenFrom(reader: IngestReader, story: StoryAccessRow | null): boolean {
  return story !== null && story.owner_user_id !== null && story.created_by_agent_id !== reader.agentId;
}

/**
 * What the store holds for one posted item, for an agent's read-back, with who
 * wrote it (`writtenBy`, and a story's `createdBy`) and whether it was removed
 * (`removedAt`, `removedReason`, `removedBy`). Those writers are named in one
 * `writerName` call. Null when there is none, or when the reader may not see
 * it: another agent gets the same answer as for an id that does not exist.
 */
export async function readIngested(
  pool: Pool,
  kind: IngestKind,
  id: string,
  reader: IngestReader,
): Promise<unknown> {
  switch (kind) {
    case 'story': {
      const access = await storyAccess(pool, id);
      if (access === null || hiddenFrom(reader, access)) return null;
      const story = await readIngestedStory(pool, id);
      if (story === null) return null;
      const [creator, lastWriter, remover] = await writerName(pool, [
        { agentId: access.created_by_agent_id, userId: access.created_by_user_id },
        { agentId: access.written_by_agent_id, userId: access.written_by_user_id },
        { agentId: access.removed_by_agent_id, userId: access.removed_by_user_id },
      ]);
      return {
        ...story,
        createdBy: creator ?? null,
        writtenBy: lastWriter ?? null,
        ...removalRead(access.removed_at, access.removed_reason, remover),
      };
    }
    case 'entry': {
      const entry = await readStoryEntry(pool, id);
      if (entry === null || hiddenFrom(reader, await storyAccess(pool, entry.storyId))) return null;
      const who = await attribution(pool, 'story_entries', id);
      return {
        ...entry,
        tags: await entryTagSlugs(pool, id),
        artifactIds: await entryArtifactIds(pool, id),
        writtenBy: who.writtenBy,
        correctedBy: await liveCorrectedBy(pool, id),
        removedAt: who.removedAt,
        removedReason: who.removedReason,
        removedBy: who.removedBy,
      };
    }
    case 'breaking': {
      const item = await readBreakingItem(pool, id);
      if (item === null) return null;
      const who = await attribution(pool, 'breaking_items', id);
      const ownItem = who.writtenBy !== null && 'agent' in who.writtenBy && who.writtenBy.agent === reader.agentId;
      if (item.adminOnly && !ownItem) return null;
      if (item.storyId !== null && !ownItem && hiddenFrom(reader, await storyAccess(pool, item.storyId))) {
        return null;
      }
      return { ...item, ...who };
    }
    case 'cfp_item': {
      const item = await readCfpRoundupItem(pool, id);
      if (item === null) return null;
      const who = await attribution(pool, 'cfp_roundup_items', id);
      // As a Breaking item (NEWS-442): an item about a private story reads back only for the agent that wrote it or may see the story.
      const ownItem = who.writtenBy !== null && 'agent' in who.writtenBy && who.writtenBy.agent === reader.agentId;
      if (item.storyId !== null && !ownItem && hiddenFrom(reader, await storyAccess(pool, item.storyId))) {
        return null;
      }
      return { ...item, ...who };
    }
    case 'cfp_day_note': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(id)) return null;
      const note = await readCfpDayNote(pool, id);
      return note === null ? null : { ...note, ...(await attribution(pool, 'cfp_day_notes', note.day)) };
    }
    case 'morning': {
      // The post names the card `card`; the read-back says the same (NEWS-272).
      const item = await readMorningItem(pool, id);
      if (item === null) return null;
      const { kind: card, ...rest } = item;
      return { ...rest, card, ...(await attribution(pool, 'morning_items', id)) };
    }
    case 'artifact': {
      // A public record, so it reads back for every agent. It never says which stories use it.
      const artifact = await readArtifact(pool, id);
      return artifact === null ? null : { ...artifact, ...(await attribution(pool, 'artifacts', id)) };
    }
    default: {
      const unexpected: never = kind;
      throw new DashboardStoreError(`unexpected kind ${String(unexpected)}`);
    }
  }
}

export const LIST_LIMIT = { default: 50, max: 200 } as const;

export type StoryListItem = {
  id: string;
  role: StoryRole;
  hubId: string | null;
  title: string;
  status: StoryStatus;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  /** True when this story itself was removed. A removed entry does not set it. */
  removed: boolean;
  latestEntry: { id: string; headline: string; occurredAt: string; precision: EntryPrecision } | null;
};

type StoryListRow = {
  id: string;
  role: string;
  hub_id: string | null;
  title: string;
  status: string;
  last_checked_at: Date | null;
  next_check_at: Date | null;
  removed: boolean;
  entry_id: string | null;
  entry_headline: string | null;
  entry_occurred_at: Date | null;
  entry_precision: string | null;
};

/**
 * One page of the stories an agent may see (NEWS-264): every shared story and
 * the private ones it created, by story id, after `after` when given, including
 * a story that was removed. `removed` is whether the story itself was removed.
 * The latest entry is the newest one that is not removed: the greatest
 * `occurred_at`, then the greatest `id`, among rows with `removed_at` null.
 * When every entry is removed, `latestEntry` is null. It asks for one row more
 * than `limit` to know whether another page follows. The order and the cursor
 * both use `id COLLATE "C"`, which `stories_id_c_idx` serves (NEWS-287).
 */
export async function listIngestedStories(
  pool: Pool,
  reader: IngestReader,
  page: { limit: number; after: string | null },
): Promise<{ items: StoryListItem[]; next: string | null }> {
  const result = await pool.query<StoryListRow>(
    `SELECT s.id, s.role, s.hub_id, s.title, s.status, s.last_checked_at, s.next_check_at,
            s.removed_at IS NOT NULL AS removed,
            l.id AS entry_id, l.headline AS entry_headline, l.occurred_at AS entry_occurred_at,
            l.occurred_precision AS entry_precision
     FROM stories s
     LEFT JOIN LATERAL (
       SELECT e.id, e.headline, e.occurred_at, e.occurred_precision
       FROM story_entries e
       WHERE e.story_id = s.id AND e.removed_at IS NULL
       ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1
     ) l ON true
     WHERE (s.owner_user_id IS NULL OR s.created_by_agent_id = $1) AND NOT s.draft
       AND ($2::text IS NULL OR s.id COLLATE "C" > $2::text COLLATE "C")
     ORDER BY s.id COLLATE "C"
     LIMIT $3`,
    [reader.agentId, page.after, page.limit + 1],
  );
  const rows = result.rows.slice(0, page.limit);
  const items = rows.map(
    (row): StoryListItem => ({
      id: row.id,
      role: storyRole(row.role),
      hubId: row.hub_id,
      title: row.title,
      status: storyStatus(row.status),
      lastCheckedAt: row.last_checked_at === null ? null : row.last_checked_at.toISOString(),
      nextCheckAt: row.next_check_at === null ? null : row.next_check_at.toISOString(),
      removed: row.removed,
      latestEntry:
        row.entry_id === null || row.entry_occurred_at === null
          ? null
          : {
              id: row.entry_id,
              headline: row.entry_headline ?? '',
              occurredAt: row.entry_occurred_at.toISOString(),
              precision: entryPrecision(row.entry_precision ?? ''),
            },
    }),
  );
  const last = rows[rows.length - 1];
  return { items, next: result.rows.length > page.limit && last ? last.id : null };
}

export const ENTRIES_LIMIT = { default: 10, max: 50 } as const;

export type StoryEntryListItem = {
  id: string;
  occurredAt: string;
  occurredUntil: string | null;
  precision: EntryPrecision;
  headline: string;
  label: string;
  changes: string[];
  corrects: string | null;
  sources: { url: string | null; label: string | null; sourceId: string | null }[];
};

type EntryListRow = {
  id: string;
  occurred_at: Date;
  occurred_until: Date | null;
  occurred_precision: string;
  headline: string;
  label: string;
  changes: string[] | null;
  corrects: string | null;
};

type EntryListSourceRow = { entry_id: string; url: string | null; label: string | null; source_id: string | null };

/**
 * A story's latest entries for an agent (NEWS-420), newest first: the greatest
 * `occurred_at`, then the greatest `id`, leaving out removed entries, at most
 * `limit`. Null when there is no such story or the reader may not see it: a
 * private story reads only for the agent that created it, as in the read-back.
 */
export async function listStoryEntries(
  pool: Pool,
  reader: IngestReader,
  storyId: string,
  limit: number,
): Promise<StoryEntryListItem[] | null> {
  const access = await storyAccess(pool, storyId);
  if (access === null || hiddenFrom(reader, access)) return null;
  const rows = (
    await pool.query<EntryListRow>(
      `SELECT id, occurred_at, occurred_until, occurred_precision, headline, label, changes, corrects
       FROM story_entries
       WHERE story_id = $1 AND removed_at IS NULL
       ORDER BY occurred_at DESC, id DESC
       LIMIT $2`,
      [storyId, limit],
    )
  ).rows;
  if (rows.length === 0) return [];
  const sources = (
    await pool.query<EntryListSourceRow>(
      `SELECT entry_id, url, label, source_id FROM story_entry_sources
       WHERE entry_id = ANY($1::text[]) ORDER BY entry_id, position, id`,
      [rows.map((row) => row.id)],
    )
  ).rows;
  return rows.map((row) => ({
    id: row.id,
    occurredAt: row.occurred_at.toISOString(),
    occurredUntil: row.occurred_until === null ? null : row.occurred_until.toISOString(),
    precision: entryPrecision(row.occurred_precision),
    headline: row.headline,
    label: row.label,
    changes: row.changes ?? [],
    corrects: row.corrects,
    sources: sources
      .filter((source) => source.entry_id === row.id)
      .map((source) => ({ url: source.url, label: source.label, sourceId: source.source_id })),
  }));
}

export type { CfpDayNoteRecord };

/**
 * The admin's watch instructions for a story (NEWS-522), for the Claude runner alone, whichever
 * agent created the story: a dry run may look at another agent's. Null for every other agent, and
 * when there are none. The caller has already checked that the agent may read the story.
 */
export async function readWatchInstructions(pool: Pool, storyId: string, reader: IngestReader): Promise<string | null> {
  const result = await pool.query<{ watch_instructions: string | null }>(
    `SELECT watch_instructions FROM stories
      WHERE id = $1 AND EXISTS (SELECT 1 FROM agents WHERE id = $2 AND name = $3)`,
    [storyId, reader.agentId, SITE_STORY_AGENT],
  );
  return result.rows[0]?.watch_instructions ?? null;
}
