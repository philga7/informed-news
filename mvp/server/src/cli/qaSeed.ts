import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runQaSeedCli } from './qaSeedCli.js';

// Operator command for QA's sample stories (NEWS-351). Same env file as the server (src/index.ts).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envFile = process.env.MVP_ENV_FILE?.trim() || path.resolve(__dirname, '../../../.env');
dotenv.config({ path: envFile, override: true, quiet: true });

process.exit(
  await runQaSeedCli(process.argv.slice(2), process.env, {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  }),
);
