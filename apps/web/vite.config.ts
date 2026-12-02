import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// `npm run dev` runs the server on :3001 and this dev server on :5173. The proxy
// sends the shell's /api calls to the server, so the pages work with the session cookie.
export default defineConfig({
	plugins: [sveltekit()],
	server: {
		proxy: { '/api': process.env.DEV_API_BASE ?? 'http://localhost:3001' },
	},
});
