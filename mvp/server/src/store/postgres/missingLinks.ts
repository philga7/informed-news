import type { Pool } from 'pg';

/**
 * Entries an agent posted with nothing to check them against (NEWS-547;
 * docs/decisions/2026-12-30-missing-source-links.md): no web link in their sources and
 * no primary record. Home and the admin Checks page show them to the admin.
 */

/** How long after an entry arrived it is still reported. */
export const MISSING_LINK_DAYS = 14;

export function isHttpUrl(url: string | null): url is string {
  return url !== null && /^https?:\/\//i.test(url.trim());
}

export type MissingLinkEntry = { id: string; headline: string; receivedAt: string };

/** One story's entries posted by one agent, newest first. */
export type MissingLinkGroup = {
  storyId: string;
  storyTitle: string;
  agentName: string;
  entries: MissingLinkEntry[];
};

/**
 * Entries on shared, open stories, posted by an agent and received in the last
 * MISSING_LINK_DAYS days, that have no link and no record. Removed and corrected entries
 * are left out, and so is an entry stored before the site kept arrival times. The group
 * with the newest arrival comes first.
 */
export async function listMissingLinks(pool: Pool, now: Date): Promise<MissingLinkGroup[]> {
  const since = new Date(now.getTime() - MISSING_LINK_DAYS * 86_400_000);
  const result = await pool.query<{
    id: string;
    headline: string;
    received_at: Date;
    story_id: string;
    story_title: string;
    agent_id: string;
    agent_name: string;
  }>(
    `SELECT e.id, e.headline, e.received_at, s.id AS story_id, s.title AS story_title,
            a.id AS agent_id, a.name AS agent_name
     FROM story_entries e
     JOIN stories s ON s.id = e.story_id
     JOIN agents a ON a.id = e.written_by_agent_id
     WHERE e.received_at > $1
       AND e.removed_at IS NULL
       AND s.removed_at IS NULL AND s.owner_user_id IS NULL AND s.status <> 'closed'
       AND NOT EXISTS (SELECT 1 FROM story_entry_sources c WHERE c.entry_id = e.id AND c.url ~* '^\\s*https?://')
       AND NOT EXISTS (SELECT 1 FROM entry_artifacts ea JOIN artifacts r ON r.id = ea.artifact_id
                       WHERE ea.entry_id = e.id AND r.removed_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM story_entries k WHERE k.corrects = e.id AND k.removed_at IS NULL)
     ORDER BY e.received_at DESC, e.id COLLATE "C" DESC`,
    [since],
  );
  const groups = new Map<string, MissingLinkGroup>();
  for (const row of result.rows) {
    const key = JSON.stringify([row.story_id, row.agent_id]);
    let group = groups.get(key);
    if (group === undefined) {
      group = { storyId: row.story_id, storyTitle: row.story_title, agentName: row.agent_name, entries: [] };
      groups.set(key, group);
    }
    group.entries.push({ id: row.id, headline: row.headline, receivedAt: row.received_at.toISOString() });
  }
  return [...groups.values()];
}
