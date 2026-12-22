import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApiBase, resolveApiBase, shellCsp } from '../../../apiBase.js';
import { API_BASE, apiUrl, healthzUrl } from './apiUrl';

describe('apiUrl (NEWS-423)', () => {
	it('keeps the path on the shell origin when no base is set (tests, VPS build, Vite dev)', () => {
		expect(API_BASE).toBe('');
		expect(apiUrl('/api/me')).toBe('/api/me');
		expect(apiUrl('/api/stream?since=3')).toBe('/api/stream?since=3');
	});

	it('puts the API origin in front when a base is set', () => {
		expect(apiUrl('/api/me', 'https://news-api.example.com')).toBe('https://news-api.example.com/api/me');
		expect(apiUrl('/api/stream', 'http://localhost:3101')).toBe('http://localhost:3101/api/stream');
	});

	it('sends the health read to the same API (NEWS-462)', () => {
		expect(healthzUrl()).toBe('/healthz');
		expect(healthzUrl('https://news-api.example.com')).toBe('https://news-api.example.com/healthz');
	});

	it('refuses anything that is not an /api path', () => {
		expect(() => apiUrl('/shell')).toThrow();
		expect(() => apiUrl('api/me')).toThrow();
		expect(() => apiUrl('/apix')).toThrow();
		expect(() => apiUrl('https://news-api.example.com/api/me')).toThrow();
		expect(apiUrl('/api')).toBe('/api');
		expect(apiUrl('/api?x=1')).toBe('/api?x=1');
	});
});

describe('PUBLIC_API_BASE at build time (NEWS-423)', () => {
	it('is ignored by the default (VPS) build, so a stray value cannot change it', () => {
		expect(buildApiBase({})).toBe('');
		expect(buildApiBase({ PUBLIC_API_BASE: 'https://news-api.informedcrew.com' })).toBe('');
		expect(buildApiBase({ SHELL_TARGET: 'node', PUBLIC_API_BASE: 'https://news-api.informedcrew.com' })).toBe('');
	});

	it('is required by the static (Cloudflare) build, which has no API of its own', () => {
		expect(() => buildApiBase({ SHELL_TARGET: 'static' })).toThrow(/needs PUBLIC_API_BASE/);
		expect(() => buildApiBase({ SHELL_TARGET: 'static', PUBLIC_API_BASE: ' ' })).toThrow(/needs PUBLIC_API_BASE/);
		expect(buildApiBase({ SHELL_TARGET: 'static', PUBLIC_API_BASE: 'https://news-api.informedcrew.com/' })).toBe(
			'https://news-api.informedcrew.com',
		);
		expect(() => buildApiBase({ SHELL_TARGET: 'static', PUBLIC_API_BASE: 'http://news-api.informedcrew.com' })).toThrow(/https/);
	});

	it('is empty when unset or blank', () => {
		expect(resolveApiBase(undefined)).toBe('');
		expect(resolveApiBase('  ')).toBe('');
	});

	it('keeps an https origin and drops a trailing slash', () => {
		expect(resolveApiBase('https://news-api.informedcrew.com')).toBe('https://news-api.informedcrew.com');
		expect(resolveApiBase('https://news-api.informedcrew.com/')).toBe('https://news-api.informedcrew.com');
	});

	it('allows plain http only for localhost', () => {
		expect(resolveApiBase('http://localhost:3101')).toBe('http://localhost:3101');
		expect(resolveApiBase('http://127.0.0.1:3101')).toBe('http://127.0.0.1:3101');
		expect(() => resolveApiBase('http://news-api.informedcrew.com')).toThrow(/https/);
	});

	it('refuses a path, query, credentials or a non-URL', () => {
		expect(() => resolveApiBase('https://news-api.informedcrew.com/api')).toThrow(/origin only/);
		expect(() => resolveApiBase('https://news-api.informedcrew.com?x=1')).toThrow(/origin only/);
		expect(() => resolveApiBase('https://u:p@news-api.informedcrew.com')).toThrow(/origin only/);
		expect(() => resolveApiBase('news-api.informedcrew.com')).toThrow(/origin such as/);
	});
});

