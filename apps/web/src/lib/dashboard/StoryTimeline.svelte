<script lang="ts" module>
	/**
	 * Story body for /shell/story/<id>. The page owns the header and the load.
	 * An account writes one openedAt on load. readUpTo follows only after the
	 * new block is passed. The loaded "you last opened" line stays as the GET sent it.
	 */

	import { entryLabelChip, isEntryLabel, type EntryLabel } from './entryLabels';

	export type TimelineCitation = { outlet: string; url: string | null };
	export type TimelineTag = { slug: string; name: string };
	export type TimelineCategory = { id: string; name: string };
	export type TimelineRole = 'hub' | 'branch';
	export type TimelineStatus = 'developing' | 'active' | 'stalled' | 'waiting';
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
		tags: TimelineTag[];
	};

	export type Timeline = {
		id: string;
		role: TimelineRole;
		status: TimelineStatus;
		title: string;
		nowSummary: string | null;
		nowUpdatedAt: string | null;
		cadence: string | null;
		hubId: string | null;
		hubTitle: string | null;
		categories: TimelineCategory[];
		private: boolean;
		hasAccount: boolean;
		followState: 'follow' | 'hide' | null;
		readUpTo: string | null;
		lastOpenedAt: string | null;
		unchangedNote: string | null;
		entries: TimelineEntry[];
	};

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
			value.status !== 'waiting'
		) {
			return false;
		}
		if (!isStringOrNull(value.nowSummary) || !isStringOrNull(value.nowUpdatedAt)) return false;
		if (!isStringOrNull(value.cadence) || !isStringOrNull(value.hubId) || !isStringOrNull(value.hubTitle)) {
			return false;
		}
		if (!Array.isArray(value.categories) || !value.categories.every(isCategory)) return false;
		if (typeof value.private !== 'boolean' || typeof value.hasAccount !== 'boolean') return false;
		if (value.followState !== 'follow' && value.followState !== 'hide' && value.followState !== null) {
			return false;
		}
		if (!isStringOrNull(value.readUpTo) || !isStringOrNull(value.lastOpenedAt)) return false;
		if (!isStringOrNull(value.unchangedNote)) return false;
		if (!Array.isArray(value.entries) || !value.entries.every(isEntry)) return false;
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

	function localTime(iso: string): string {
		return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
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

	function sinceDate(item: TimelineEntry): string {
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
		if (story.nowUpdatedAt !== null) parts.push(`Updated ${localTime(story.nowUpdatedAt)}`);
		if (story.cadence !== null && story.cadence.trim() !== '') parts.push(story.cadence);
		const oldest = story.entries[story.entries.length - 1];
		if (oldest) parts.push(`${story.entries.length} entries since ${sinceDate(oldest)}`);
		if (story.lastOpenedAt !== null) parts.push(`you last opened ${openedAtText(story.lastOpenedAt)}`);
		return parts.join(` ${DOT} `);
	}

	function isNewer(occurredAt: string, readUpTo: string): boolean {
		const at = new Date(occurredAt).getTime();
		const mark = new Date(readUpTo).getTime();
		if (!Number.isFinite(at) || !Number.isFinite(mark)) return false;
		return at > mark;
	}

	function dividerAfter(story: Timeline): number | null {
		if (!story.hasAccount || story.readUpTo === null) return null;
		let lastNew = -1;
		for (let index = 0; index < story.entries.length; index += 1) {
			if (!isNewer(story.entries[index].occurredAt, story.readUpTo)) break;
			lastNew = index;
		}
		return lastNew === -1 ? null : lastNew;
	}

	function isCaughtUp(story: Timeline): boolean {
		if (!story.hasAccount || story.readUpTo === null || story.entries.length === 0) return false;
		const newest = new Date(story.entries[0].occurredAt).getTime();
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
	import { onMount, untrack } from 'svelte';
	import WhatChanged, { whatChanged } from './WhatChanged.svelte';
	import {
		FIT_OPEN_MS,
		caughtUpLineAfterWrite,
		fitTimerArmed,
		markerPutInit,
		newEntries,
		nextWriteDelayMs,
		oldestNewEntry,
		openedAtBody,
		readUpToAfterPass,
		readUpToOnUserScroll,
		swipeTravelled,
		type MarkerWrite,
	} from './timelineClear';

	interface Props {
		timeline: Timeline;
		highlightId: string | null;
	}

	let { timeline, highlightId }: Props = $props();

	// Local follow state starts at the loaded value and then follows the buttons.
	let follow = $state<'follow' | 'hide' | null>(untrack(() => timeline.followState));
	let followRequest = 0;
	/** Set after a successful clear in this visit. Chips and the divider stay on the loaded marker. */
	let clearedSentence = $state<string | null>(null);
	/** Scrolls this view starts, including scrollIntoView. They must not send readUpTo. */
	let programmaticScroll = 0;
	let afterProgrammaticScroll: (() => void) | null = null;

	/** How long a wheel, touch, key, or pointer drag still owns the scroll events that follow it. */
	const GESTURE_HOLD_MS = 700;

	const SCROLL_KEYS = new Set([
		'ArrowDown',
		'ArrowUp',
		'ArrowLeft',
		'ArrowRight',
		'PageDown',
		'PageUp',
		'Home',
		'End',
		' ',
	]);

	function escapeAttr(value: string): string {
		if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
		return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
	}

	onMount(() => {
		if (!timeline.hasAccount) return;

		let alive = true;
		let gesture = false;
		let gestureTimer: number | null = null;
		let bottomBefore = 0;
		let frame = 0;
		let settleFrame = 0;
		let pointerDown = false;
		let downAt: { x: number; y: number } | null = null;
		/** The gesture in hold is a pointer drag, not a wheel, swipe or key. */
		let pointerDrag = false;
		let lastWriteAt: number | null = null;
		let writeTimer: number | null = null;
		let fitTimer: number | null = null;
		let sawOpen = false;
		let sawRead = false;
		const queue: MarkerWrite[] = [];

		const scrollRoot = (): HTMLElement => {
			if (document.scrollingElement instanceof HTMLElement) return document.scrollingElement;
			return document.documentElement;
		};

		const scrollRoom = (): number => {
			const root = scrollRoot();
			const room = root.scrollHeight - root.clientHeight - root.scrollTop;
			if (!Number.isFinite(room)) return 0;
			return Math.max(0, room);
		};

		const scrollSpan = (): number => {
			const root = scrollRoot();
			const span = root.scrollHeight - root.clientHeight;
			return Number.isFinite(span) ? Math.max(0, span) : Number.POSITIVE_INFINITY;
		};

		const oldestBottom = (): number | null => {
			const oldest = oldestNewEntry(timeline.entries, timeline.readUpTo);
			if (!oldest) return null;
			const el = document.querySelector(`[data-entry-id="${escapeAttr(oldest.id)}"]`);
			if (!(el instanceof HTMLElement)) return null;
			return el.getBoundingClientRect().bottom;
		};

		const sendBody = async (body: MarkerWrite, keepalive: boolean): Promise<boolean> => {
			try {
				const response = await fetch(
					`/api/stories/${encodeURIComponent(timeline.id)}/read-marker`,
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
				const line = caughtUpLineAfterWrite(ok, newEntries(timeline.entries, timeline.readUpTo).length);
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

		const evaluate = (): void => {
			if (!alive || !gesture) return;
			const bottomAfter = oldestBottom();
			if (bottomAfter === null) return;
			const time = readUpToOnUserScroll({
				hasAccount: timeline.hasAccount,
				entryQuery: highlightId !== null,
				entries: timeline.entries,
				readUpTo: timeline.readUpTo,
				bottomBefore,
				bottomAfter,
				viewportTop: 0,
				scrollRoom: scrollRoom(),
				userScroll: true,
				pointerDrag,
				scrollSpan: scrollSpan(),
			});
			bottomBefore = bottomAfter;
			if (time !== null) enqueue({ readUpTo: time });
		};

		const holdGesture = (): void => {
			gesture = true;
			if (gestureTimer !== null) window.clearTimeout(gestureTimer);
			gestureTimer = window.setTimeout(() => {
				gestureTimer = null;
				gesture = false;
			}, GESTURE_HOLD_MS);
		};

		const scheduleEvaluate = (): void => {
			if (frame !== 0) return;
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				if (!alive || !gesture) return;
				if (programmaticScroll > 0) {
					captureBottom();
					return;
				}
				// The input frame often runs before the scroll. Leave the gesture set
				// so a scroll event on a later frame can still record the crossing.
				evaluate();
			});
		};

		const noteUserScroll = (): void => {
			pointerDrag = false;
			holdGesture();
			scheduleEvaluate();
		};

		const onKey = (event: KeyboardEvent): void => {
			if (!SCROLL_KEYS.has(event.key)) return;
			const target = event.target;
			if (target instanceof Element && target.closest('button, a, input, textarea, select')) return;
			noteUserScroll();
		};

		// A small movement is a tap with jitter or a drag, not a scroll. On a page that
		// cannot scroll it must not clear early. A long page behaves as before.
		const noteSmallMove = (): void => {
			holdGesture();
			pointerDrag = true;
			scheduleEvaluate();
		};

		const onPointerDown = (event: PointerEvent): void => {
			pointerDown = true;
			downAt = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
				? { x: event.clientX, y: event.clientY }
				: null;
		};

		const onTouchMove = (event: TouchEvent): void => {
			const point = event.touches?.[0];
			if (!point || swipeTravelled(downAt, point.clientX, point.clientY)) {
				noteUserScroll();
				return;
			}
			noteSmallMove();
		};

		const onPointerMove = (event: PointerEvent): void => {
			if (!pointerDown) return;
			if (event.movementX === 0 && event.movementY === 0) return;
			// A touch pointer move is a swipe once it is 16px from pointerdown, even with no touchmove.
			if (event.pointerType === 'touch' && swipeTravelled(downAt, event.clientX, event.clientY)) {
				noteUserScroll();
				return;
			}
			noteSmallMove();
		};

		const onPointerUp = (): void => {
			pointerDown = false;
			downAt = null;
		};

		const onWindowScroll = (): void => {
			if (programmaticScroll > 0) {
				captureBottom();
				return;
			}
			if (!gesture) {
				captureBottom();
				return;
			}
			evaluate();
			holdGesture();
		};

		const onPageHide = (): void => {
			schedule('pagehide');
		};

		const open = openedAtBody(true, new Date().toISOString());
		if (open) enqueue(open);

		const captureBottom = (): void => {
			const bottom = oldestBottom();
			if (bottom === null) return;
			bottomBefore = bottom;
		};

		const armFit = (): void => {
			if (fitTimer !== null || sawRead) return;
			if (
				!fitTimerArmed({
					hasAccount: timeline.hasAccount,
					entries: timeline.entries,
					readUpTo: timeline.readUpTo,
					scrollSpan: scrollSpan(),
				})
			) {
				return;
			}
			fitTimer = window.setTimeout(() => {
				fitTimer = null;
				const time = readUpToAfterPass(timeline.entries, timeline.readUpTo, true);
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
			if (!alive || gesture) return;
			captureBottom();
			armFit();
		});

		window.addEventListener('wheel', noteUserScroll, { passive: true });
		window.addEventListener('touchmove', onTouchMove, { passive: true });
		window.addEventListener('keydown', onKey);
		window.addEventListener('pointerdown', onPointerDown);
		window.addEventListener('pointermove', onPointerMove);
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerUp);
		window.addEventListener('scroll', onWindowScroll, { passive: true });
		window.addEventListener('pagehide', onPageHide);

		return () => {
			alive = false;
			afterProgrammaticScroll = null;
			if (gestureTimer !== null) window.clearTimeout(gestureTimer);
			gestureTimer = null;
			if (frame !== 0) window.cancelAnimationFrame(frame);
			if (settleFrame !== 0) window.cancelAnimationFrame(settleFrame);
			if (fitTimer !== null) window.clearTimeout(fitTimer);
			fitTimer = null;
			// Home is an in-app link, so pagehide does not run. Flush the queued clear.
			flushPending();
			window.removeEventListener('wheel', noteUserScroll);
			window.removeEventListener('touchmove', onTouchMove);
			window.removeEventListener('keydown', onKey);
			window.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerUp);
			window.removeEventListener('scroll', onWindowScroll);
			window.removeEventListener('pagehide', onPageHide);
		};
	});

	const facts = $derived(factsLine(timeline));
	const newDividerAt = $derived(dividerAfter(timeline));
	const caughtUp = $derived(isCaughtUp(timeline));
	const openedDivider = $derived(dividerLabel(timeline));
	const branch = $derived(branchMark(timeline.role));
	// Built from the loaded read place, so it stays for the visit after the +N clears.
	const digest = $derived(whatChanged(timeline.entries, timeline.readUpTo, timeline.hasAccount));
	const digestSince = $derived(timeline.lastOpenedAt === null ? null : openedAtText(timeline.lastOpenedAt));

	function scrollHighlighted(node: HTMLElement, active: boolean) {
		let pending = 0;
		const run = (on: boolean): void => {
			if (!on) return;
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

	function showNew(item: TimelineEntry): boolean {
		if (!timeline.hasAccount) return false;
		// No stored read place: every entry is new, as on the dashboard.
		if (timeline.readUpTo === null) return true;
		return isNewer(item.occurredAt, timeline.readUpTo);
	}

	async function send(method: 'PUT' | 'DELETE', state?: 'follow' | 'hide'): Promise<boolean> {
		const token = ++followRequest;
		try {
			const res = await fetch(`/api/stories/${encodeURIComponent(timeline.id)}/follow-state`, {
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

<p class="back"><a href="/shell">{HOME}</a></p>
<p class="kicker">
	<span>{statusWord(timeline.status)}</span>
	{#if branch}
		<span>{branch}</span>
	{/if}
	{#if timeline.private}
		<span>Private</span>
	{/if}
	{#if timeline.hasAccount && follow === 'hide'}
		<span>Hidden</span>
	{/if}
</p>
{#if facts !== ''}
	<p class="facts">{facts}</p>
{/if}
<h2>{timeline.title}</h2>
{#if timeline.nowSummary !== null}
	<p class="now"><span class="now-word">NOW</span> {timeline.nowSummary}</p>
{/if}
{#if timeline.hubId !== null && timeline.hubId !== '' && timeline.hubTitle !== null && timeline.hubTitle !== ''}
	<p class="part">
		part of <a href="/shell/story/{encodeURIComponent(timeline.hubId)}">{timeline.hubTitle}</a>
	</p>
{/if}
{#if timeline.hasAccount && follow !== 'hide'}
	<p class="actions">
		<button type="button" onclick={onFollow}>{follow === 'follow' ? 'Following' : 'Follow'}</button>
		<span> {DOT} </span>
		<button type="button" onclick={onHide}>Hide</button>
	</p>
{:else if timeline.hasAccount}
	<p class="actions">
		<button type="button" onclick={onUnhide}>Unhide</button>
	</p>
{/if}
<div class="tl-scope">
{#if digest !== null}
	<WhatChanged {digest} since={digestSince} unchangedNote={timeline.unchangedNote} />
{/if}
<section class="timeline" aria-labelledby="timeline-heading">
	<h3 class="section" id="timeline-heading">Timeline {DOT} newest first</h3>
	{#if clearedSentence !== null}
		<p class="caught">{clearedSentence}</p>
	{:else if caughtUp}
		<p class="caught">{CAUGHT_UP}</p>
	{/if}
	{#each timeline.entries as item, index (item.id)}
		{@const chip = entryLabelChip(item.label)}
		{@const when = entryWhen(item)}
		{@const isNew = showNew(item)}
		<article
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
				<p class="chips">
					{#if isNew}
						<span class="chip new">NEW</span>
					{/if}
					<span class="chip" class:green={chip.tone === 'green'} class:neutral={chip.tone === 'neutral'} class:amber={chip.tone === 'amber'}>
						{chip.text}
					</span>
					{#each item.tags as tag (tag.slug)}
						<span class="tag">#{tag.slug}</span>
					{/each}
				</p>
				<p class="headline">{item.headline}</p>
				{#if hasBody(item.body)}
					<p class="body">{item.body}</p>
				{:else if item.changes.length > 0}
					<ul>
						{#each item.changes as change, changeIndex (changeIndex)}
							<li>{change}</li>
						{/each}
					</ul>
				{/if}
				{#if item.citations.length > 0}
					<p class="cites">
						{#each item.citations as cite, citeIndex (citeIndex)}
							{#if hasCitationUrl(cite.url)}
								<a class="cite" href={cite.url}>{cite.outlet}<span class="arrow" aria-hidden="true">{ARROW}</span></a>
							{:else}
								<span class="cite">{cite.outlet}</span>
							{/if}
						{/each}
					</p>
				{/if}
			</div>
		</article>
		{#if newDividerAt === index}
			<p class="divider"><span>{openedDivider}</span></p>
		{/if}
	{/each}
</section>
</div>

<style>
	.back {
		margin: 0.9rem 0 0.7rem;
	}

	.back a,
	.part a {
		color: #e6e2d8;
	}

	.kicker {
		font-family: var(--font-mono);
		margin: 0;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.facts {
		font-family: var(--font-mono);
		margin: 0.35rem 0 0;
		color: #b7b2a6;
		font-size: 0.85rem;
	}

	h2 {
		font-family: var(--font-sans);
		margin: 0.45rem 0 0;
		font-size: 1.65rem;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.2;
		color: #f3efe6;
	}

	.now,
	.part,
	.headline,
	.body {
		font-family: var(--font-sans);
	}

	.now {
		margin: 0.55rem 0 0;
		color: #e6e2d8;
		overflow-wrap: anywhere;
	}

	.now-word {
		font-family: var(--font-sans);
		font-weight: 600;
		letter-spacing: 0.08em;
		margin-right: 0.45rem;
		color: #f3efe6;
	}

	.part {
		margin: 0.4rem 0 0;
		color: #b7b2a6;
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

	.timeline .section {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--tl-muted);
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
	.section + article:not([data-highlight='true']),
	.caught + article:not([data-highlight='true']),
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
		align-items: center;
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

	.chip.green {
		color: var(--tl-green);
		border-color: color-mix(in srgb, var(--tl-green) 45%, transparent);
	}

	.chip.neutral {
		color: var(--tl-body);
		border-color: color-mix(in srgb, var(--tl-body) 45%, transparent);
	}

	.chip.amber {
		color: var(--tl-amber);
		border-color: color-mix(in srgb, var(--tl-amber) 45%, transparent);
	}

	.chip.new {
		color: var(--tl-blue);
		border-color: color-mix(in srgb, var(--tl-blue) 45%, transparent);
	}

	.tag {
		color: var(--tl-muted);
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

	/* Phone: one column, date and time on one line above each entry. */
	@media (max-width: 640px) {
		.timeline {
			padding: 0.85rem 0.7rem 0.4rem;
		}

		article {
			grid-template-columns: minmax(0, 1fr);
			row-gap: 0.35rem;
			padding: 0.75rem 0.6rem;
		}

		.when time {
			flex-direction: row;
			flex-wrap: wrap;
			column-gap: 0.6rem;
		}
	}
</style>
