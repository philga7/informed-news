/**
 * NEWS-423: every API and stream address goes through `apiUrl`, so one build-time
 * setting (`PUBLIC_API_BASE`, checked by `apiBase.js`) points the shell at the API.
 * Empty keeps calls on the shell's own origin (`/api…`): the VPS build and Vite dev.
 * Cross-origin calls need credentials: `fetch` passes `credentials: 'include'` and
 * the stream opens with `withCredentials: true`.
 */
declare const __INFORMED_API_BASE__: string;

export const API_BASE: string = typeof __INFORMED_API_BASE__ === 'string' ? __INFORMED_API_BASE__ : '';

export function apiUrl(path: string, base: string = API_BASE): string {
	if (!/^\/api(\/|\?|$)/.test(path)) throw new Error(`apiUrl takes an /api path, got ${path}`);
	return base === '' ? path : `${base}${path}`;
}

/** The API's health read, outside /api. It carries the planned-maintenance notice (NEWS-450, NEWS-462). */
export function healthzUrl(base: string = API_BASE): string {
	return `${base}/healthz`;
}

/** Where an AI assistant connects (NEWS-544), in full: it is copied into another program. */
export function mcpUrl(base: string = API_BASE): string {
	return `${base === '' ? location.origin : base}/mcp`;
}
