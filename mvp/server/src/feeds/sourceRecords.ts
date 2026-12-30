import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * The source and feed records (NEWS-551): `feeders/sources.json`, the one file the feeders'
 * tests and the server both read. The image carries it at the same place relative to this
 * module, so one path serves src and dist.
 */

const FILE = new URL('../../../../feeders/sources.json', import.meta.url);

const Source = z.object({
  id: z.string(),
  name: z.string(),
  publisher: z.string(),
  termsUrl: z.string().nullable(),
  checkedOn: z.string(),
  credit: z.string().nullable(),
  limits: z.string().nullable(),
  /** Who may see it: every reader, the admin alone, or not settled yet. */
  audience: z.enum(['all', 'admin', 'unsettled']),
});

const Feed = z.object({
  id: z.string(),
  name: z.string(),
  /** The one agent whose reports for this feed are taken. */
  agent: z.string(),
  sources: z.array(z.string()).min(1),
  /** When cron runs it, in UTC. */
  cron: z.string(),
});

const Records = z.object({ sources: z.array(Source), feeds: z.array(Feed) });

export type SourceRecord = z.infer<typeof Source>;
export type FeedRecord = Omit<z.infer<typeof Feed>, 'sources'> & { sources: SourceRecord[] };

let loaded: FeedRecord[] | null = null;

/** Every feed with its sources, in the file's order. Throws when the file is missing or malformed. */
export function feedRecords(): FeedRecord[] {
  if (loaded === null) {
    const { sources, feeds } = Records.parse(JSON.parse(readFileSync(FILE, 'utf8')));
    loaded = feeds.map((feed) => ({
      ...feed,
      sources: feed.sources.map((id) => {
        const source = sources.find((record) => record.id === id);
        if (source === undefined) throw new Error(`feed ${feed.id} names no source ${id}`);
        return source;
      }),
    }));
  }
  return loaded;
}
