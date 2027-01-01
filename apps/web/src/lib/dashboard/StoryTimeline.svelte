<script lang="ts" module>
	import { apiUrl } from '$lib/api/apiUrl';
	/**
	 * Story body for /shell/story/<id>. The page owns the header and the load.
	 * An account writes one openedAt on load. readUpTo follows only after the
	 * new block is passed. The loaded "you last opened" line stays as the GET sent it.
	 * Chips, "New only" and paging (NEWS-280) only choose which entries are drawn.
	 */

	import { isEntryLabel, type EntryLabel } from './entryLabels';
	import LabelExplainer from './LabelExplainer.svelte';
	import { reportHref } from './reportLink';
	import { isRemovedStub, liveRows, operatorRemovalText, type RemovedStub } from './removal';
	import { entryCount } from './WhatChanged.svelte';

	export type TimelineCitation = { outlet: string; url: string | null };
	export type TimelineTag = { slug: string; name: string };
	export type TimelineCategory = { id: string; name: string };
	export type TimelineRole = 'hub' | 'branch';
	export type TimelineStatus = 'developing' | 'active' | 'stalled' | 'waiting' | 'closed';
	export type TimelinePrecision = 'time' | 'day';

	export type TimelineEntry = {
		id: string;
		occurredAt: string;
		occurredUntil: string | null;
		precision: TimelinePrecision;
		label: EntryLabel;
		headline: string;
		body: string | null;
		changes: string[];
		citations: TimelineCitation[];
		/** Its primary records as the server sends them (NEWS-515): read with `readArtifacts`. */
		artifacts?: unknown;
		tags: TimelineTag[];
		/** The entry this one corrects, or null (NEWS-265). */
		corrects?: string | null;
		/** The live entry that corrects this one, or null. */
		correctedBy?: string | null;
	};

	export type Timeline = {
		/** When a closed story was closed (NEWS-404); only on a closed story. */
		closedAt?: string;
		id: string;
		role: TimelineRole;
		status: TimelineStatus;
		title: string;
		nowSummary: string | null;
		nowUpdatedAt: string | null;
		cadence: string | null;
		hubId: string | null;
		hubTitle: string | null;
		/** False when a reader's hub is removed: the hub name shows without a link (NEWS-337). */
		hubLink?: false;
		categories: TimelineCategory[];
		private: boolean;
		/** The admin's unpublished story (NEWS-522); the page shows its draft bar. */
		draft?: true;
		hasAccount: boolean;
		followState: 'follow' | 'hide' | null;
		readUpTo: string | null;
		lastOpenedAt: string | null;
		unchangedNote: string | null;
		earlierSummary: string | null;
		/** Newest first. A removed entry is a stub in its old place. */
		entries: (TimelineEntry | RemovedStub)[];
		/** True when this session may write this private story (NEWS-343): the owner, signed in by email. */
		writable?: boolean;
	};

	/**
	 * The correction lines under an entry (NEWS-343): what it corrects, and that a later
	 * entry corrects it. Entries are never rewritten, so both stay on the record.
	 */
	export function correctionLines(
		entry: Pick<TimelineEntry, 'corrects' | 'correctedBy'>,
		entries: readonly (TimelineEntry | RemovedStub)[],
	): string[] {
		const lines: string[] = [];
		if (typeof entry.corrects === 'string' && entry.corrects !== '') {
			const target = entries.find((item) => item.id === entry.corrects);
			const headline = target !== undefined && !isRemovedStub(target) ? target.headline : null;
			lines.push(headline === null ? 'Corrects an earlier entry' : `Corrects: ${headline}`);
		}
		if (typeof entry.correctedBy === 'string' && entry.correctedBy !== '') {
			lines.push('Corrected by a later entry');
		}
		return lines;
	}

	const DOT = '\u00B7';
	const CAUGHT_UP = '\u2713 Caught up.';
	const HOME = '\u2190 Home';
	const ARROW = '\u2197';

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function isStringOrNull(value: unknown): value is string | null {
		return typeof value === 'string' || value === null;
	}

	function isCitation(value: unknown): value is TimelineCitation {
		return isRecord(value) && typeof value.outlet === 'string' && isStringOrNull(value.url);
	}

	function isTag(value: unknown): value is TimelineTag {
		return isRecord(value) && typeof value.slug === 'string' && typeof value.name === 'string';
	}

	function isCategory(value: unknown): value is TimelineCategory {
		return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string';
	}

	function isEntry(value: unknown): value is TimelineEntry {
		if (!isRecord(value)) return false;
		if (typeof value.id !== 'string' || typeof value.occurredAt !== 'string') return false;
		if (!isStringOrNull(value.occurredUntil)) return false;
		if (value.precision !== 'time' && value.precision !== 'day') return false;
		if (!isEntryLabel(value.label)) return false;
		if (typeof value.headline !== 'string' || !isStringOrNull(value.body)) return false;
		if (!Array.isArray(value.changes) || !value.changes.every((item) => typeof item === 'string')) {
			return false;
		}
		if (!Array.isArray(value.citations) || !value.citations.every(isCitation)) return false;
		if (!Array.isArray(value.tags) || !value.tags.every(isTag)) return false;
		return true;
	}

	export function isTimeline(value: unknown): value is Timeline & { ok: true } {
		if (!isRecord(value) || value.ok !== true) return false;
		if (typeof value.id !== 'string' || typeof value.title !== 'string') return false;
		if (value.role !== 'hub' && value.role !== 'branch') return false;
		if (
			value.status !== 'developing' &&
			value.status !== 'active' &&
			value.status !== 'stalled' &&
			value.status !== 'waiting' &&
			value.status !== 'closed'
		) {
			return false;
		}
		if (value.closedAt !== undefined && typeof value.closedAt !== 'string') return false;
		if (!isStringOrNull(value.nowSummary) || !isStringOrNull(value.nowUpdatedAt)) return false;
		if (!isStringOrNull(value.cadence) || !isStringOrNull(value.hubId) || !isStringOrNull(value.hubTitle)) {
			return false;
		}
		if (value.hubLink !== undefined && value.hubLink !== false) return false;
		if (!Array.isArray(value.categories) || !value.categories.every(isCategory)) return false;
		if (typeof value.private !== 'boolean' || typeof value.hasAccount !== 'boolean') return false;
		if (value.followState !== 'follow' && value.followState !== 'hide' && value.followState !== null) {
			return false;
		}
		if (!isStringOrNull(value.readUpTo) || !isStringOrNull(value.lastOpenedAt)) return false;
		if (!isStringOrNull(value.unchangedNote) || !isStringOrNull(value.earlierSummary)) return false;
		if (!Array.isArray(value.entries) || !value.entries.every((item) => isRemovedStub(item) || isEntry(item))) return false;
		return true;
	}

	function statusWord(status: TimelineStatus): string {
		switch (status) {
			case 'developing':
				return 'Developing';
			case 'active':
				return 'Active';
			case 'stalled':
				return 'Stalled';
			case 'waiting':
				return 'Waiting';
			case 'closed':
				return 'Closed';
			default: {
				const unexpected: never = status;
				return unexpected;
			}
		}
	}

	function branchMark(role: TimelineRole): 'Branch' | null {
		switch (role) {
			case 'branch':
				return 'Branch';
			case 'hub':
				return null;
			default: {
				const unexpected: never = role;
				return unexpected;
			}
		}
	}

	function readerMonthDay(iso: string): string {
		const date = new Date(iso);
		const showYear = date.getFullYear() !== new Date().getFullYear();
		return date.toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
			...(showYear ? { year: 'numeric' } : {}),
		});
	}

	function utcMonthDay(iso: string): string {
		const date = new Date(iso);
		const showYear = date.getUTCFullYear() !== new Date().getUTCFullYear();
		return date.toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
			timeZone: 'UTC',
			...(showYear ? { year: 'numeric' } : {}),
		});
	}

	export type WhenOptions = {
		/** Defaults to the current time. Decides whether the year is shown. */
		now?: Date;
		/** Defaults to the reader's zone. Tests pass a fixed zone. */
		timeZone?: string;
		/** Defaults to the reader's locale. */
		locale?: string;
	};

	function yearIn(date: Date, timeZone: string | undefined, locale: string | undefined): string {
		return date.toLocaleDateString(locale, { year: 'numeric', timeZone });
	}

	/** "Thu Nov 12", with the year added when it is not the current year in that zone. */
	function weekdayDate(date: Date, now: Date, timeZone: string | undefined, locale: string | undefined): string {
		const weekday = date.toLocaleDateString(locale, { weekday: 'short', timeZone });
		const showYear = yearIn(date, timeZone, locale) !== yearIn(now, timeZone, locale);
		const monthDay = date.toLocaleDateString(locale, {
			month: 'short',
			day: 'numeric',
			timeZone,
			...(showYear ? { year: 'numeric' } : {}),
		});
		return `${weekday} ${monthDay}`;
	}

	function zonePart(date: Date, style: 'shortGeneric' | 'short', timeZone: string | undefined, locale: string | undefined): string | null {
		try {
			const parts = new Intl.DateTimeFormat(locale, { timeZoneName: style, timeZone }).formatToParts(date);
			return parts.find((part) => part.type === 'timeZoneName')?.value ?? null;
		} catch {
			return null;
		}
	}

	/** Short zone name: "ET" or "PT" where one exists, else "GMT", "UTC", "GMT+1". Never a long name. */
	export function shortZoneName(date: Date, timeZone?: string, locale?: string): string | null {
		const generic = zonePart(date, 'shortGeneric', timeZone, locale);
		if (generic !== null && /^[A-Z]{2,4}$/.test(generic)) return generic;
		const short = zonePart(date, 'short', timeZone, locale);
		if (short !== null && !/\s/.test(short)) return short;
		return null;
	}

	/** "9:00 PM ET": local time with the short zone name. */
	function clockWithZone(date: Date, timeZone: string | undefined, locale: string | undefined): string {
		const clock = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone });
		const zone = shortZoneName(date, timeZone, locale);
		return zone === null ? clock : `${clock} ${zone}`;
	}

	/** "Wed 10:00 PM ET": weekday, clock and short zone. Shared by the facts line and the divider. */
	function openedAtText(iso: string): string {
		const opened = new Date(iso);
		const weekday = opened.toLocaleDateString(undefined, { weekday: 'short' });
		return `${weekday} ${clockWithZone(opened, undefined, undefined)}`;
	}

	/** "Wed Dec 30, 9:20 PM ET". */
	function dateClock(iso: string): string {
		const date = new Date(iso);
		return `${weekdayDate(date, new Date(), undefined, undefined)}, ${clockWithZone(date, undefined, undefined)}`;
	}

	/**
	 * Date column for one entry: the date, then the local time with a short zone name.
	 * A day-precision entry keeps its UTC date and has no clock. No relative age.
	 */
	export function entryWhen(
		item: Pick<TimelineEntry, 'occurredAt' | 'precision'>,
		options: WhenOptions = {},
	): { date: string; clock: string | null } {
		const date = new Date(item.occurredAt);
		const now = options.now ?? new Date();
		switch (item.precision) {
			case 'day':
				return { date: weekdayDate(date, now, 'UTC', options.locale), clock: null };
			case 'time':
				return {
					date: weekdayDate(date, now, options.timeZone, options.locale),
					clock: clockWithZone(date, options.timeZone, options.locale),
				};
			default: {
				const unexpected: never = item.precision;
				return unexpected;
			}
		}
	}

	function sinceDate(item: Pick<TimelineEntry, 'occurredAt' | 'precision'>): string {
		switch (item.precision) {
			case 'day':
				return utcMonthDay(item.occurredAt);
			case 'time':
				return readerMonthDay(item.occurredAt);
			default: {
				const unexpected: never = item.precision;
				return unexpected;
			}
		}
	}

	function factsLine(story: Timeline): string {
		const parts: string[] = [];
		if (story.nowUpdatedAt !== null) parts.push(`Updated ${clockWithZone(new Date(story.nowUpdatedAt), undefined, undefined)}`);
		if (story.cadence !== null && story.cadence.trim() !== '') parts.push(story.cadence);
		const entries = liveRows<TimelineEntry>(story.entries);
		const oldest = entries[entries.length - 1];
		if (oldest) parts.push(`${entryCount(entries.length)} since ${sinceDate(oldest)}`);
		if (story.lastOpenedAt !== null) parts.push(`you last opened ${openedAtText(story.lastOpenedAt)}`);
		return parts.join(` ${DOT} `);
	}

	function isCaughtUp(story: Timeline): boolean {
		const [first] = liveRows<TimelineEntry>(story.entries);
		if (!story.hasAccount || story.readUpTo === null || first === undefined) return false;
		const newest = new Date(first.occurredAt).getTime();
		const mark = new Date(story.readUpTo).getTime();
		if (!Number.isFinite(newest) || !Number.isFinite(mark)) return false;
		return newest <= mark;
	}

	function dividerLabel(story: Timeline): string {
		if (story.lastOpenedAt === null) return 'you last opened this story';
		return `you last opened this story ${DOT} ${openedAtText(story.lastOpenedAt)}`;
	}

	function hasBody(body: string | null): boolean {
		return body !== null && /\S/.test(body);
	}

	function hasCitationUrl(url: string | null): url is string {
		if (url === null) return false;
		return /^https?:\/\//i.test(url.trim());
	}
