<script lang="ts" module>
	import { isRemovedStub, liveRows, type RemovedStub } from './removal';

	/**
	 * The CFP block of the dashboard home. Rows come in the order the API sends
	 * them. +N clears with the same rules as a story timeline: only the reader's
	 * own scroll, or 5 seconds on a page that cannot scroll, sends `{ readUpTo }`.
	 */

	export type CfpStatus = 'working' | 'unconfirmed' | 'confirmed';

	export type CfpItem = {
		id: string;
		roundupAt: string;
		title: string;
		url: string | null;
		topic: string | null;
		sourceName: string | null;
		status: CfpStatus | null;
	};

	export type CfpFooter = { day: string; stillWorking: string | null; dropped: string | null };

	export type CfpBlock = {
		/** Newest first. A removed item is a stub in its old place. */
		items: (CfpItem | RemovedStub)[];
		newCount: number;
		readUpTo: string | null;
		footer: CfpFooter | null;
	};

	const STATUSES: readonly string[] = ['working', 'unconfirmed', 'confirmed'];

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function textOrNull(value: unknown): boolean {
		return value === null || typeof value === 'string';
	}

	function isCfpItem(value: unknown): value is CfpItem {
		if (!isRecord(value)) return false;
		if (typeof value.id !== 'string' || typeof value.title !== 'string') return false;
		if (typeof value.roundupAt !== 'string' || !Number.isFinite(Date.parse(value.roundupAt))) return false;
		if (!textOrNull(value.url) || !textOrNull(value.topic) || !textOrNull(value.sourceName)) return false;
		return value.status === null || (typeof value.status === 'string' && STATUSES.includes(value.status));
	}

	function isCfpFooter(value: unknown): value is CfpFooter {
		return (
			isRecord(value) &&
			typeof value.day === 'string' &&
			textOrNull(value.stillWorking) &&
			textOrNull(value.dropped)
		);
	}

	export function isCfpBlock(value: unknown): value is CfpBlock {
		if (!isRecord(value)) return false;
		if (!Array.isArray(value.items) || !value.items.every((item) => isRemovedStub(item) || isCfpItem(item))) return false;
		if (typeof value.newCount !== 'number' || !Number.isFinite(value.newCount) || value.newCount < 0) {
			return false;
		}
		if (value.readUpTo !== null && (typeof value.readUpTo !== 'string' || !Number.isFinite(Date.parse(value.readUpTo)))) {
			return false;
		}
		return value.footer === null || isCfpFooter(value.footer);
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { firstViewCount } from './storyFilters';
	import {
		FIT_OPEN_MS,
		fitTimerArmed,
		markerPutInit,
		nextWriteDelayMs,
		readUpToOnUserScroll,
		swipeTravelled,
	} from './timelineClear';
	import {
		cfpFooterDayPrefix,
		cfpFooterText,
		cfpTimeLabel,
		isHttpUrl,
		isLocalToday,
	} from './cfpFormat';

	let {
		cfp,
		hasAccount,
		onCleared = () => {},
	}: {
		cfp: CfpBlock;
		hasAccount: boolean;
		/** Told when the +N clears, so the trackers line can drop CFP (NEWS-340). */
		onCleared?: () => void;
	} = $props();

	/** How long a wheel, touch, key or drag still owns the scroll events that follow it. */
	const GESTURE_HOLD_MS = 700;
	const SCROLL_KEYS = new Set([
		'ArrowDown',
		'ArrowUp',
		'PageDown',
		'PageUp',
		'Home',
		'End',
		' ',
	]);

	let expanded = $state(false);
	/** Set by a successful write. The marks and the line stay; +N and its note go. */
	let cleared = $state(false);
	let root: HTMLElement | undefined = $state();

	const now = new Date();

	function afterPlace(roundupAt: string): boolean {
		if (cfp.readUpTo === null) return true;
		const place = Date.parse(cfp.readUpTo);
		const at = Date.parse(roundupAt);
		return Number.isFinite(place) && Number.isFinite(at) && at > place;
	}

	const isNew = $derived(
		cfp.items.map(
			(entry) => !isRemovedStub(entry) && hasAccount && cfp.newCount > 0 && afterPlace(entry.roundupAt),
		),
	);
	/** The server leaves removed rows out of newCount (NEWS-336). */
	const newCount = $derived(cfp.newCount);
	const lastNew = $derived(isNew.lastIndexOf(true));
	/** Rows shown collapsed: 10 items, or more to hold every new one and the first read one. Removal lines are not counted. */
	const collapsedCount = $derived(
		firstViewCount(cfp.items, new Set(cfp.items.filter((_, index) => isNew[index]).map((item) => item.id)), null),
	);
	const shownCount = $derived(expanded ? cfp.items.length : collapsedCount);
	const shown = $derived(cfp.items.slice(0, shownCount));
	const hidden = $derived(cfp.items.length > collapsedCount);
	/** The read-up-to line sits before this row index, or is -1. */
	const lineBefore = $derived(
		cfp.readUpTo !== null && lastNew >= 0 && lastNew + 1 < shown.length ? lastNew + 1 : -1,
	);
	const showPlus = $derived(!cleared && hasAccount && newCount > 0);
	const allToday = $derived.by(() => {
		const dated = liveRows<CfpItem>(shown);
		return dated.length > 0 && dated.every((entry) => isLocalToday(entry.roundupAt, now));
	});
	const heading = $derived(
		`CFP · ${allToday ? 'today, newest first' : 'newest first'}${showPlus ? ` · +${newCount}` : ''}`,
	);
	const footerText = $derived(cfpFooterText(cfp.footer));

	onMount(() => {
		if (!hasAccount || newCount < 1) return;

		const entries = liveRows<CfpItem>(cfp.items).map((entry) => ({ id: entry.id, occurredAt: entry.roundupAt }));
		const newest = (): string | null => entries[0]?.occurredAt ?? null;

		let alive = true;
		let gesture = false;
		let gestureTimer: number | null = null;
		let pointerDown = false;
		let pointerDrag = false;
		let downAt: { x: number; y: number } | null = null;
		let bottomBefore = 0;
		let lastWriteAt: number | null = null;
		let writeTimer: number | null = null;
		let fitTimer: number | null = null;
		let inFlight = false;
		let done = false;
		/** After a failed write any later pass may try again, not only a fresh crossing. */
		let retry = false;
		let pending: string | null = null;

		const scrollRoot = (): HTMLElement =>
			document.scrollingElement instanceof HTMLElement
				? document.scrollingElement
				: document.documentElement;

		const scrollSpan = (): number => {
			const span = scrollRoot().scrollHeight - scrollRoot().clientHeight;
			return Number.isFinite(span) ? Math.max(0, span) : Number.POSITIVE_INFINITY;
		};

		const scrollRoom = (): number => {
			const room = scrollRoot().scrollHeight - scrollRoot().clientHeight - scrollRoot().scrollTop;
			return Number.isFinite(room) ? Math.max(0, room) : 0;
		};

		/** Bottom of the read-up-to line, else of the oldest new row. */
		const edgeBottom = (): number | null => {
			const el =
				root?.querySelector('[data-cfp-line]') ??
				Array.from(root?.querySelectorAll('[data-new]') ?? []).pop();
			return el instanceof HTMLElement ? el.getBoundingClientRect().bottom : null;
		};

		const captureBottom = (): void => {
			const bottom = edgeBottom();
			if (bottom !== null) bottomBefore = bottom;
		};

		const send = async (time: string, keepalive: boolean): Promise<void> => {
			inFlight = true;
			lastWriteAt = Date.now();
			let ok = false;
			try {
				const response = await fetch(
					'/api/cfp/read-marker',
					markerPutInit({ readUpTo: time }, keepalive),
				);
				ok = response.ok;
			} catch {
				ok = false;
			}
			inFlight = false;
			if (!alive) return;
			if (ok) {
				done = true;
				cleared = true;
				onCleared();
			} else {
				retry = true;
			}
		};

		const flushPending = (): void => {
			if (writeTimer !== null) {
				window.clearTimeout(writeTimer);
				writeTimer = null;
			}
			if (pending === null || done || inFlight) return;
			const time = pending;
			pending = null;
			void send(time, true);
		};

		const enqueue = (time: string): void => {
			if (done || inFlight || writeTimer !== null) return;
			pending = time;
			if (fitTimer !== null) {
				window.clearTimeout(fitTimer);
				fitTimer = null;
			}
			const delay = nextWriteDelayMs(lastWriteAt, Date.now(), 'wait');
			if (delay === 0) {
				flushPending();
				return;
			}
			writeTimer = window.setTimeout(() => {
				writeTimer = null;
				flushPending();
			}, delay);
		};

		const evaluate = (): void => {
			if (!alive || !gesture || done) return;
			const bottomAfter = edgeBottom();
			if (bottomAfter === null) return;
			const time = readUpToOnUserScroll({
				hasAccount,
				entryQuery: false,
				entries,
				readUpTo: cfp.readUpTo,
				bottomBefore: retry ? Number.MAX_SAFE_INTEGER : bottomBefore,
				bottomAfter,
				viewportTop: 0,
				scrollRoom: scrollRoom(),
				userScroll: true,
				pointerDrag,
				scrollSpan: scrollSpan(),
			});
			bottomBefore = bottomAfter;
			if (time !== null) enqueue(time);
		};

		const holdGesture = (): void => {
			gesture = true;
			if (gestureTimer !== null) window.clearTimeout(gestureTimer);
			gestureTimer = window.setTimeout(() => {
				gestureTimer = null;
				gesture = false;
			}, GESTURE_HOLD_MS);
		};

		const noteUserScroll = (): void => {
			pointerDrag = false;
			holdGesture();
		};

		const onKey = (event: KeyboardEvent): void => {
			if (!SCROLL_KEYS.has(event.key)) return;
			const target = event.target;
			if (target instanceof Element && target.closest('button, a, input, textarea, select')) return;
			noteUserScroll();
		};

		const onPointerDown = (event: PointerEvent): void => {
			pointerDown = true;
			downAt =
				Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
					? { x: event.clientX, y: event.clientY }
					: null;
		};

		const onTouchMove = (event: TouchEvent): void => {
			const point = event.touches?.[0];
			if (!point || swipeTravelled(downAt, point.clientX, point.clientY)) {
				noteUserScroll();
				return;
			}
			pointerDrag = true;
			holdGesture();
		};

		const onPointerMove = (event: PointerEvent): void => {
			if (!pointerDown || (event.movementX === 0 && event.movementY === 0)) return;
			if (event.pointerType === 'touch' && swipeTravelled(downAt, event.clientX, event.clientY)) {
				noteUserScroll();
				return;
			}
			pointerDrag = true;
			holdGesture();
		};

		const onPointerUp = (): void => {
			pointerDown = false;
			downAt = null;
		};

		const onWindowScroll = (): void => {
			if (!gesture) {
				captureBottom();
				return;
			}
			evaluate();
			holdGesture();
		};

		const onPageHide = (): void => {
			flushPending();
		};

		captureBottom();
		if (fitTimerArmed({ hasAccount, entries, readUpTo: cfp.readUpTo, scrollSpan: scrollSpan() })) {
			fitTimer = window.setTimeout(() => {
				fitTimer = null;
				const time = newest();
				if (time !== null) enqueue(time);
			}, FIT_OPEN_MS);
		}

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
			// An in-app link does not fire pagehide. Send a queued clear now.
			flushPending();
			alive = false;
			if (gestureTimer !== null) window.clearTimeout(gestureTimer);
			if (fitTimer !== null) window.clearTimeout(fitTimer);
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
</script>

<div class="cfp" bind:this={root}>
	<h2>{heading}</h2>
	{#if showPlus && lineBefore >= 0}
		<p class="hint">
			New items first. The +{newCount} clears once you've scrolled past the read-up-to line.
		</p>
	{/if}
	{#if shown.length === 0}
		<p class="nothing">nothing yet</p>
	{:else}
		<ul>
			{#each shown as entry, index (entry.id)}
				{#if index === lineBefore && cfp.readUpTo !== null}
					<li class="line" role="presentation" data-cfp-line>
						<span>read up to {cfpTimeLabel(cfp.readUpTo, now, true)}</span>
					</li>
				{/if}
				{#if isRemovedStub(entry)}
				<li class="removal">
					<span class="removal-text">{entry.text}</span>
				</li>
				{:else}
				<li class:new={isNew[index]} data-new={isNew[index] ? 'true' : undefined}>
					<span class="time">{cfpTimeLabel(entry.roundupAt, now)}</span>
					<span class="body">
						{#if entry.topic}<span class="topic">{entry.topic}</span>{/if}
						{#if entry.title}<span class="title">{entry.title}</span>{/if}
						{#if isHttpUrl(entry.url)}
							{#if entry.sourceName}
								<a class="source" href={entry.url}>{entry.sourceName}<span class="arrow" aria-hidden="true">↗</span></a>
							{:else}
								<a class="source" href={entry.url} aria-label="Open source">↗</a>
							{/if}
						{:else if entry.sourceName}
							<span class="source">{entry.sourceName}</span>
						{/if}
						{#if entry.status}<span class="status status-{entry.status}">{entry.status}</span>{/if}
					</span>
				</li>
				{/if}
			{/each}
		</ul>
		{#if hidden}
			<button type="button" onclick={() => (expanded = !expanded)}>
				{expanded ? 'Show fewer' : 'Show all'}
			</button>
		{/if}
	{/if}
	{#if footerText && cfp.footer}
		<p class="footer">{cfpFooterDayPrefix(cfp.footer.day, now)}{footerText}</p>
	{/if}
</div>

<style>
	.cfp {
		background: #111114;
		border: 1px solid #232328;
		border-radius: 8px;
		padding: 0.75rem 1rem;
		overflow-wrap: anywhere;
		min-width: 0;
	}

	h2 {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #62626a;
	}

	.hint {
		margin: 0.35rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #9a9aa2;
	}

	.nothing {
		margin: 0.6rem 0 0;
		color: #9a9aa2;
	}

	ul {
		list-style: none;
		margin: 0.6rem 0 0;
		padding: 0;
	}

	li {
		display: grid;
		grid-template-columns: 4.5rem minmax(0, 1fr);
		gap: 0 0.75rem;
		padding: 0.5rem 0 0.5rem 0.5rem;
		border-top: 1px solid #232328;
		border-left: 3px solid transparent;
	}

	/* A removed row: the line takes both columns. */
	.removal-text {
		grid-column: 1 / -1;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #9a9aa2;
	}

	li.new {
		border-left-color: #8fb0ff;
	}

	li.new .time {
		color: #8fb0ff;
	}

	li.line {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.4rem 0;
		border-left: 0;
		color: #8fb0ff;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	li.line::before,
	li.line::after {
		content: '';
		flex: 1;
		border-top: 1px solid #2c3b66;
	}

	li.line span {
		text-align: center;
	}

	.time {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #62626a;
		overflow-wrap: anywhere;
	}

	.topic {
		color: #ececee;
		margin-right: 0.4em;
	}

	.title {
		color: #9a9aa2;
		margin-right: 0.4em;
	}

	.source,
	.arrow {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #62626a;
		margin-right: 0.4em;
	}

	.arrow {
		margin: 0 0 0 0.2em;
	}

	a.source {
		text-decoration: none;
	}

	.status {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		text-transform: lowercase;
	}

	.status-working {
		color: #f2a93b;
	}

	.status-unconfirmed {
		color: #f0585d;
	}

	.status-confirmed {
		color: #3ecf8e;
	}

	button {
		margin-top: 0.6rem;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: #ececee;
		background: transparent;
		border: 1px solid #34343a;
		border-radius: 6px;
		padding: 0.25rem 0.7rem;
		cursor: pointer;
	}

	.footer {
		margin: 0.7rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #62626a;
	}
</style>
