/** Constants for kept stories (NEWS-87): the Brief's window, retention, and when two stories are the same. */

export const TRIAGE_WINDOW_HOURS = 48;
/** Articles with a record are pruned this long after last published / fetched */
export const ARTICLE_RETENTION_DAYS = 14;

export const SIMILAR_TITLE_MIN_SHARED_TOKENS = 4;
export const SIMILAR_TITLE_JACCARD_MIN = 0.6;
/** Identical headlines shorter than this (e.g. "Live updates") are not syndication */
export const SYNDICATION_MIN_TITLE_TOKENS = 3;
