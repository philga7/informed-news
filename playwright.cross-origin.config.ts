import { defineConfig, devices } from '@playwright/test';
import { E2E_XO_API_PORT, E2E_XO_DATA_DIR, E2E_XO_SHELL_PORT } from './e2e/stack/config.mjs';

// NEWS-423: the static shell and the API on two origins (e2e/stack/start-cross-origin.mjs).
// Needs a scratch Postgres: E2E_POSTGRES_SCRATCH=yes and E2E_POSTGRES_PASSWORD (and
// E2E_POSTGRES_HOST/PORT/USER if not the defaults). Local only, like the main e2e config. Run: npm run test:e2e:cross-origin
const baseURL = `http://localhost:${E2E_XO_SHELL_PORT}`;
const chrome = process.env.E2E_CHROME_PATH;

export default defineConfig({
	testDir: './e2e/cross-origin',
	fullyParallel: false,
	forbidOnly: !!process.env.CI,
	workers: 1,
	timeout: 120_000,
	use: { baseURL, trace: 'on-first-retry' },
	projects: [
		{
			name: 'chromium',
			use: {
				...devices['Desktop Chrome'],
				...(chrome ? { launchOptions: { executablePath: chrome, args: ['--no-sandbox'] } } : {}),
			},
		},
	],
	webServer: {
		command: 'node e2e/stack/start-cross-origin.mjs',
		url: baseURL,
		reuseExistingServer: false,
		timeout: 240_000,
		env: {
			...Object.fromEntries(
				Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
			),
			E2E_XO_API_PORT: String(E2E_XO_API_PORT),
			E2E_XO_SHELL_PORT: String(E2E_XO_SHELL_PORT),
			E2E_XO_DATA_DIR,
		},
	},
});
