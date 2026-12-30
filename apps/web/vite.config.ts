import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { buildApiBase } from './apiBase.js';

// `npm run dev` runs the server on :3001 and this dev server on :5173. The proxy
// sends the shell's /api calls to the server, so the pages work with the session cookie.
// /mcp and the sign-in for Claude's apps (NEWS-545) go there too, so both work in development.
// NEWS-423: the static (Cloudflare) build fixes PUBLIC_API_BASE into the build; the default
// build keeps /api on its own origin. A missing or bad value stops a static build.
export default defineConfig({
	plugins: [sveltekit()],
	define: {
		__INFORMED_API_BASE__: JSON.stringify(buildApiBase(process.env)),
	},
	server: {
		proxy: {
			'/api': process.env.DEV_API_BASE ?? 'http://localhost:3001',
			'/mcp': process.env.DEV_API_BASE ?? 'http://localhost:3001',
			'/oauth': process.env.DEV_API_BASE ?? 'http://localhost:3001',
			'/.well-known': process.env.DEV_API_BASE ?? 'http://localhost:3001',
			'/healthz': process.env.DEV_API_BASE ?? 'http://localhost:3001',
		},
	},
});
