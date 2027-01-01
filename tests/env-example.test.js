import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "mvp/server/src");
const examplePath = join(root, "mvp/.env.example");

const IGNORED = new Set(["NODE_ENV", "NODE_TEST_CONTEXT"]);
// Retired names the server reads only to warn that they are set and no longer
// used. They stay out of .env.example, so nobody sets them again.
const RETIRED = new Set(["INGEST_TOKEN"]); // NEWS-263: agents have their own tokens
const ALLOWED_VALUES = [
  /^$/,
  /^change-me/,
  /^(true|false|off|no|0)$/,
  /^\d+$/,
];

const KEY_VALUES = {
  SESSION_COOKIE_NAME: /^mvp_session$/,
  INFORMED_NEWS_DATA_VOLUME: /^informed-news-data$/,
  COMPOSE_PROFILES: /^informed-news-postgres$/,
};

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

function envNamesInSource() {
  const names = new Set();
  for (const file of sourceFiles(srcDir)) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\b(?:process\.env|env)\.([A-Z][A-Z0-9_]*)\b/g)) {
      names.add(m[1]);
    }
  }
  for (const n of IGNORED) names.delete(n);
  for (const n of RETIRED) names.delete(n);
  return names;
}

function parseExample() {
  const keys = new Map();
  for (const line of readFileSync(examplePath, "utf8").split("\n")) {
    const m = line.match(/^#?\s*([A-Z][A-Z0-9_]*)=(.*)$/);
    if (m) keys.set(m[1], m[2].trim());
  }
  return keys;
}

test("mvp/.env.example lists every env var the server reads", () => {
  const names = envNamesInSource();
  assert.ok(names.size > 10, "expected to find env names in server source");
  const keys = parseExample();
  const missing = [...names].filter((n) => !keys.has(n)).sort();
  assert.deepEqual(missing, []);
});

test("mvp/.env.example does not list retired env vars", () => {
  const keys = parseExample();
  assert.deepEqual([...RETIRED].filter((n) => keys.has(n)), []);
});

test("mvp/.env.example holds placeholder values only", () => {
  const bad = [...parseExample()].filter(([key, value]) => {
    const scoped = KEY_VALUES[key];
    if (scoped) return !scoped.test(value);
    return !ALLOWED_VALUES.some((re) => re.test(value));
  });
  assert.deepEqual(bad, []);
});

test("mvp/.env.example groups required and optional keys", () => {
  const text = readFileSync(examplePath, "utf8");
  assert.match(text, /^# Required/m);
  assert.match(text, /^# Optional/m);
  assert.ok(text.indexOf("# Required") < text.indexOf("# Optional"));
});

test(".env.example names no retired provider or fetch setting (NEWS-572)", () => {
  const retired = [...parseExample().keys()].filter((key) =>
    /^(OLLAMA_|TYPESAFE_|TRIAGE_|COURTLISTENER_|SEARXNG_|TOPIC_SEARCH_|CFP_FEED_URL$|(RADAR_)?FETCH_LIMIT$)/.test(key),
  );
  assert.deepEqual(retired, []);
});
