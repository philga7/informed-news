import type { TriageRecord } from '../types/triage.js';

/**
 * A story someone added by hand (NEWS-98). Only these are shown: `triage.json` can still hold stories
 * the topic scoring kept before it was retired (NEWS-572), which are treated as not there.
 */
export function isAddedStory(record: TriageRecord | undefined): record is TriageRecord {
  return record?.status === 'kept' && record.stage === 'manual';
}
