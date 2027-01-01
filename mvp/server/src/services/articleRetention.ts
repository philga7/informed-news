/**
 * Article store retention (NEWS-117): on each cleanup run, drop articles that have aged out,
 * then the triage records whose article is gone.
 */
import { pruneArticles, readArticles, readTriage, updateTriage } from '../store/index.js';
import type { Article } from '../types/article.js';
import type { TriageStore } from '../types/triage.js';
import { ARTICLE_RETENTION_DAYS, TRIAGE_WINDOW_HOURS } from './triageConfig.js';

export type ArticleRetentionDeps = {
  readTriage?: () => Promise<TriageStore>;
  pruneArticles?: (selectKept: (articles: readonly Article[]) => Article[]) => Promise<number>;
  readArticles?: () => Promise<Article[]>;
  updateTriage?: typeof updateTriage;
};

export type ArticleRetentionResult = {
  /** Articles removed */
  articles: number;
  /** Triage records removed */
  records: number;
  errors: string[];
};

const HOUR_MS = 60 * 60 * 1000;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Latest parseable of publishedAt / fetchedAt / searchSeenAt; NaN when none parses. */
function lastSeenAt(article: Article): number {
  const times = [article.publishedAt, article.fetchedAt, article.searchSeenAt]
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter((time) => !Number.isNaN(time));
  return times.length > 0 ? Math.max(...times) : Number.NaN;
}

/**
 * Keep an article while it was last seen within ARTICLE_RETENTION_DAYS (has a
 * triage record) or TRIAGE_WINDOW_HOURS (no record), or while a kept-by-age
 * record names it (`duplicateOf`, `memberIds`).
 */
function selectKept(
  articles: readonly Article[],
  triage: TriageStore,
  now: Date,
): Article[] {
  const orphanCutoff = now.getTime() - TRIAGE_WINDOW_HOURS * HOUR_MS;
  const triagedCutoff = now.getTime() - ARTICLE_RETENTION_DAYS * 24 * HOUR_MS;
  const keptIds = new Set<string>();
  for (const article of articles) {
    const record = triage.records[article.id];
    if (!(lastSeenAt(article) >= (record ? triagedCutoff : orphanCutoff))) continue;
    keptIds.add(article.id);
    if (record?.duplicateOf) keptIds.add(record.duplicateOf);
    for (const memberId of record?.memberIds ?? []) keptIds.add(memberId);
  }
  return articles.filter((article) => keptIds.has(article.id));
}

/** Unreadable triage → nothing is pruned. Never throws; failures are returned in `errors`. */
export async function pruneArticleStore(
  options: { now: Date },
  deps: ArticleRetentionDeps = {},
): Promise<ArticleRetentionResult> {
  const result: ArticleRetentionResult = { articles: 0, records: 0, errors: [] };
  let triage: TriageStore;
  try {
    triage = await (deps.readTriage ?? (() => readTriage()))();
  } catch (err) {
    result.errors.push(`triage: ${errorMessage(err)}`);
    return result;
  }
  try {
    result.articles = await (deps.pruneArticles ?? ((select) => pruneArticles(select)))(
      (articles) => selectKept(articles, triage, options.now),
    );
  } catch (err) {
    result.errors.push(`articles prune: ${errorMessage(err)}`);
    return result;
  }
  // No write when every record still has its article. The articles are read again under the triage
  // lock: a seed's article is stored before its record, so a record added meanwhile is never lost.
  try {
    const readStored = deps.readArticles ?? (() => readArticles());
    const stored = new Set((await readStored()).map((article) => article.id));
    if (Object.keys(triage.records).every((id) => stored.has(id))) return result;
    await (deps.updateTriage ?? updateTriage)(async (store) => {
      const ids = new Set((await readStored()).map((article) => article.id));
      const kept = Object.entries(store.records).filter(([id]) => ids.has(id));
      result.records = Object.keys(store.records).length - kept.length;
      return { records: Object.fromEntries(kept), updatedAt: options.now.toISOString() };
    });
  } catch (err) {
    result.errors.push(`triage prune: ${errorMessage(err)}`);
  }
  return result;
}
