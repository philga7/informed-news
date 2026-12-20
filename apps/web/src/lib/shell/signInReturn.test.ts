import { describe, expect, it } from 'vitest';
import { safeReturnPath, signInHere, signInHref } from './signInReturn';

const ORIGIN = 'https://news.example';

describe('return after sign-in (NEWS-301)', () => {
	it('links to sign-in with the page to come back to', () => {
		expect(signInHref('/shell/story/s1?entry=e2&from=telegram')).toBe(
			'/shell/sign-in?next=%2Fshell%2Fstory%2Fs1%3Fentry%3De2%26from%3Dtelegram',
		);
		expect(signInHref('/shell')).toBe('/shell/sign-in');
		expect(signInHref('//evil.example/x')).toBe('/shell/sign-in');
	});

	it('follows a path on this site, keeping its query and fragment', () => {
		expect(safeReturnPath('/shell/story/s1?entry=e2&from=telegram', ORIGIN)).toBe(
			'/shell/story/s1?entry=e2&from=telegram',
		);
		expect(safeReturnPath('/shell/story/grok%3As?entry=e#top', ORIGIN)).toBe('/shell/story/grok%3As?entry=e#top');
	});

	it('refuses anything that could leave the site, and a missing or blank value', () => {
		for (const next of [
			null,
			'',
			'shell/story/s1',
			'//evil.example/shell',
			'/\\evil.example',
			'\\\\evil.example',
			'https://evil.example/shell',
			`${ORIGIN}/shell`,
			'javascript:alert(1)',
			'/shell\n/x',
			'/%0a/x\u0000',
			'/shell/sign-in?next=/shell',
			// Dot segments collapse during URL clean-up; the result must still be a path here.
			'/.//evil.example/x',
			'/..//evil.example',
			'/shell/..//evil.example',
			'/%2e//evil.example',
			'/shell/sign-in/',
			'/SHELL/Sign-In',
		]) {
			expect(safeReturnPath(next, ORIGIN), String(next)).toBeNull();
		}
	});

	it('returns to the Stories and Sources pages with their query (NEWS-341, NEWS-342)', () => {
		expect(signInHref('/shell/stories?category=el')).toBe(`/shell/sign-in?next=${encodeURIComponent('/shell/stories?category=el')}`);
		expect(signInHref('/shell/sources')).toBe(`/shell/sign-in?next=${encodeURIComponent('/shell/sources')}`);
	});
});

describe('signInHere (NEWS-465)', () => {
	it('links to sign-in with the page being viewed, and bare from Home or the sign-in page', () => {
		window.history.pushState({}, '', '/shell/topics/iran?story=a');
		expect(signInHere()).toBe(`/shell/sign-in?next=${encodeURIComponent('/shell/topics/iran?story=a')}`);
		window.history.pushState({}, '', '/shell');
		expect(signInHere()).toBe('/shell/sign-in');
		window.history.pushState({}, '', '/shell/sign-in?next=%2Fshell');
		expect(signInHere()).toBe('/shell/sign-in');
		window.history.pushState({}, '', '/');
	});
});