</script>

<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { closedDate } from './relativeTime';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';
	import { SHELL_NAV, STORIES_HREF } from '$lib/shell/shellNav';
	import { storiesHref as storiesPageHref } from '$lib/stories/storyFilters';
	import StoryRail from './StoryRail.svelte';
	import LeadModule from './LeadModule.svelte';
	import NowSummary from './NowSummary.svelte';
	import StoryBranches from './StoryBranches.svelte';
	import SitrepBar from './SitrepBar.svelte';
	import StoryBrief from './StoryBrief.svelte';
	import WhatChanged, { whatChanged } from './WhatChanged.svelte';
	import { artifactTitle, leadPanel, readArtifacts, storyRailVisible, type StoryRail as StoryRailData } from './storyRail';
	import {
		chipsFor,
		dividerIndex,
		filterEntries,
		firstViewCount,
		footerText,
		frontChipKey,
		nextLoadCount,
		type ChipKey,
	} from './storyFilters';
	import {
		FIT_OPEN_MS,
		caughtUpLineAfterWrite,
		fitTimerArmed,
		markerPutInit,
		newEntries,
		newestNewEntry,
		nextWriteDelayMs,
		oldestNewEntry,
		onScreen,
		openedAtBody,
		readUpToAfterPass,
		readUpToOnEntryVisit,
		readUpToOnUserScroll,
		type MarkerWrite,
	} from './timelineClear';
	import { SCROLL_KEYS, trackUserScroll } from './userScroll';

	interface Props {
		timeline: Timeline;
		highlightId: string | null;
		/** Null when the rail read failed. The chart still uses timeline.entries. */
		rail?: StoryRailData | null;
		/** NEWS-534: the operator may unlink an item the site matched. */
		admin?: boolean;
		/** The link carried `from=telegram` (NEWS-301). The page reads it once per load. */
		fromTelegram?: boolean;
		/** Dismiss was pressed: the page drops `from=telegram` from the address. */
		onDismissTelegram?: () => void;
	}

	let { timeline, highlightId, rail = null, admin = false, fromTelegram = false, onDismissTelegram }: Props = $props();

	const storyId = $derived(timeline.id);
	/** Holds this story's id while its NOW or FINAL summary is unfolded; another story starts folded. */
	const unfolded = $derived.by(() => {
		void storyId;
		return new SvelteSet<string>();
	});

	/**
	 * The entry a Telegram link opened, when it is a live entry on this story. A missing
	 * or removed entry gets no banner and no badge (NEWS-301).
	 */
	const telegramEntryId = $derived(
		fromTelegram && highlightId !== null && liveRows<TimelineEntry>(timeline.entries).some((item) => item.id === highlightId)
			? highlightId
			: null,
	);
	/** Dismiss hides the banner only. The badge and the highlight stay for the visit. */
	let bannerDismissed = $state(false);
	const showBanner = $derived(telegramEntryId !== null && !bannerDismissed);
	/** The breadcrumb links Stories, and each category to Stories with it chosen (NEWS-341). */
	const storiesHref = SHELL_NAV.some((item) => item.href === STORIES_HREF) ? storiesPageHref : null;

	// A new Telegram entry on the same page brings the banner back.
	$effect(() => {
		void telegramEntryId;
		untrack(() => {
			bannerDismissed = false;
		});
	});

	function dismissBanner(): void {
		bannerDismissed = true;
		onDismissTelegram?.();
	}
	/** The operator's line above a removed story (NEWS-338). */
	const storyMark = $derived(operatorRemovalText(timeline));

	/** The real entries. Removal lines are drawn, and nothing else counts them. */
	const entries = $derived(liveRows<TimelineEntry>(timeline.entries));
	const showRail = $derived(storyRailVisible(rail, entries));
	/** NEWS-456: the panel the agent marked lead sits above the timeline. */
	const lead = $derived(leadPanel(rail));
	const brief = $derived(rail?.brief ?? null);
	const check = $derived(rail?.check ?? null);
	/** Fronts match a tag on any entry, so the chip exists whatever New only shows. */
	const frontChip = (front: string): ChipKey | null => frontChipKey(front, entries);

	// Local follow state starts at the loaded value and then follows the buttons.
	let follow = $state<'follow' | 'hide' | null>(untrack(() => timeline.followState));
	let followRequest = 0;
	/** Set after a successful clear in this visit. Chips and the divider stay on the loaded marker. */
	let clearedSentence = $state<string | null>(null);
	/** Scrolls this view starts, including scrollIntoView. They must not send readUpTo. */
	let programmaticScroll = 0;
	let afterProgrammaticScroll: (() => void) | null = null;
	/** Set while mounted with an account: a chip, switch or footer click changed the list. */
	let afterListChange: (() => void) | null = null;
	/** The `?entry=` target already scrolled to. A filter that redraws it does not jump again. */
	let jumpedTo: string | null = null;

	// Filter and paging choices live only here: not in the URL, and gone on reload.
	let chipKey = $state<ChipKey>('all');
	let newOnly = $state(false);
	let pagedTo = $state(0);

	// Built from the loaded read place, so NEW stays for the visit. With no stored place, all are new.
	const newIds = $derived(
		new Set(timeline.hasAccount ? newEntries(entries, timeline.readUpTo).map((item) => item.id) : []),
	);
	/** Rows from the top, removal lines included. */
	const loadedCount = $derived(
		Math.min(timeline.entries.length, Math.max(pagedTo, firstViewCount(timeline.entries, newIds, highlightId))),
	);
	const loaded = $derived(timeline.entries.slice(0, loadedCount));
	const loadedEntries = $derived(liveRows<TimelineEntry>(loaded));
	/** What the chips count: the loaded entries, or only the new ones under "New only". */
	const counted = $derived(newOnly ? loadedEntries.filter((item) => newIds.has(item.id)) : loadedEntries);
	/** A removal line matches no chip and is never new, so it shows only under All. */
	const visible = $derived<(TimelineEntry | RemovedStub)[]>(
		chipKey === 'all' && !newOnly ? loaded : filterEntries(counted, chipKey),
	);
	const chips = $derived(chipsFor(entries, counted, chipKey));
	/** False while a filter hides a new entry. Nothing clears then. */
	const everyNewShown = $derived(visible.filter((item) => newIds.has(item.id)).length === newIds.size);
	/**
	 * Under All, the footer counts loaded entries. Under a chip it counts matching
	 * entries, and is gone when no unloaded entry matches (NEWS-326).
	 */
	const footer = $derived.by(() => {
		if (newOnly || loadedCount >= timeline.entries.length) return null;
		const hidden = liveRows<TimelineEntry>(timeline.entries.slice(loadedCount));
		if (chipKey === 'all') {
			return footerText(loadedEntries.length, entries.length, hidden, timeline.earlierSummary);
		}
		const hiddenMatching = filterEntries(hidden, chipKey);
		if (hiddenMatching.length === 0) return null;
		return footerText(
			filterEntries(loadedEntries, chipKey).length,
			filterEntries(entries, chipKey).length,
			hiddenMatching,
			timeline.earlierSummary,
			{ matching: true },
		);
	});

	function choose(key: ChipKey): void {
		if (key === chipKey) return;
		chipKey = key;
		afterListChange?.();
	}

	/** A tapped front (NEWS-456): its chip, with New only off, and the timeline brought into view. */
	function pickFront(key: ChipKey): void {
		if (newOnly) newOnly = false;
		if (key !== chipKey) chipKey = key;
		afterListChange?.();
		const section = document.querySelector('section.timeline');
		if (section instanceof HTMLElement && typeof section.scrollIntoView === 'function') {
			section.scrollIntoView({ block: 'start' });
		}
	}

	/**
	 * An entry the brief (NEWS-482) or the state line (NEWS-523) cites: its link opens the page on that entry. A filter that hides
	 * the entry is cleared, and a second click on the same one jumps again, as its address is
	 * already open.
	 */
	async function openCited(event: MouseEvent, entryId: string): Promise<void> {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		const again = highlightId === entryId;
		if (again) event.preventDefault();
		if (!visible.some((item) => item.id === entryId)) {
			newOnly = false;
			chipKey = 'all';
			afterListChange?.();
		}
		if (!again) return;
		await tick();
		afterListChange?.();
		document.querySelector(`[data-entry-id="${escapeAttr(entryId)}"]`)?.scrollIntoView({ block: 'nearest' });
	}

	function toggleNewOnly(): void {
		newOnly = !newOnly;
		afterListChange?.();
	}

	/**
	 * 10 more entries, or under a chip on until one more matches (NEWS-326). When that
	 * removes the footer, focus moves to the first newly shown entry rather than the page.
	 * Focus is not a scroll the reader made: afterListChange holds the clearing rules.
	 */
	async function showMore(): Promise<void> {
		const before = new Set(visible.map((item) => item.id));
		pagedTo = nextLoadCount(timeline.entries, loadedEntries.length, chipKey);
		afterListChange?.();
		await tick();
		if (footer !== null) return;
		const first = visible.find((item) => !before.has(item.id));
		if (!first) return;
		const el = document.querySelector(`[data-entry-id="${escapeAttr(first.id)}"]`);
		if (el instanceof HTMLElement) el.focus();
	}

	function escapeAttr(value: string): string {
		if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
		return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
	}

	onMount(() => {
		if (!timeline.hasAccount) return;

		let alive = true;
		let bottomBefore = 0;
		let frame = 0;
		let settleFrame = 0;
		let lastWriteAt: number | null = null;
		let writeTimer: number | null = null;
		let fitTimer: number | null = null;
		let sawOpen = false;
		let sawRead = false;
		/** `?entry=` visits only: each end of the new block has been on screen (NEWS-300). */
		let sawNewest = false;
		let sawOldest = false;
		/** Where the page stood after its own last scroll (the jump, a redraw). */
		let settledTop = 0;
		const queue: MarkerWrite[] = [];

		const scrollRoot = (): HTMLElement => {
			if (document.scrollingElement instanceof HTMLElement) return document.scrollingElement;
			return document.documentElement;
		};

		/**
		 * How far the rail hangs below the timeline column. Clearing still
		 * measures the timeline, so a tall rail does not turn a short page
		 * into one that must be scrolled, and a `?entry=` visit can still
		 * reach Caught up.
		 */
		const railOverhang = (): number => {
			const rail = document.querySelector('.story-rail');
			const main = document.querySelector('.story-main');
			if (!(rail instanceof HTMLElement) || !(main instanceof HTMLElement)) return 0;
			const extra = rail.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom;
			return Number.isFinite(extra) ? Math.max(0, extra) : 0;
		};

		/** NEWS-457: the footer under every page is not timeline, so it never makes a short page one to scroll. */
		const footerHeight = (): number => {
			const footer = document.querySelector('.site-footer');
			return footer instanceof HTMLElement ? footer.getBoundingClientRect().height : 0;
		};

		const scrollRoom = (): number => {
			const root = scrollRoot();
			const room = root.scrollHeight - railOverhang() - footerHeight() - root.clientHeight - root.scrollTop;
			if (!Number.isFinite(room)) return 0;
			return Math.max(0, room);
		};

		const scrollSpan = (): number => {
			const root = scrollRoot();
			const span = root.scrollHeight - railOverhang() - footerHeight() - root.clientHeight;
			return Number.isFinite(span) ? Math.max(0, span) : Number.POSITIVE_INFINITY;
		};

		const oldestBottom = (): number | null => {
			const oldest = oldestNewEntry(entries, timeline.readUpTo);
			if (!oldest) return null;
			const el = document.querySelector(`[data-entry-id="${escapeAttr(oldest.id)}"]`);
			if (!(el instanceof HTMLElement)) return null;
			return el.getBoundingClientRect().bottom;
		};

		const sendBody = async (body: MarkerWrite, keepalive: boolean): Promise<boolean> => {
			try {
				const response = await fetch(
					apiUrl(`/api/stories/${encodeURIComponent(timeline.id)}/read-marker`),
					markerPutInit(body, keepalive),
				);
				return response.ok;
			} catch {
				return false;
			}
		};

		const flushPending = (): void => {
			if (writeTimer !== null) {
				window.clearTimeout(writeTimer);
				writeTimer = null;
			}
			const pending = queue.splice(0, queue.length);
			if (pending.length === 0) return;
			lastWriteAt = Date.now();
			for (const body of pending) void sendBody(body, true);
		};

		const sendNext = async (): Promise<void> => {
			if (!alive) return;
			const body = queue.shift();
			if (!body) return;
			lastWriteAt = Date.now();
			// keepalive so a tab close during this request can still finish it.
			const ok = await sendBody(body, true);
			if (!alive) return;
			if ('readUpTo' in body) {
				const line = caughtUpLineAfterWrite(ok, newEntries(entries, timeline.readUpTo).length);
				if (line !== null) clearedSentence = line;
			}
			if (queue.length > 0) schedule('wait');
		};

		const schedule = (flush: 'wait' | 'pagehide'): void => {
			if (flush === 'pagehide') {
				flushPending();
				return;
			}
			if (writeTimer !== null) {
				window.clearTimeout(writeTimer);
				writeTimer = null;
			}
			const delay = nextWriteDelayMs(lastWriteAt, Date.now(), 'wait');
			if (delay === 0) {
				void sendNext();
				return;
			}
			writeTimer = window.setTimeout(() => {
				writeTimer = null;
				void sendNext();
			}, delay);
		};

		const enqueue = (body: MarkerWrite): void => {
			if ('openedAt' in body) {
				if (sawOpen) return;
				sawOpen = true;
			} else {
				if (sawRead) return;
				sawRead = true;
				if (fitTimer !== null) {
					window.clearTimeout(fitTimer);
					fitTimer = null;
				}
			}
			queue.push(body);
			schedule('wait');
		};

		/** Some part of this entry is on screen now. A filtered-out entry is not drawn, so it is not. */
		const entryOnScreen = (id: string): boolean => {
			const el = document.querySelector(`[data-entry-id="${escapeAttr(id)}"]`);
			if (!(el instanceof HTMLElement)) return false;
			const box = el.getBoundingClientRect();
			return onScreen(box.top, box.bottom, scrollRoot().clientHeight);
		};

		/**
		 * `?entry=` visits (NEWS-300): note each end of the new block once it has been on
		 * screen, after the jump, a redraw, or any scroll. Seeing them is not clearing them.
		 */
		const noteSeen = (): void => {
			if (highlightId === null) return;
			if (!sawNewest) {
				const newest = newestNewEntry(entries, timeline.readUpTo);
				if (newest && entryOnScreen(newest.id)) sawNewest = true;
			}
			if (!sawOldest) {
				const oldest = oldestNewEntry(entries, timeline.readUpTo);
				if (oldest && entryOnScreen(oldest.id)) sawOldest = true;
			}
		};

		/**
		 * A long page opened at an entry clears once both ends of the new block have been
		 * on screen and the reader has scrolled. A page that cannot scroll keeps the
		 * five-second rule. A pointer drag counts only when it moved the page.
		 */
		const evaluateEntryVisit = (): void => {
			noteSeen();
			if (scrollSpan() <= 1) return;
			const time = readUpToOnEntryVisit({
				hasAccount: timeline.hasAccount,
				entries,
				readUpTo: timeline.readUpTo,
				sawNewest,
				sawOldest,
				// A drag counts when it moved the page, such as the scrollbar; a tap's jitter does not.
				userScrolled: !user.pointerDrag || Math.abs(scrollRoot().scrollTop - settledTop) >= 1,
			});
			if (time !== null) enqueue({ readUpTo: time });
		};

		const evaluate = (): void => {
			if (!alive || !user.gesture || !everyNewShown) return;
			if (highlightId !== null) {
				evaluateEntryVisit();
				return;
			}
			const bottomAfter = oldestBottom();
			if (bottomAfter === null) return;
			const time = readUpToOnUserScroll({
				hasAccount: timeline.hasAccount,
				entryQuery: highlightId !== null,
				entries,
				readUpTo: timeline.readUpTo,
				bottomBefore,
				bottomAfter,
				viewportTop: 0,
				scrollRoom: scrollRoom(),
				userScroll: true,
				pointerDrag: user.pointerDrag,
				scrollSpan: scrollSpan(),
			});
			bottomBefore = bottomAfter;
			if (time !== null) enqueue({ readUpTo: time });
		};

		const scheduleEvaluate = (): void => {
			if (frame !== 0) return;
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				if (!alive || !user.gesture) return;
				if (programmaticScroll > 0) {
					captureBottom();
					return;
				}
				// The input frame often runs before the scroll. Leave the gesture set
				// so a scroll event on a later frame can still record the crossing.
				evaluate();
			});
		};

		// Wheel, keys, swipes and drags (NEWS-321). A press on a chip, the switch or the
		// footer is a control: its jitter is not a gesture.
		const user = trackUserScroll({
			keys: SCROLL_KEYS,
			keyIgnore: 'fields',
			controlSelector: '[data-tl-control]',
			onInput: scheduleEvaluate,
		});

		const onWindowScroll = (): void => {
			if (programmaticScroll > 0) {
				captureBottom();
				return;
			}
			if (!user.gesture) {
				captureBottom();
				return;
			}
			evaluate();
			user.hold();
		};

		const onPageHide = (): void => {
			schedule('pagehide');
		};

		const open = openedAtBody(true, new Date().toISOString());
		if (open) enqueue(open);

		const captureBottom = (): void => {
			noteSeen();
			settledTop = scrollRoot().scrollTop;
			const bottom = oldestBottom();
			if (bottom === null) return;
			bottomBefore = bottom;
		};

		const clearFit = (): void => {
			if (fitTimer === null) return;
			window.clearTimeout(fitTimer);
			fitTimer = null;
		};

		const armFit = (): void => {
			if (fitTimer !== null || sawRead || !everyNewShown) return;
			if (
				!fitTimerArmed({
					hasAccount: timeline.hasAccount,
					entries,
					readUpTo: timeline.readUpTo,
					scrollSpan: scrollSpan(),
				})
			) {
				return;
			}
			fitTimer = window.setTimeout(() => {
				fitTimer = null;
				if (!everyNewShown) return;
				const time = readUpToAfterPass(entries, timeline.readUpTo, true);
				if (time !== null) enqueue({ readUpTo: time });
			}, FIT_OPEN_MS);
		};

		// Capture before the listener is attached, then again after the deep-link
		// scrollIntoView has settled. A programmatic jump must not count as the pass.
		captureBottom();
		afterProgrammaticScroll = () => {
			if (!alive) return;
			captureBottom();
		};
		settleFrame = window.requestAnimationFrame(() => {
			settleFrame = 0;
			if (!alive || user.gesture) return;
			captureBottom();
			armFit();
		});

		// A control never clears by itself: drop any held gesture, and treat the scroll the
		// redraw may cause as ours. Then the timer runs only if every new entry shows on a
		// page that cannot scroll.
		afterListChange = () => {
			user.drop();
			programmaticScroll += 1;
			void tick().then(() => {
				window.requestAnimationFrame(() => {
					programmaticScroll = Math.max(0, programmaticScroll - 1);
					if (!alive) return;
					captureBottom();
					if (!everyNewShown || scrollSpan() > 1) clearFit();
					else armFit();
				});
			});
		};

		// A card opened or closed (NEWS-571) changes the page's height, as a filter does. `toggle` does not bubble.
		const onCardToggle = (event: Event): void => {
			if (event.target instanceof HTMLDetailsElement) afterListChange?.();
		};

		document.addEventListener('toggle', onCardToggle, true);
		window.addEventListener('scroll', onWindowScroll, { passive: true });
		window.addEventListener('pagehide', onPageHide);

		return () => {
			alive = false;
			afterProgrammaticScroll = null;
			afterListChange = null;
			user.stop();
			if (frame !== 0) window.cancelAnimationFrame(frame);
			if (settleFrame !== 0) window.cancelAnimationFrame(settleFrame);
			if (fitTimer !== null) window.clearTimeout(fitTimer);
			fitTimer = null;
			// Home is an in-app link, so pagehide does not run. Flush the queued clear.
			flushPending();
			document.removeEventListener('toggle', onCardToggle, true);
			window.removeEventListener('scroll', onWindowScroll);
			window.removeEventListener('pagehide', onPageHide);
		};
	});

	const facts = $derived(factsLine(timeline));
	/** The row the divider sits under: the last new entry with a read entry somewhere below it. */
	const newDividerAt = $derived.by(() => {
		if (!timeline.hasAccount || timeline.readUpTo === null) return null;
		const shownEntries = liveRows<TimelineEntry>(visible);
		const index = dividerIndex(shownEntries, (item) => newIds.has(item.id));
		return index === null ? null : visible.indexOf(shownEntries[index]);
	});
	const caughtUp = $derived(isCaughtUp(timeline));
	const openedDivider = $derived(dividerLabel(timeline));
	const branch = $derived(branchMark(timeline.role));
	// Built from the loaded read place, so it stays for the visit after the +N clears.
	const digest = $derived(whatChanged(entries, timeline.readUpTo, timeline.hasAccount));
	const digestSince = $derived(timeline.lastOpenedAt === null ? null : openedAtText(timeline.lastOpenedAt));

	function scrollHighlighted(node: HTMLElement, active: boolean) {
		let pending = 0;
		const run = (on: boolean): void => {
			if (highlightId === null) jumpedTo = null;
			if (!on || jumpedTo === highlightId) return;
			jumpedTo = highlightId;
			programmaticScroll += 1;
			pending += 1;
			node.scrollIntoView({ block: 'nearest' });
			window.requestAnimationFrame(() => {
				pending -= 1;
				programmaticScroll = Math.max(0, programmaticScroll - 1);
				if (pending === 0) afterProgrammaticScroll?.();
			});
		};
		run(active);
		return {
			update(next: boolean) {
				run(next);
			},
			destroy() {
				if (pending === 0) return;
				programmaticScroll = Math.max(0, programmaticScroll - pending);
				pending = 0;
			},
		};
	}

	async function send(method: 'PUT' | 'DELETE', state?: 'follow' | 'hide'): Promise<boolean> {
		const token = ++followRequest;
		beginWrite();
		try {
			const res = await fetch(apiUrl(`/api/stories/${encodeURIComponent(timeline.id)}/follow-state`), {
				method,
				credentials: 'include',
				...(method === 'PUT'
					? {
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ state }),
						}
					: {}),
			});
			if (token !== followRequest) return false;
			return res.ok;
		} catch {
			return false;
		} finally {
			endWrite();
		}
	}

	function onFollow(): void {
		if (follow === 'follow') {
			void send('DELETE').then((ok) => {
				if (ok) follow = null;
			});
			return;
		}
		void send('PUT', 'follow').then((ok) => {
			if (ok) follow = 'follow';
		});
	}

	function onHide(): void {
		void send('PUT', 'hide').then((ok) => {
			if (ok) follow = 'hide';
		});
	}

	function onUnhide(): void {
		void send('DELETE').then((ok) => {
			if (ok) follow = null;
		});
	}
