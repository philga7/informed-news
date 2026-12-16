import { defineConfig } from 'vitest/config';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import path from 'path';

export default defineConfig({
	plugins: [sveltekit(), svelteTesting()],
	// NEWS-423: unit tests always run with calls on the shell's own origin.
	define: { __INFORMED_API_BASE__: JSON.stringify('') },
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		exclude: ['src/**/*.integration.test.{js,ts}'],
		environment: 'jsdom',
		globals: true,
		setupFiles: ['./src/tests/setup.ts'],
		alias: {
			$lib: path.resolve('./src/lib'),
			'$app/environment': path.resolve('./src/tests/app-environment.ts'),
		},
	},
	resolve: {
		alias: {
			$lib: path.resolve('./src/lib'),
			'$app/environment': path.resolve('./src/tests/app-environment.ts'),
		},
		conditions: ['browser'],
	},
	ssr: {
		noExternal: true,
	},
});
