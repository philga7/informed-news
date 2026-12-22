import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderIngestSchema } from './jsonSchema.js';

/** `npm run ingest:schema`: writes docs/ingest.schema.json from the server's constants (NEWS-266). */
const target = new URL('../../../../docs/ingest.schema.json', import.meta.url);
writeFileSync(target, renderIngestSchema());
console.log(`wrote ${fileURLToPath(target)}`);
