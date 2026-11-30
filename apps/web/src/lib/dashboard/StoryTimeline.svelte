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
		entries: TimelineEntry[];
	};

	const DOT = '\u00B7';
	const CAUGHT_UP = '\u2713 Caught up.';
	const HOME = '\u2190 Home';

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

	function weekdayClock(iso: string): string {
		const weekday = new Date(iso).toLocaleDateString(undefined, { weekday: 'short' });
		return `${weekday} ${localTime(iso)}`;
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

	function readerWeekdayMonthDay(iso: string): string {
		return new Date(iso).toLocaleDateString(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
		});
	}

	/** Relative phrase for a timed entry. A day-precision entry does not use this. */
	function relativePhrase(iso: string, nowMs: number): string {
		const delta = nowMs - new Date(iso).getTime();
		const minute = 60_000;
		const hour = 60 * minute;
		const day = 24 * hour;
		if (!Number.isFinite(delta) || delta < minute) return 'just now';
		if (delta < hour) return `${Math.floor(delta / minute)} min ago`;
		if (delta < day) return `${Math.floor(delta / hour)} h ago`;
		const days = Math.floor(delta / day);
		if (days === 1) return '1 day ago';
		return `${days} days ago`;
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
		if (story.lastOpenedAt !== null) parts.push(`you last opened ${weekdayClock(story.lastOpenedAt)}`);
		return parts.join(` ${DOT} `);
	}

	function whenLine(item: TimelineEntry, nowMs: number): string {
		switch (item.precision) {
			case 'day':
				return utcMonthDay(item.occurredAt);
			case 'time':
				return `${readerWeekdayMonthDay(item.occurredAt)} ${DOT} ${localTime(item.occurredAt)} ${DOT} ${relativePhrase(item.occurredAt, nowMs)}`;
			default: {
				const unexpected: never = item.precision;
				return unexpected;
			}
		}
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
		return `you last opened this story ${DOT} ${weekdayClock(story.lastOpenedAt)}`;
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
<p class="section">Timeline {DOT} newest first</p>
{#if clearedSentence !== null}
	<p class="caught">{clearedSentence}</p>
{:else if caughtUp}
	<p class="caught">{CAUGHT_UP}</p>
{/if}
{#each timeline.entries as item, index (item.id)}
	{@const chip = entryLabelChip(item.label)}
	<article
		data-entry-id={item.id}
		data-highlight={highlightId === item.id ? 'true' : undefined}
		use:scrollHighlighted={highlightId === item.id}
	>
		<p class="when">{whenLine(item, Date.now())}</p>
		<p class="chips">
			{#if showNew(item)}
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
						<a href={cite.url}>{cite.outlet}</a>
					{:else}
						<span>{cite.outlet}</span>
					{/if}
				{/each}
			</p>
		{/if}
	</article>
	{#if newDividerAt === index}
		<p class="divider">{openedDivider}</p>
	{/if}
{/each}

<style>
	.back {
		margin: 0.9rem 0 0.7rem;
	}

	.back a,
	.part a,
	.cites a {
		color: #e6e2d8;
	}

	.kicker,
	.section {
		font-family: var(--font-mono);
		margin: 0;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.section {
		text-transform: none;
		letter-spacing: 0.04em;
		margin-top: 1.3rem;
	}

	.facts,
	.when {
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

	.caught {
		margin: 0.55rem 0 0;
		color: #8fbf7a;
	}

	article {
		padding: 0.9rem 0;
		border-top: 1px solid #2c3038;
	}

	article[data-highlight='true'] {
		background: #1c2128;
		box-shadow: inset 2px 0 0 #e6e2d8;
		padding-left: 0.75rem;
		padding-right: 0.75rem;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		margin: 0.45rem 0 0;
	}

	.chip,
	.tag {
		font-family: var(--font-mono);
		font-size: 0.68rem;
		font-weight: 600;
		letter-spacing: 0.04em;
	}

	.chip {
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.08rem 0.5rem;
		color: #9c978c;
	}

	.chip.green {
		color: #8fbf7a;
		border-color: #3d5c40;
	}

	.chip.neutral {
		color: #9c978c;
		border-color: #3c414b;
	}

	.chip.amber {
		color: #c4841d;
		border-color: #5c4318;
	}

	.chip.new {
		color: #f3efe6;
		border-color: #d9d4c8;
	}

	.tag {
		color: #c8c3b8;
	}

	.headline {
		margin: 0.4rem 0 0;
		font-size: 1.05rem;
		color: #f3efe6;
	}

	.body {
		margin: 0.35rem 0 0;
		color: #e6e2d8;
	}

	ul {
		margin: 0.35rem 0 0;
		padding-left: 1.15rem;
		color: #d9d4c8;
	}

	li {
		margin: 0.15rem 0;
	}

	.cites {
		margin: 0.4rem 0 0;
		color: #b7b2a6;
	}

	.cites a,
	.cites span {
		margin-right: 0.75rem;
	}

	.divider {
		margin: 0;
		padding: 0.65rem 0;
		border-top: 1px solid #2c3038;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: #9c978c;
	}
</style>
