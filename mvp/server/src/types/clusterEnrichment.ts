export type EnrichmentTimelineEvent = {
  date: string;
  content: string;
  date_iso?: string;
};

export type EnrichmentQnA = {
  question: string;
  answer: string;
};

/** Extra story sections the Brief's sample stories carry. */
export type ClusterEnrichmentPayload = {
  talking_points: string[];
  timeline: EnrichmentTimelineEvent[];
  suggested_qna: EnrichmentQnA[];
  /** Shown in place of the story's own summary when set. */
  short_summary?: string;
};
