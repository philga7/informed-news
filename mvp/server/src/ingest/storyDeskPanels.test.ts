import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkPanelPayload } from '../store/postgres/jsonShapes.js';
import type { JsonObject } from '../store/postgres/storeSupport.js';
import { parseItem } from './parse.js';

// NEWS-441: an agent copies the shape of the Story Desk brief's example, so it has to be one the
// ingest contract takes.
const brief = readFileSync(new URL('../../../../docs/STORY_DESK.md', import.meta.url), 'utf8');

test('the panels in docs/STORY_DESK.md pass the ingest contract', () => {
  const block = /```json\n(\[[\s\S]*?\])\n```/.exec(brief)?.[1];
  assert.ok(block, 'the brief has a JSON example of panels');
  const panels = JSON.parse(block) as { kind: string; lead?: boolean; payload: JsonObject }[];
  assert.deepEqual(panels.map((p) => p.kind), ['fronts', 'watch', 'claims', 'figures', 'actors']);
  assert.deepEqual(panels.filter((p) => p.lead).map((p) => p.kind), ['fronts']);
  const story = { kind: 'story', id: 'iran', role: 'hub', title: 'Iran', status: 'active', panels };
  assert.doesNotThrow(() => parseItem(story));
  for (const panel of panels) assert.doesNotThrow(() => checkPanelPayload(panel.kind, panel.payload));
});
