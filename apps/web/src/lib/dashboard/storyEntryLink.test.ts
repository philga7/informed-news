import { describe, expect, it } from 'vitest';
import {
	acceptMorningMessage,
	buildMorningMessage,
	entryHighlightId,
	fromTelegramLink,
	parseStoryEntryLink,
	storyEntryPath,
} from './storyEntryLink';

const ORIGIN = 'https://news.example';
const STORY = 'grok:story:iran';
const ENTRY = 'grok:entry:9';
const PATH = '/shell/story/grok%3Astory%3Airan?entry=grok%3Aentry%3A9';
const HREF = `${ORIGIN}${PATH}`;
/** A Telegram link is the entry link plus `from=telegram` (NEWS-301). */
const TG_HREF = `${HREF}&from=telegram`;
const LINE = 'Iran talks: a new proposal';
const MESSAGE = `${LINE}\n${TG_HREF}`;

describe('parseStoryEntryLink', () => {
	it('reads a story-entry link as the story id and the entry id', () => {
		expect(parseStoryEntryLink(HREF)).toEqual({ storyId: STORY, entryId: ENTRY });
		expect(parseStoryEntryLink(PATH)).toEqual({ storyId: STORY, entryId: ENTRY });
		expect(parseStoryEntryLink('/shell/story/s1?entry=e2')).toEqual({ storyId: 's1', entryId: 'e2' });
	});

	it('rejects a link that is missing an entry, or whose entry is not an id', () => {
		expect(parseStoryEntryLink('/shell/story/s1')).toBeNull();
		expect(parseStoryEntryLink('/shell/story/s1?entry=')).toBeNull();
		expect(parseStoryEntryLink('/shell/story/s1?entry=%20')).toBeNull();
		expect(parseStoryEntryLink('/shell/story/s1?entry=not%20an%20id')).toBeNull();
		expect(parseStoryEntryLink('/shell/story/s1?entry=e2&entry=e3')).toBeNull();
		expect(parseStoryEntryLink('/shell/story/has%20space?entry=e2')).toBeNull();
		expect(parseStoryEntryLink('/shell?entry=e2')).toBeNull();
		expect(parseStoryEntryLink('https://news.example/shell/story/s1?entry=e2&utm=1')).toBeNull();
		expect(parseStoryEntryLink('https://news.example/shell/story/s1?entry=e2#top')).toBeNull();
		expect(parseStoryEntryLink('javascript:alert(1)')).toBeNull();
	});
});

describe('Telegram links (NEWS-301)', () => {
	it('reads a story-entry link that also carries from=telegram', () => {
		expect(parseStoryEntryLink(TG_HREF)).toEqual({ storyId: STORY, entryId: ENTRY });
		expect(parseStoryEntryLink('/shell/story/s1?entry=e2&from=telegram')).toEqual({ storyId: 's1', entryId: 'e2' });
		expect(parseStoryEntryLink('/shell/story/s1?entry=e2&from=email')).toBeNull();
		expect(parseStoryEntryLink('/shell/story/s1?entry=e2&from=telegram&from=telegram')).toBeNull();
	});

	it('marks a story page opened from Telegram only by exactly one from=telegram on an entry link for it', () => {
		expect(fromTelegramLink(`http://localhost/shell/story/s1?entry=e2&from=telegram`, 's1')).toBe(true);
		expect(fromTelegramLink(`http://localhost/shell/story/s1?from=telegram&entry=e2#x`, 's1')).toBe(true);
		expect(fromTelegramLink(`http://localhost/shell/story/s1?entry=e2`, 's1')).toBe(false);
		expect(fromTelegramLink(`http://localhost/shell/story/s1?from=telegram`, 's1')).toBe(false);
		expect(fromTelegramLink(`http://localhost/shell/story/s1?entry=e2&from=Telegram`, 's1')).toBe(false);
		expect(fromTelegramLink(`http://localhost/shell/story/s1?entry=e2&from=telegram&from=telegram`, 's1')).toBe(false);
		expect(fromTelegramLink(`http://localhost/shell/story/s9?entry=e2&from=telegram`, 's1')).toBe(false);
		expect(fromTelegramLink('not a url', 's1')).toBe(false);
	});
});

