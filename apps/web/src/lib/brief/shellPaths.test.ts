import { describe, expect, it } from 'vitest';
import { shellOwnsPath } from './shellPaths';

describe('shellOwnsPath', () => {
	it('is true for the dashboard, the Brief, /shell, and /latest paths', () => {
		const owned = [
			'/',
			'/brief',
			'/brief/',
			'/shell',
			'/shell/',
			'/shell/deep',
			'/latest',
			'/latest/world',
			'/latest/world/1',
			'/how-it-works',
			'/how-it-works/',
		];
		for (const pathname of owned) {
			expect(shellOwnsPath(pathname), pathname).toBe(true);
		}
	});

	it('is false for lookalikes and non-shell routes', () => {
		const notOwned = [
			'',
			'/shellish',
			'/briefish',
			'/brief/extra',
			'/latestish',
			'/how-it-works/extra',
			'/how-it-worksish',
			'/topics',
			'/transparency',
			'/filtered',
			'/feedback',
			'/contribute',
			'/radar',
			'/api',
			'/healthz',
			'/map',
			'/signals',
			'/finance',
			'/situation',
			'/listen',
			'/desk',
			'/2026-09-30/world',
			'/api/fetch',
		];
		for (const pathname of notOwned) {
			expect(shellOwnsPath(pathname), pathname).toBe(false);
		}
	});
});