describe('the static shell\'s Content-Security-Policy (NEWS-430)', () => {
	const csp = shellCsp('https://news-api.informedcrew.com');

	it('lets the page talk only to itself and the API', () => {
		expect(csp['connect-src']).toEqual(['self', 'https://news-api.informedcrew.com']);
		expect(csp['default-src']).toEqual(['self']);
	});

	it('runs only its own scripts (SvelteKit adds the start script\'s hash)', () => {
		expect(csp['script-src']).toEqual(['self']);
		expect(csp['object-src']).toEqual(['none']);
		expect(csp['base-uri']).toEqual(['self']);
		expect(csp['form-action']).toEqual(['self']);
	});

	it('allows https images, own fonts, and inline style attributes', () => {
		expect(csp['img-src']).toEqual(['self', 'https:']);
		expect(csp['font-src']).toEqual(['self']);
		expect(csp['style-src']).toEqual(['self', 'unsafe-inline']);
	});

	it('leaves frame-ancestors to _headers (a meta tag cannot carry it)', () => {
		expect(Object.keys(csp)).not.toContain('frame-ancestors');
	});

	it('needs the API origin', () => {
		expect(() => shellCsp('')).toThrow();
	});
});

// Guard: a cross-origin shell only works if every call goes to the API name with the cookie.
const SRC = path.resolve(__dirname, '../..');

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const full = path.join(dir, name);
		if (statSync(full).isDirectory()) return name === 'tests' ? [] : sourceFiles(full);
		if (!/\.(ts|svelte)$/.test(name) || /\.test\.ts$/.test(name) || full.endsWith(path.join('api', 'apiUrl.ts'))) return [];
		return [full];
	});
}

function codeLines(text: string): string[] {
	return text.split('\n').map((line) => {
		const t = line.trim();
		return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*') || t.startsWith('<!--') ? '' : line;
	});
}

/** The text of each `fetch(…)` / `fetchFn(…)` call, up to its closing parenthesis. */
function fetchCalls(code: string): string[] {
	const calls: string[] = [];
	const re = /\b(fetch|fetchFn)\(/g;
	for (let m = re.exec(code); m; m = re.exec(code)) {
		let depth = 0;
		let i = m.index + m[0].length - 1;
		for (; i < code.length; i++) {
			if (code[i] === '(') depth++;
			else if (code[i] === ')' && --depth === 0) break;
		}
		calls.push(code.slice(m.index, i + 1));
	}
	return calls;
}

describe('every API call in the shell (NEWS-423 guard)', () => {
	const files = sourceFiles(SRC);

	it('builds its address with apiUrl, never a bare /api path', () => {
		const bare = files.flatMap((file) =>
			codeLines(readFileSync(file, 'utf8'))
				.map((line, i) => ({ line, i }))
				.filter(({ line }) => /(?<!apiUrl\()['"`]\/api/.test(line))
				.map(({ i }) => `${path.relative(SRC, file)}:${i + 1}`),
		);
		expect(bare).toEqual([]);
	});

	it('opens the live stream with the session cookie', () => {
		const sources = files.flatMap((file) =>
			[...readFileSync(file, 'utf8').matchAll(/new EventSource\(([^)]*)\)/g)].map((m) => ({ file, args: m[1] })),
		);
		expect(sources.length).toBeGreaterThan(0);
		for (const { file, args } of sources) expect(args, path.relative(SRC, file)).toContain('withCredentials: true');
	});

	it('sends the session cookie (credentials or the shared read-marker init)', () => {
		const missing = files.flatMap((file) => {
			const code = codeLines(readFileSync(file, 'utf8')).join('\n');
			return fetchCalls(code)
				.filter((call) => !/credentials:\s*'include'|markerPutInit\(/.test(call))
				.map((call) => `${path.relative(SRC, file)}: ${call.split('\n')[0]}`);
		});
		expect(missing).toEqual([]);
	});
});
