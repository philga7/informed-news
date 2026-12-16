import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { resolveApiBase } from './apiBase.js';

// `npm run dev` runs the server on :3001 and this dev server on :5173. The proxy
// sends the shell's /api calls to the server, so the pages work with the session cookie.
// NEWS-423: PUBLIC_API_BASE (empty by default) is fixed into the build; the Cloudflare
// build sets it to the API's public name. A bad value stops the build.
export default defineConfig({
	plugins: [sveltekit()],
	define: {
		__INFORMED_API_BASE__: JSON.stringify(resolveApiBase(process.env.PUBLIC_API_BASE)),
	},
	server: {
		proxy: { '/api': process.env.DEV_API_BASE ?? 'http://localhost:3001' },
	},
});
