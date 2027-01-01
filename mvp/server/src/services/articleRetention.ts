/**
 * Article store retention (NEWS-117): after each successful refresh, drop
 * articles triage can no longer use. Their triage records go at the next
 * triage write and their Brief caches at the next Brief prune.
 */
import { pruneArticles, readTriage } from '../store/index.js';
import type { Article } from '../types/article.js';
import type { TriageStore } from '../types/triage.js';
import { ARTICLE_RETENTION_DAYS, TRIAGE_WINDOW_HOURS } from './triageConfig.js';

export type ArticleRetentionDeps = {
  readTriage?: () => Promise<TriageStore>;
  pruneArticles?: (selectKept: (articles: readonly Article[]) => Article[]) => Promise<number>;
};

export type ArticleRetentionResult = {
  /** Articles removed */
  articles: number;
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
  const result: ArticleRetentionResult = { articles: 0, errors: [] };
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
  }
  return result;
}
