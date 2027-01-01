/**
 * Topic Brief (NEWS-88): read ("seen") snapshots and the clean-up runs stored in meta.json.
 */

/** Snapshot of the kept record when the story was read */
export type BriefSeenEntry = {
  /** ISO */
  seenAt: string;
  outletCount: number | null;
  significance: number | null;
};

export type BriefSeenStore = { seen: Record<string, BriefSeenEntry>; updatedAt: string | null };

export type RefreshTrigger = 'manual' | 'timer' | 'startup';

export type RefreshRun = {
  trigger: RefreshTrigger;
  /** ISO */
  startedAt: string;
  /** ISO */
  completedAt: string;
  ok: boolean;
  error: string | null;
};

export type RefreshMeta = { last: RefreshRun | null; lastSuccess: RefreshRun | null };

export type FullStoriesRunMeta = {
  budget: number;
  /** Full-story generation attempts made (including failures). */
  used: number;
  generated: number;
  reused: number;
  unavailable: number;
  errors: string[];
};

export type BriefRunMeta = {
  at: string;
  summaries: {
    budget: number;
    /** Ollama calls made (failed calls count) */
    used: number;
    generated: number;
    reused: number;
    unavailable: number;
    errors: string[];
  };
  /** Automatic full-story run after refresh-time summaries. */
  fullStories?: FullStoriesRunMeta;
};
