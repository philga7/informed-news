import type { Topic } from '../types/topic.js';
import type { TriageStore } from '../types/triage.js';
import { TRIAGE_WINDOW_HOURS } from './triageConfig.js';

/**
 * One row per desired topic for the My topics box (NEWS-312). Shown is what the
 * Brief shows for the topic now (its section, top and More). Filtered out is
 * every dropped triage record whose candidate topics include it, triaged in the
 * last TRIAGE_WINDOW_HOURS, the same two days the Brief covers. A drop with no
 * candidate topic counts for no topic.
 */
export type TopicSummary = {
  topicId: string;
  name: string;
  level: 'core' | 'watch';
  shown: number;
  filteredOut: number;
  /** Newest triagedAt of a kept record for the topic, any age; null if none. */
  lastNewAt: string | null;
  /** The topic's keywords, only for a signed-in reader; [] otherwise. */
  keywords: string[];
};

export function buildTopicSummaries(input: {
  topics: readonly Topic[];
  sections: readonly { topicId: string; storyIds: readonly string[]; moreIds: readonly string[] }[];
  quiet: readonly { id: string }[];
  triage: TriageStore;
  signedIn: boolean;
  now: Date;
}): TopicSummary[] {
  const desired = input.topics.filter((t) => t.kind === 'desired');
  const byId = new Map(desired.map((t) => [t.id, t]));
  const windowStart = input.now.getTime() - TRIAGE_WINDOW_HOURS * 60 * 60 * 1000;

  const filteredOut = new Map<string, number>();
  const lastNew = new Map<string, number>();
  for (const rec of Object.values(input.triage.records)) {
    const at = Date.parse(rec.triagedAt);
    if (Number.isNaN(at)) continue;
    for (const topicId of new Set(rec.topicIds)) {
      if (rec.status === 'dropped') {
        if (at >= windowStart) filteredOut.set(topicId, (filteredOut.get(topicId) ?? 0) + 1);
      } else if (rec.status === 'kept') {
        if (at > (lastNew.get(topicId) ?? -Infinity)) lastNew.set(topicId, at);
      }
    }
  }

  const shown = new Map(input.sections.map((s) => [s.topicId, s.storyIds.length + s.moreIds.length]));
  const order: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id) || !byId.has(id)) return;
    seen.add(id);
    order.push(id);
  };
  for (const s of input.sections) add(s.topicId);
  for (const q of input.quiet) add(q.id);
  for (const t of desired) if (t.level !== 'watch') add(t.id);
  for (const t of desired) add(t.id);

  return order.map((id) => {
    const t = byId.get(id)!;
    const last = lastNew.get(id);
    return {
      topicId: id,
      name: t.name,
      level: t.level === 'watch' ? 'watch' : 'core',
      shown: shown.get(id) ?? 0,
      filteredOut: filteredOut.get(id) ?? 0,
      lastNewAt: last === undefined ? null : new Date(last).toISOString(),
      keywords: input.signedIn ? [...t.keywords] : [],
    };
  });
}
