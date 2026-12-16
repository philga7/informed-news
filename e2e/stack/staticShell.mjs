// NEWS-423: serves a static shell build the way wrangler.jsonc does on Cloudflare
// (not_found_handling "single-page-application"): a file when the path names one,
// otherwise index.html with a 200, so deep links load the shell.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

/** @type {Record<string, string>} */
const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain; charset=utf-8',
};

/**
 * @param {string} dir absolute path of the static build
 * @returns {import('node:http').Server}
 */
export function createStaticShellServer(dir) {
	const root = path.resolve(dir);
	return createServer((req, res) => {
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			res.writeHead(405, { Allow: 'GET, HEAD' });
			res.end();
			return;
		}
		let pathname = '/';
		try {
			pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
		} catch {
			// A malformed address gets the shell, as an unknown one does.
		}
		let file = path.join(root, pathname);
		if (!file.startsWith(root + path.sep) || !isFile(file)) file = path.join(root, 'index.html');
		res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
		if (req.method === 'HEAD') {
			res.end();
			return;
		}
		createReadStream(file).pipe(res);
	});
}

/** @param {string} file */
function isFile(file) {
	try {
		return statSync(file).isFile();
	} catch {
		return false;
	}
}
