// NEWS-423: copies cloudflare/_headers into the static build, so only the Cloudflare build
// carries it (the VPS build, adapter-node, would otherwise serve it as a public file).
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(appDir, process.env.SHELL_STATIC_OUT?.trim() || 'build-static');
if (!existsSync(path.join(out, 'index.html'))) {
	console.error(`add-headers: no static build at ${out}`);
	process.exit(1);
}
copyFileSync(path.join(appDir, 'cloudflare/_headers'), path.join(out, '_headers'));
console.log(`add-headers: wrote ${path.join(out, '_headers')}`);
