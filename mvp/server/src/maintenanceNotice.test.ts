import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { Server } from 'node:http';
import { test } from 'node:test';

import { createApp } from './app.js';
import { readAppVersion } from './appVersion.js';
import { activeMaintenanceFields, readMaintenanceNotice } from './maintenanceNotice.js';

const FUTURE = '2026-12-20T06:00:00Z';
const NOW = new Date('2026-12-19T12:00:00Z');

function collect(env: NodeJS.ProcessEnv) {
  const warnings: string[] = [];
  return { result: readMaintenanceNotice(env, (m) => warnings.push(m)), warnings };
}

test('no env: no notice and no warning', () => {
  const { result, warnings } = collect({});
  assert.equal(result, null);
  assert.deepEqual(warnings, []);
  const blank = collect({ MAINTENANCE_NOTICE: '  ', MAINTENANCE_UNTIL: '' });
  assert.equal(blank.result, null);
  assert.deepEqual(blank.warnings, []);
});

test('both set and valid: notice with a normalised until', () => {
  const { result, warnings } = collect({
    MAINTENANCE_NOTICE: ' Back soon. ',
    MAINTENANCE_UNTIL: '2026-12-20T01:00:00-05:00',
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(activeMaintenanceFields(result, NOW.getTime()), {
    notice: 'Back soon.',
    until: '2026-12-20T06:00:00.000Z',
  });
});

test('one var without the other, a bad time, or a long notice is ignored with one warning', () => {
  for (const env of [
    { MAINTENANCE_NOTICE: 'x' },
    { MAINTENANCE_UNTIL: FUTURE },
    { MAINTENANCE_NOTICE: 'x', MAINTENANCE_UNTIL: 'tomorrow' },
    { MAINTENANCE_NOTICE: 'x', MAINTENANCE_UNTIL: '2026-12-20T06:00:00' }, // no zone
    { MAINTENANCE_NOTICE: 'x', MAINTENANCE_UNTIL: '2026-13-45T06:00:00Z' },
    { MAINTENANCE_NOTICE: 'x', MAINTENANCE_UNTIL: '2026-02-30T06:00:00Z' }, // rolls into March
    { MAINTENANCE_NOTICE: 'x', MAINTENANCE_UNTIL: '2026-12-20T24:00:00Z' },
    { MAINTENANCE_NOTICE: 'x'.repeat(281), MAINTENANCE_UNTIL: FUTURE },
  ]) {
    const { result, warnings } = collect(env);
    assert.equal(result, null, JSON.stringify(env));
    assert.equal(warnings.length, 1, JSON.stringify(env));
    assert.match(warnings[0], /^Maintenance notice ignored/);
  }
});

test('an until in the past drops the notice', () => {
  const { result } = collect({ MAINTENANCE_NOTICE: 'x', MAINTENANCE_UNTIL: FUTURE });
  assert.deepEqual(activeMaintenanceFields(result, Date.parse(FUTURE) - 1), {
    notice: 'x',
    until: '2026-12-20T06:00:00.000Z',
  });
  assert.deepEqual(activeMaintenanceFields(result, Date.parse(FUTURE)), {});
});

async function healthzWith(
  env: Record<string, string | undefined>,
  now: () => Date,
): Promise<{ text: string; warnings: string[]; requests: number }> {
  const saved = { n: process.env.MAINTENANCE_NOTICE, u: process.env.MAINTENANCE_UNTIL };
  const savedWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (m: unknown) => void warnings.push(String(m));
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  try {
    const app = createApp({ now });
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      let text = '';
      for (let i = 0; i < 3; i += 1) {
        text = await (await fetch(`http://127.0.0.1:${addr.port}/healthz`)).text();
      }
      return { text, warnings, requests: 3 };
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  } finally {
    console.warn = savedWarn;
    if (saved.n === undefined) delete process.env.MAINTENANCE_NOTICE;
    else process.env.MAINTENANCE_NOTICE = saved.n;
    if (saved.u === undefined) delete process.env.MAINTENANCE_UNTIL;
    else process.env.MAINTENANCE_UNTIL = saved.u;
  }
}

test('/healthz: unchanged by default, notice and until when set, gone after until', async () => {
  const none = await healthzWith({ MAINTENANCE_NOTICE: undefined, MAINTENANCE_UNTIL: undefined }, () => NOW);
  assert.deepEqual(JSON.parse(none.text), { status: 'ok', version: readAppVersion() });

  const set = await healthzWith({ MAINTENANCE_NOTICE: 'Back soon.', MAINTENANCE_UNTIL: FUTURE }, () => NOW);
  assert.ok(set.text.startsWith('{"status":"ok","version":'), set.text);
  assert.deepEqual(JSON.parse(set.text), {
    status: 'ok',
    version: readAppVersion(),
    notice: 'Back soon.',
    until: '2026-12-20T06:00:00.000Z',
  });
  assert.deepEqual(set.warnings, []);

  const past = await healthzWith(
    { MAINTENANCE_NOTICE: 'Back soon.', MAINTENANCE_UNTIL: FUTURE },
    () => new Date('2026-12-21T00:00:00Z'),
  );
  assert.deepEqual(JSON.parse(past.text), { status: 'ok', version: readAppVersion() });
});

test('/healthz: an invalid until is ignored and the warning is logged once, not per request', async () => {
  const bad = await healthzWith({ MAINTENANCE_NOTICE: 'Back soon.', MAINTENANCE_UNTIL: 'soon' }, () => NOW);
  assert.deepEqual(JSON.parse(bad.text), { status: 'ok', version: readAppVersion() });
  assert.equal(bad.warnings.length, 1);
});

test('the deploy-shell guard still reads the version, notice or not (same jq as deploy-shell.yml)', async () => {
  const set = await healthzWith({ MAINTENANCE_NOTICE: 'Back soon.', MAINTENANCE_UNTIL: FUTURE }, () => NOW);
  const filter = '(.version? // "") | if type == "string" then . else "" end';
  let have: string;
  try {
    have = execFileSync('jq', ['-er', filter], { input: set.text }).toString().trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    have = JSON.parse(set.text).version; // no jq here: same read in JS
  }
  assert.equal(have, readAppVersion());
  assert.equal(JSON.parse(set.text).status, 'ok');
});
