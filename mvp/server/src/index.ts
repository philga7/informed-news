import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { RequestHandler } from 'express';
import { createApp } from './app.js';
import { openAccounts } from './auth/openAccounts.js';
import { startEmbedWorker } from './embed/embedWorker.js';
import { openMatchKinds, startMatchWorker } from './embed/matchWorker.js';
import { openQueryVector } from './embed/queryVector.js';
import { openIngest } from './ingest/openIngest.js';
import { REFRESH_CHECK_MINUTES } from './services/briefConfig.js';
import { exitIfRadarConfigInvalid } from './services/loadRadarSources.js';
import { startRefreshScheduler } from './services/index.js';
import { warnIfSearxngUnset } from './services/searxngSearch.js';
import { shellHandlerPath } from './serveShell.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envFile = process.env.MVP_ENV_FILE?.trim() || path.resolve(__dirname, '../../.env');
dotenv.config({ path: envFile, override: true });
warnIfSearxngUnset();

exitIfRadarConfigInvalid();

const port = Number(process.env.PORT) || 3001;

async function loadShellHandler(): Promise<RequestHandler | undefined> {
  const handlerPath = shellHandlerPath(process.env);
  if (!handlerPath) return undefined;
  try {
    const mod = await import(pathToFileURL(handlerPath).href);
    return mod.handler;
  } catch (err) {
    console.error(`Failed to load shell handler at ${handlerPath}:`, err);
    process.exit(1);
  }
}

const shellHandler = await loadShellHandler();

const accounts = openAccounts(process.env);

const ingest = openIngest(process.env);
// Apply the schema and seed the story categories at start (NEWS-406), not on the first post.
if (ingest.pool) {
  ingest.ready().catch((error: unknown) => {
    console.error(`Dashboard setup failed; retried on the next API call (${error instanceof Error ? error.message : String(error)})`);
  });
}

const matchKinds = openMatchKinds(process.env);

const app = createApp({
  shellHandler,
  accounts,
  ingest,
  operatorEmail: process.env.OPERATOR_EMAIL,
  queryVector: openQueryVector(process.env),
  matchKinds,
});

app.listen(port, '0.0.0.0', () => {
  console.log(`MVP server listening on http://localhost:${port}`);
  const scheduler = startRefreshScheduler();
  console.log(
    scheduler.enabled
      ? `Auto-refresh every ${scheduler.intervalHours}h (checked every ${REFRESH_CHECK_MINUTES} min)`
      : 'Auto-refresh disabled (REFRESH_INTERVAL_HOURS); manual refresh still works',
  );
  startEmbedWorker(process.env, ingest);
  startMatchWorker(matchKinds, ingest);
});