</script>

{#snippet summary(text: string, word: 'NOW' | 'FINAL')}
	<NowSummary id={timeline.id} title={timeline.title} summary={text} {word} {unfolded} lines={4} storyLink={false} />
{/snippet}

{#if showBanner}
	<div class="telegram" data-telegram-banner>
		<p><span class="tg-from"><span aria-hidden="true">{ARROW}</span> Opened from Telegram</span> {DOT} jumped to the entry it was about</p>
		<button type="button" onclick={dismissBanner}>Dismiss</button>
	</div>
{/if}
<nav class="crumbs" aria-label="Breadcrumb">
	<a class="home" href="/shell">{HOME}</a>
	<span class="trail">
		{#if storiesHref !== null}<a href={storiesHref(null, timeline.status === 'closed')}>Stories</a>{:else}Stories{/if}{#each timeline.categories as category (category.id)}<span class="sep">{' / '}</span>{#if storiesHref !== null}<a href={storiesHref(category.id, timeline.status === 'closed')}>{category.name}</a>{:else}{category.name}{/if}{/each}
	</span>
</nav>
{#if storyMark !== null}
	<p class="removal-mark">{storyMark}</p>
{/if}
<p class="header-line">
	<span class="status" data-status={timeline.status}>{statusWord(timeline.status)}</span>
	{#if branch}
		<span class="mark">{branch}</span>
	{/if}
	{#if timeline.private}
		<span class="mark">Private</span>
	{/if}
	{#if timeline.hasAccount && follow === 'hide'}
		<span class="mark">Hidden</span>
	{/if}
	{#if facts !== ''}
		<span class="facts">{facts}</span>
	{/if}
</p>
<h2>{timeline.title}</h2>
{#if timeline.status === 'closed' && timeline.closedAt !== undefined}
	<!-- NEWS-404: the closed box takes the NOW box's place, with the final summary. -->
	<section class="closed-box" aria-label="Closed">
		<p class="closed-when">{closedDate(timeline.closedAt)} <span class="closed-note">· no more checks</span></p>
		{#if timeline.nowSummary !== null}
			<p class="now">{@render summary(timeline.nowSummary, 'FINAL')}</p>
		{/if}
	</section>
{:else if timeline.nowSummary !== null || brief !== null || check !== null}
	<div class="now-box">
		{#if check !== null}
			{#key timeline.id}
				<SitrepBar
					{check}
					storyId={timeline.id}
					entryDay={sinceDate}
					monthDay={readerMonthDay}
					weekdayClock={openedAtText}
					{dateClock}
					onCite={(event, id) => void openCited(event, id)}
				/>
			{/key}
			{#if timeline.nowSummary !== null || brief !== null}
				<hr class="after-bar" />
			{/if}
		{/if}
		{#if timeline.nowSummary !== null}
			<p class="now">{@render summary(timeline.nowSummary, 'NOW')}</p>
		{/if}
		{#if timeline.nowSummary !== null && brief !== null}
			<hr />
		{/if}
		{#if brief !== null}
			{#key timeline.id}
				<StoryBrief
					{brief}
					storyId={timeline.id}
					entryDay={sinceDate}
					written={{ day: readerMonthDay(brief.writtenAt), clock: clockWithZone(new Date(brief.writtenAt), undefined, undefined) }}
					onCite={(event, id) => void openCited(event, id)}
					onToggle={() => afterListChange?.()}
				/>
			{/key}
		{/if}
	</div>
{/if}
{#key timeline.id}
	<StoryBranches branches={rail?.branches ?? []} {statusWord} monthDay={readerMonthDay} />
{/key}
{#if timeline.hubId !== null && timeline.hubId !== '' && timeline.hubTitle !== null && timeline.hubTitle !== ''}
	<p class="part">
		{#if timeline.hubLink === false}
			part of {timeline.hubTitle}
		{:else}
			part of <a href="/shell/story/{encodeURIComponent(timeline.hubId)}">{timeline.hubTitle}</a>
		{/if}
	</p>
{/if}
{#if timeline.hasAccount && follow !== 'hide'}
	<p class="actions">
		<button type="button" onclick={onFollow}>{follow === 'follow' ? 'Following' : 'Follow'}</button>
		<span> {DOT} </span>
		<button type="button" onclick={onHide}>Hide</button>
		{#if timeline.writable === true}
			<span> {DOT} </span>
			<a class="write-link" href={`/shell/story/${encodeURIComponent(timeline.id)}/write`} data-write-link>Write</a>
		{/if}
	</p>
{:else if timeline.hasAccount}
	<p class="actions">
		<button type="button" onclick={onUnhide}>Unhide</button>
	</p>
{/if}
<div class="story-frame" class:has-rail={showRail}>
<div class="story-main tl-scope">
{#if digest !== null}
	{#key timeline.id}
		<WhatChanged {digest} since={digestSince} unchangedNote={timeline.unchangedNote} onToggle={() => afterListChange?.()} />
	{/key}
{/if}
{#if lead !== null}
	<LeadModule {lead} storyId={timeline.id} branches={rail?.branches ?? []} chipFor={frontChip} onPick={pickFront} />
{/if}
<section class="timeline" aria-labelledby="timeline-heading">
	<div class="top">
		<h3 class="section" id="timeline-heading">Timeline {DOT} newest first</h3>
		{#if timeline.hasAccount && timeline.entries.length > 0}
			<span data-tl-control>
				<button
					type="button"
					class="new-only"
					role="switch"
					aria-checked={newOnly ? 'true' : 'false'}
					disabled={newIds.size === 0}
					onclick={toggleNewOnly}
				>
					<span class="track" aria-hidden="true"></span>
					New only
				</button>
			</span>
		{/if}
	</div>
	{#if timeline.entries.length > 0}
		<div class="filters" role="group" aria-label="Filter entries" data-tl-control data-swipe="pills">
			{#each chips as option (option.key)}
				<button type="button" aria-pressed={chipKey === option.key ? 'true' : 'false'} onclick={() => choose(option.key)}>
					{option.label}
					{#if option.count !== null}
						<span class="count">{option.count}</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
	{#if clearedSentence !== null}
		<p class="caught">{clearedSentence}</p>
	{:else if caughtUp}
		<p class="caught">{CAUGHT_UP}</p>
	{/if}
	<div class="list">
	{#each visible as item, index (item.id)}
		{#if isRemovedStub(item)}
		<article
			tabindex="-1"
			class="removal"
			data-entry-id={item.id}
			data-highlight={highlightId === item.id ? 'true' : undefined}
			use:scrollHighlighted={highlightId === item.id}
		>
			<p>{item.text}</p>
		</article>
		{:else}
		{@const entryMark = operatorRemovalText(item)}
		{@const when = entryWhen(item)}
		{@const isNew = newIds.has(item.id)}
		{@const artifacts = readArtifacts(item.artifacts)}
		<article
			tabindex="-1"
			data-entry-id={item.id}
			data-highlight={highlightId === item.id ? 'true' : undefined}
			data-new={isNew ? 'true' : undefined}
			use:scrollHighlighted={highlightId === item.id}
		>
			<p class="when">
				<time datetime={item.precision === 'day' ? item.occurredAt.slice(0, 10) : item.occurredAt}>
					<span class="date">{when.date}</span>
					{#if when.clock !== null}
						<span class="clock">{when.clock}</span>
					{/if}
				</time>
			</p>
			<div class="entry">
				{#if entryMark !== null}
					<p class="removal-mark">{entryMark}</p>
				{/if}
				<p class="chips">
					{#if telegramEntryId === item.id}
						<span class="chip telegram">From Telegram</span>
					{/if}
					{#if isNew}
						<span class="chip new">NEW</span>
					{/if}
					<LabelExplainer label={item.label} sourceCount={artifacts.filter((row) => !('removed' in row)).length + item.citations.length} />
					{#each item.tags as tag (tag.slug)}
						<span class="tag">#{tag.slug}</span>
					{/each}
				</p>
				<p class="headline">{item.headline}</p>
				{#each correctionLines(item, timeline.entries) as line (line)}
					<p class="correction" data-correction>{line}</p>
				{/each}
				{#if hasBody(item.body)}
					<p class="body">{item.body}</p>
				{:else if item.changes.length > 0}
					<ul>
						{#each item.changes as change, changeIndex (changeIndex)}
							<li>{change}</li>
						{/each}
					</ul>
				{/if}
				{#if artifacts.length > 0 || item.citations.length > 0}
					<p class="cites">
						{#each artifacts as artifact (artifact.id)}
							{#if 'removed' in artifact}
								<span class="cite removed-artifact">Artifact: {artifact.removed.text}</span>
							{:else}
								<a class="cite artifact" href={artifact.url} title={artifactTitle(artifact)}><span class="type">{artifact.type}</span> {artifact.reference ?? artifact.title}<span class="arrow" aria-hidden="true">{ARROW}</span></a>
							{/if}
						{/each}
						{#each item.citations as cite, citeIndex (citeIndex)}
							{#if hasCitationUrl(cite.url)}
								<a class="cite" href={cite.url}>{cite.outlet}<span class="arrow" aria-hidden="true">{ARROW}</span></a>
							{:else}
								<span class="cite">{cite.outlet}</span>
							{/if}
						{/each}
					</p>
				{/if}
				<p class="report"><a href={reportHref(timeline.id, item.id)}>Report</a></p>
			</div>
		</article>
		{/if}
		{#if newDividerAt === index}
			<p class="divider"><span>{openedDivider}</span></p>
		{/if}
	{/each}
	</div>
	{#if timeline.entries.length > 0}
		<!-- Always there, so a screen reader hears it fill (NEWS-326). -->
		<p class="none" role="status" class:empty={visible.length > 0}>{#if visible.length === 0}No entries match.{/if}</p>
	{/if}
	{#if footer !== null}
		<p class="more" data-tl-control><button type="button" onclick={() => void showMore()}>{footer}</button></p>
	{/if}
</section>
</div>
{#if showRail}
	<StoryRail {rail} {entries} storyId={timeline.id} chipFor={frontChip} onPick={pickFront} {admin} />
{/if}
</div>

<style>
	/* The "Opened from Telegram" note (NEWS-301), boxed in blue as the mockup draws it. */
	.telegram {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin: 0.9rem 0 0;
		padding: 0.6rem 0.75rem 0.6rem 0.9rem;
		background: #111114;
		border: 1px solid color-mix(in srgb, #8fb0ff 40%, transparent);
		border-radius: 8px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: #9a9aa2;
	}

	.telegram p {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.tg-from {
		color: #8fb0ff;
	}

	.telegram button,
	.crumbs .home {
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: #ececee;
		background: #141417;
		border: 1px solid #2a2a30;
		border-radius: 6px;
		padding: 0.3rem 0.7rem;
		cursor: pointer;
		text-decoration: none;
	}

	.telegram button:focus-visible,
	.crumbs a:focus-visible {
		outline: 2px solid #8fb0ff;
		outline-offset: 2px;
	}

	.crumbs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.9rem;
		margin: 0.9rem 0 0.7rem;
		font-family: var(--font-mono);
		font-size: 0.8rem;
	}

	.trail {
		min-width: 0;
		color: #62626a;
		overflow-wrap: anywhere;
	}

	.trail a,
	.part a {
		color: #e6e2d8;
	}

	/* Status box, marks and facts on one line that wraps (NEWS-301). */
	.header-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem 0.6rem;
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.82rem;
	}

	.status,
	.mark {
		flex: none;
		padding: 0.1rem 0.45rem;
		border: 1px solid #3f3f46;
		border-radius: 4px;
		font-size: 0.72rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	/* The dashboard's status colours (DevelopingList). */
	.status[data-status='developing'] {
		border-color: #8a6524;
		color: #e5a53d;
	}

	.status[data-status='active'] {
		border-color: #8f3a3a;
		color: #f87171;
	}

	.mark {
		border-style: dashed;
	}

	.facts {
		min-width: 0;
		color: #b7b2a6;
		overflow-wrap: anywhere;
	}

	h2 {
		font-family: var(--font-sans);
		margin: 0.45rem 0 0;
		font-size: 1.65rem;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.2;
		color: #f3efe6;
		overflow-wrap: anywhere;
	}

	.now,
	.part,
	.headline,
	.body {
		font-family: var(--font-sans);
	}

	.closed-box {
		margin: 0.7rem 0 0;
		padding: 0.75rem 0.95rem;
		background: #111114;
		border: 1px solid #3f3f46;
		border-radius: 8px;
	}

	.closed-when {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #c9c9cf;
	}

	.closed-note {
		letter-spacing: 0;
		text-transform: none;
		color: #8b8b92;
	}

	.closed-box .now {
		margin: 0.5rem 0 0;
	}

	.now-box {
		margin: 0.7rem 0 0;
		padding: 0.75rem 0.95rem;
		background: #111114;
		border: 1px solid #232328;
		border-radius: 8px;
	}

	.now-box hr {
		margin: 0.85rem 0;
		border: 0;
		border-top: 1px solid #232328;
	}

	.now {
		margin: 0;
		color: #e6e2d8;
		overflow-wrap: anywhere;
	}

	.now :global(.now-word) {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		margin-right: 0.45rem;
		color: #62626a;
	}

	.part {
		margin: 0.4rem 0 0;
		color: #b7b2a6;
		overflow-wrap: anywhere;
	}

	.actions {
		margin: 0.7rem 0 0;
		color: #d9d4c8;
		font-size: 0.85rem;
	}

	.actions button {
		color: inherit;
		background: transparent;
		border: 0;
		padding: 0;
		cursor: pointer;
	}

	/* Two columns on a wide screen. Below 640px the rail stacks under the timeline. */
	.story-frame.has-rail {
		display: grid;
		grid-template-columns: minmax(0, 1.7fr) minmax(12rem, 0.85fr);
		gap: 1rem;
		align-items: start;
	}

	.story-main {
		min-width: 0;
	}

	/* Colours sampled from the Round 2 mockup (NEWS-298). One set, shared by the card and the digest. */
	.tl-scope {
		--tl-card: #111114;
		--tl-line: #232328;
		--tl-text: #ececee;
		--tl-body: #9a9aa2;
		--tl-muted: #62626a;
		--tl-blue: #8fb0ff;
		--tl-green: #3ecf8e;
		--tl-amber: #f2a93b;
		--tl-highlight: #1c1f2a;
		margin-top: 1.3rem;
	}

	.timeline {
		padding: 1rem 1.1rem 0.6rem;
		background: var(--tl-card);
		border: 1px solid var(--tl-line);
		border-radius: 8px;
	}

	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin: 0 0 0.7rem;
	}

	.timeline .section {
		font-family: var(--font-mono);
		margin: 0;
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--tl-muted);
	}

	.new-only,
	.filters button,
	.more button {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: var(--tl-body);
		background: transparent;
		border: 1px solid var(--tl-line);
		cursor: pointer;
	}

	.new-only {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		padding: 0.35rem 0.7rem;
		border-radius: 6px;
	}

	.new-only:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* The switch: a dark knob on a grey track, blue when on. */
	.track {
		position: relative;
		width: 1.6rem;
		height: 0.9rem;
		border-radius: 999px;
		background: #34343a;
	}

	.track::after {
		content: '';
		position: absolute;
		top: 0.15rem;
		left: 0.15rem;
		width: 0.6rem;
		height: 0.6rem;
		border-radius: 50%;
		background: #0b0b0d;
	}

	.new-only[aria-checked='true'] {
		color: var(--tl-text);
	}

	.new-only[aria-checked='true'] .track {
		background: var(--tl-blue);
	}

	.new-only[aria-checked='true'] .track::after {
		left: 0.85rem;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem;
		margin: 0 0 0.6rem;
	}

	.filters button {
		max-width: 100%;
		padding: 0.22rem 0.75rem;
		border-radius: 999px;
		overflow-wrap: anywhere;
		text-align: left;
	}

	.filters button[aria-pressed='true'] {
		color: var(--tl-text);
		background: var(--tl-highlight);
		border-color: var(--tl-blue);
	}

	.count {
		margin-left: 0.25rem;
		color: var(--tl-muted);
	}

	.new-only:focus-visible,
	.filters button:focus-visible,
	.more button:focus-visible {
		outline: 2px solid var(--tl-blue);
		outline-offset: 2px;
	}

	.none.empty {
		padding: 0;
	}

	article:focus-visible {
		outline: 2px solid var(--tl-blue);
		outline-offset: -2px;
	}

	.none {
		margin: 0;
		padding: 0.85rem 0.75rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: var(--tl-body);
	}

	.more {
		margin: 0;
		border-top: 1px solid var(--tl-line);
	}

	.more button {
		display: block;
		width: 100%;
		padding: 0.7rem 0.1rem 0.35rem;
		border: 0;
		text-align: left;
		line-height: 1.5;
		color: var(--tl-muted);
		overflow-wrap: anywhere;
	}

	.more button:hover {
		color: var(--tl-text);
	}

	.caught {
		margin: 0 0 0.5rem;
		padding: 0.4rem 0.75rem;
		border: 1px dashed color-mix(in srgb, var(--tl-green) 45%, transparent);
		border-radius: 4px;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: var(--tl-green);
	}

	article {
		display: grid;
		grid-template-columns: 7.75rem minmax(0, 1fr);
		column-gap: 0.9rem;
		padding: 0.85rem 0.75rem;
		/* Every side has a border, so the highlight box recolours it without shifting the row. */
		border: 1px solid transparent;
		border-top-color: var(--tl-line);
		border-radius: 0;
	}

	/* No rule above the first row, after the divider, or inside the new block.
	   The highlighted entry keeps its box on all four sides. */
	.list > article:first-child:not([data-highlight='true']),
	.divider + article:not([data-highlight='true']),
	article[data-new='true']:not([data-highlight='true']),
	article[data-new='true'] + article:not([data-highlight='true']) {
		border-top-color: transparent;
	}

	article[data-new='true'] {
		box-shadow: inset 2px 0 0 var(--tl-blue);
	}

	article[data-highlight='true'] {
		background: var(--tl-highlight);
		border: 1px solid color-mix(in srgb, var(--tl-blue) 45%, transparent);
		border-radius: 6px;
	}

	/* The operator's mark on a removed original (NEWS-338), in the removal lines' muted style. */
	.removal-mark {
		margin: 0 0 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.55;
		color: var(--tl-body);
		overflow-wrap: anywhere;
	}

	/* A removed entry: one line in its old place, with no date column. */
	article.removal {
		display: block;
	}

	.removal p {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.55;
		color: var(--tl-body);
		overflow-wrap: anywhere;
	}

	.when {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		line-height: 1.55;
		color: var(--tl-muted);
	}

	.when time {
		display: flex;
		flex-direction: column;
	}

	article[data-new='true'] .when {
		color: var(--tl-blue);
	}

	.entry {
		min-width: 0;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 0.45rem;
		margin: 0;
	}

	.chip,
	.tag,
	.cite {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.04em;
		overflow-wrap: anywhere;
	}

	.chip {
		border: 1px solid color-mix(in srgb, var(--tl-body) 45%, transparent);
		border-radius: 3px;
		padding: 0.08rem 0.45rem;
		text-transform: uppercase;
		color: var(--tl-body);
	}

	.report {
		margin: 0.3rem 0 0;
		text-align: right;
		font-family: var(--font-mono);
		font-size: 0.7rem;
	}

	.report a {
		color: #8b8b93;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		min-height: 1.5rem;
	}

	.report a:hover,
	.report a:focus-visible {
		color: var(--tl-blue);
	}

	/* The entry a Telegram link opened (NEWS-301): blue, with a faint blue fill. */
	.chip.telegram {
		color: var(--tl-blue);
		background: color-mix(in srgb, var(--tl-blue) 10%, transparent);
		border-color: color-mix(in srgb, var(--tl-blue) 55%, transparent);
	}

	.chip.new {
		color: var(--tl-blue);
		border-color: color-mix(in srgb, var(--tl-blue) 45%, transparent);
	}

	.tag {
		color: var(--tl-muted);
	}

	.correction {
		margin: 0.25rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8fb3ff;
		overflow-wrap: anywhere;
	}

	.write-link {
		font-family: var(--font-mono);
		color: #8fb3ff;
	}

	.headline {
		margin: 0.45rem 0 0;
		font-size: 1rem;
		font-weight: 600;
		line-height: 1.4;
		color: var(--tl-text);
		overflow-wrap: anywhere;
	}

	.body {
		margin: 0.3rem 0 0;
		font-size: 0.92rem;
		line-height: 1.55;
		color: var(--tl-body);
		overflow-wrap: anywhere;
	}

	ul {
		margin: 0.3rem 0 0;
		padding-left: 1.15rem;
		font-size: 0.92rem;
		color: var(--tl-body);
	}

	li {
		margin: 0.15rem 0;
		overflow-wrap: anywhere;
	}

	.cites {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem;
		margin: 0.6rem 0 0;
	}

	.cite {
		border: 1px solid var(--tl-line);
		border-radius: 3px;
		padding: 0.12rem 0.5rem;
		color: var(--tl-body);
		text-decoration: none;
	}

	/* A primary record stands out from the news outlets after it (NEWS-515). */
	a.cite.artifact {
		border-color: var(--tl-blue);
		color: var(--tl-text);
	}

	.cite.artifact .type {
		color: var(--tl-blue);
	}

	.cite.removed-artifact {
		font-style: italic;
		color: var(--tl-muted);
	}

	a.cite:hover,
	a.cite:focus-visible {
		color: var(--tl-text);
		border-color: var(--tl-muted);
	}

	.arrow {
		margin-left: 0.35rem;
	}

	.divider {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin: 0;
		padding: 0.55rem 0;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: var(--tl-blue);
	}

	.divider::before,
	.divider::after {
		content: '';
		flex: 1;
		height: 1px;
		background: color-mix(in srgb, var(--tl-blue) 45%, transparent);
	}

	.divider span {
		text-align: center;
	}

	/* Phone: one column, date and time on one line above each entry. The rail sits under the timeline. */
	@media (max-width: 640px) {
		.story-frame.has-rail {
			grid-template-columns: minmax(0, 1fr);
		}

		.timeline {
			padding: 0.85rem 0.7rem 0.4rem;
		}

		article {
			grid-template-columns: minmax(0, 1fr);
			row-gap: 0.35rem;
			padding: 0.75rem 0.6rem;
		}

		/* NEWS-344 (PhoneStory): the chips swipe in their own strip; controls are 44px tall. */
		.filters {
			flex-wrap: nowrap;
			overflow-x: auto;
			padding-bottom: 0.25rem;
			scrollbar-width: thin;
		}

		.filters button {
			flex: none;
			white-space: nowrap;
		}

		.new-only,
		.filters button,
		.actions button,
		.crumbs .home,
		.telegram button,
		.more button {
			min-height: 44px;
		}

		.actions button,
		.crumbs .home {
			display: inline-flex;
			align-items: center;
			box-sizing: border-box;
		}

		.report a {
			min-height: 44px;
		}

		.when time {
			flex-direction: row;
			flex-wrap: wrap;
			column-gap: 0.6rem;
		}
	}

	/* NEWS-344: standalone links are 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		.crumbs a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		/* The brief's folded row is 44px tall already. */
		.now-box hr:not(.after-bar) {
			margin-bottom: 0;
		}

		/* NEWS-369 */
		.write-link {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