describe('entryHighlightId', () => {
	it('names the entry only when the link is for this story', () => {
		expect(entryHighlightId(`http://localhost${PATH}`, STORY)).toBe(ENTRY);
		expect(entryHighlightId('http://localhost/shell/story/story-1?entry=e2', 'story-1')).toBe('e2');
		expect(entryHighlightId('http://localhost/shell/story/story-1?entry=', 'story-1')).toBeNull();
		expect(entryHighlightId('http://localhost/shell/story/story-1?entry=not%20an%20id', 'story-1')).toBeNull();
		expect(entryHighlightId('http://localhost/shell/story/story-1', 'story-1')).toBeNull();
		expect(entryHighlightId('http://localhost/shell/story/other?entry=e2', 'story-1')).toBeNull();
		expect(entryHighlightId(`http://localhost${PATH}`, 'grok%3Astory%3Airan')).toBe(ENTRY);
		expect(entryHighlightId('http://localhost/shell/story/s1?entry=e2&utm_source=tg', 's1')).toBe('e2');
		expect(entryHighlightId('http://localhost/shell/story/s1?entry=e2#top', 's1')).toBe('e2');
		expect(entryHighlightId('http://localhost/shell/story/s1?entry=e2&entry=e3', 's1')).toBeNull();
	});
});

describe('story entry path', () => {
	it('builds the path the story page already honors', () => {
		expect(storyEntryPath(STORY, ENTRY)).toBe(PATH);
		expect(storyEntryPath('s1', 'e2')).toBe('/shell/story/s1?entry=e2');
		expect(storyEntryPath('a.b', 'e2')).toBe('/shell/story/a.b?entry=e2');
		expect(storyEntryPath('bad id', 'e2')).toBeNull();
		expect(storyEntryPath('s1', '')).toBeNull();
		expect(storyEntryPath('.', 'e2')).toBeNull();
		expect(storyEntryPath('..', 'e2')).toBeNull();
		expect(storyEntryPath('...', 'e2')).toBeNull();
	});
});

describe('morning message', () => {
	it('builds one line plus the story-entry link', () => {
		expect(buildMorningMessage({ line: LINE, origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBe(MESSAGE);
		expect(buildMorningMessage({ line: LINE, origin: `${ORIGIN}/`, storyId: STORY, entryId: ENTRY })).toBe(MESSAGE);
	});

	it('accepts that message and returns the line and the entry', () => {
		expect(acceptMorningMessage(MESSAGE, ORIGIN)).toEqual({
			line: LINE,
			href: TG_HREF,
			storyId: STORY,
			entryId: ENTRY,
		});
	});

	it('needs the Telegram mark on the link, and only that one extra key (NEWS-301)', () => {
		expect(acceptMorningMessage(`${LINE}\n${HREF}`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\n${HREF}&from=email`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\n${TG_HREF}&x=1`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\n${ORIGIN}/shell/story/grok%3Astory%3Airan?from=telegram&entry=grok%3Aentry%3A9`, ORIGIN)).toBeNull();
	});

	it('rejects a message that is not one line plus that site link', () => {
		const tooLong = 'x'.repeat(201);
		expect(buildMorningMessage({ line: '', origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBeNull();
		expect(buildMorningMessage({ line: tooLong, origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBeNull();
		expect(buildMorningMessage({ line: '  padded', origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBeNull();
		expect(acceptMorningMessage(MESSAGE, 'https://other.example')).toBeNull();
		expect(acceptMorningMessage(LINE, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\n${PATH}`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\nhttps://other.example${PATH}`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\n${TG_HREF}\nextra`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\r\n${TG_HREF}`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${LINE}\nhttps://news.example/shell`, ORIGIN)).toBeNull();
		expect(
			acceptMorningMessage(
				`${LINE}\nhttps://news.example/shell/story/grok:story:iran?entry=grok:entry:9`,
				ORIGIN,
			),
		).toBeNull();
		expect(acceptMorningMessage(` \n${TG_HREF}`, ORIGIN)).toBeNull();
		expect(buildMorningMessage({ line: LINE, origin: ORIGIN, storyId: '..', entryId: 'e2' })).toBeNull();
		expect(acceptMorningMessage(`${LINE}\n${ORIGIN}/shell/story/..?entry=e2`, ORIGIN)).toBeNull();
		expect(acceptMorningMessage(`${MESSAGE}\n`, ORIGIN)).toBeNull();
		const exact = 'x'.repeat(200);
		expect(buildMorningMessage({ line: exact, origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBe(
			`${exact}\n${TG_HREF}`,
		);
		const atCap = '\u{1F600}'.repeat(100);
		expect(atCap).toHaveLength(200);
		expect(buildMorningMessage({ line: atCap, origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBe(
			`${atCap}\n${TG_HREF}`,
		);
		const over = '\u{1F600}'.repeat(101);
		expect(over).toHaveLength(202);
		expect(buildMorningMessage({ line: over, origin: ORIGIN, storyId: STORY, entryId: ENTRY })).toBeNull();
	});
});
