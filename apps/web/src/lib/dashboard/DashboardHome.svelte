<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import YourStoriesBox from './YourStoriesBox.svelte';
	import {
		PICKER_HREF,
		confirmFirstRun,
		pickableStories,
		readSkipped,
		sessionStore,
		STORIES_LIST_HREF,
		showsPicker,
	} from '$lib/firstRun/firstRun';
	import DevelopingList, {
		isDashboardCategory,
		isDashboardStory,
		isHiddenStory,
		type DashboardCategory,
		type DashboardStory,
		type HiddenStory,
	} from './DevelopingList.svelte';
	import { isBreakingList, type BreakingItem } from './breakingItem';
	import MovingFeed from './MovingFeed.svelte';
	import CfpList, { isCfpBlock, type CfpBlock } from './CfpList.svelte';
	import MorningCards, { type MorningDeck } from './MorningCards.svelte';
	import { parseMarketSeries, type MarketSeriesView } from './sparkline';
	import { accountOf, createPageAccount } from '$lib/shell/pageAccount';
	import RefreshHeader from '$lib/shell/RefreshHeader.svelte';
	import { isHeaderUpdates, type HeaderUpdates } from '$lib/shell/headerTimes';
	import TrackersLine, { type Trackers } from './TrackersLine.svelte';
	import TopicsHeatmap from '$lib/topics/TopicsHeatmap.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import UnreachableNotice from '$lib/shell/UnreachableNotice.svelte';
	import FeedsLine from '$lib/admin/FeedsLine.svelte';
	import { readFeeds, type Feed } from '$lib/admin/feeds';
	import MissingLinksLine from '$lib/admin/MissingLinksLine.svelte';
	import SuggestionsLine from '$lib/suggest/SuggestionsLine.svelte';
	import { readQueue } from '$lib/suggest/suggestions';
	import { readMissingLinks, waitBriefly, type MissingLinkGroup } from '$lib/admin/missingLinks';
	import LostBanner from '$lib/shell/LostBanner.svelte';
	import { classifyFailure, isOnline, statusClass, type FailureKind } from '$lib/api/reachability';
	import type { LiveStatus } from '$lib/shell/LiveChip.svelte';
	import { createLiveStream, type LiveStream } from '$lib/shell/liveStream';
	import Skeleton from '$lib/shell/Skeleton.svelte';
	import { myTopicsFromOverview, type MyTopicsData } from '$lib/topics/myTopics';
	import {
		defaultScope,
		followedIds,
		parsePanelSettings,
		readScope,
		shownPanels,
		yoursOnly,
		SCOPE_KEY,
		type FeedScope,
		type PanelSettings,
	} from './homePanels';

	/**
	 * Home at / and /shell, the same page for every account (NEWS-459): its panels come from the
	 * account's settings (`/api/me/settings`). The nav is in the first render. Block headings appear
	 * after /api/me and /api/dashboard. A 401 skips the blocks.
	 */

	type DashboardOk = {
		ok: true;
		developing: DashboardStory[];
		quiet: DashboardStory[];
		hidden: HiddenStory[];
		categories: DashboardCategory[];
		trackers: Trackers;
		/** Left out for an account that may not see Morning (NEWS-446); Home then draws no Morning. */
		morning?: MorningDeck;
		breaking: BreakingItem[];
		cfp: CfpBlock;
		/** The header's update times (NEWS-340). An older server omits them. */
		updates?: HeaderUpdates;
	};

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable'; failure: FailureKind; tries: number }
		| { kind: 'ready'; dashboard: DashboardOk; hasAccount: boolean; panels: PanelSettings | null };

	let view = $state<View>({ kind: 'loading' });
	/**
	 * NEWS-462: Home was loaded, then a read failed. The last good view stays under a line that says
	 * so (Follow and Hide are off); `tries` counts the failed reads since.
	 */
	let lost = $state<{ failure: FailureKind; tries: number } | null>(null);
	/** NEWS-445: from /api/me; the header shows Refresh to the admin only. */
	let admin = $state(false);
	/** NEWS-547: agents' new entries with no source link, read for the admin alone. */
	let missingLinks = $state<MissingLinkGroup[]>([]);
	let feeds = $state<Feed[]>([]);
	/** NEWS-522: readers' suggestions waiting for the admin. */
	let suggestions = $state(0);
	/** The Topics heatmap's data (My topics, NEWS-312 and NEWS-386), read after the dashboard is ready. */
	let myTopics = $state<MyTopicsData | null>(null);
	let myTopicsLoaded = $state(false);

	/** The last overview body read, for the My topics counts. */
	let overviewBody: unknown = null;
	/** Set by a load; the header's next finished overview read fills My topics (polls do not). */
	let topicsPending = false;
	let headerLoaded = false;
	/** The header and its shared refresh watch (NEWS-345). */
	let header = $state<{ reload: () => Promise<void> } | null>(null);

	function onOverview(body: unknown): void {
		overviewBody = body;
	}

	function onLoaded(): void {
		headerLoaded = true;
		// The first view waits for My topics (NEWS-410), so its read starts as soon as the overview is in.
		if (view.kind === 'loading' && !firstTopicsStarted) {
			firstTopicsStarted = true;
			void loadTopics().finally(firstTopicsSettled);
			return;
		}
		if (!topicsPending) return;
		topicsPending = false;
		void loadTopics();
	}

	/** The newest My topics read; an older read that lands later is dropped. */
	let topicsGeneration = 0;
	async function loadTopics(): Promise<void> {
		const generation = ++topicsGeneration;
		let data: MyTopicsData | null = null;
		try {
			data = overviewBody === null ? null : await myTopicsFromOverview(overviewBody);
		} catch {
			data = null;
		}
		if (!alive || generation !== topicsGeneration) return;
		myTopics = data;
		myTopicsLoaded = true;
	}

	/**
	 * NEWS-410: the first view paints with My topics in, so the Topics heatmap takes its final room
	 * (its tiles, or the one-line note) at once and nothing below it (CFP, Quiet) moves when it lands.
	 * The wait is capped at TOPICS_WAIT_MS after the dashboard read; a slower read lands as before.
	 */
	const TOPICS_WAIT_MS = 1500;
	let firstTopicsStarted = false;
	let firstTopicsSettled: () => void = () => {};
	const firstTopics = new Promise<void>((resolve) => {
		firstTopicsSettled = resolve;
	});
	async function firstTopicsOrTimeout(): Promise<void> {
		let timer: ReturnType<typeof setTimeout> | null = null;
		try {
			await Promise.race([firstTopics, new Promise<void>((resolve) => (timer = setTimeout(resolve, TOPICS_WAIT_MS)))]);
		} finally {
			if (timer !== null) clearTimeout(timer);
		}
	}

	/** "Only trackers with news" (NEWS-340): off at first, then remembered in this browser. */
	const ONLY_NEWS_KEY = 'informed-news:only-trackers-with-news';
	let onlyWithNews = $state(false);
	/** The CFP data whose +N the block has cleared; a reload with new CFP data starts afresh. */
	let cfpClearedKey = $state<string | null>(null);
	/** NEWS-347: the weather card (id and time) whose +1 this page has cleared. */
	let weatherClearedKey = $state<string | null>(null);
	/** One action rule across the Developing and Quiet boxes. */
	let actionSeq = $state(0);
	function nextAction(): number {
		actionSeq += 1;
		return actionSeq;
	}

	function readOnlyWithNews(): boolean {
		try {
			return window.localStorage.getItem(ONLY_NEWS_KEY) === 'true';
		} catch {
			return false;
		}
	}

	function setOnlyWithNews(on: boolean): void {
		onlyWithNews = on;
		try {
			window.localStorage.setItem(ONLY_NEWS_KEY, on ? 'true' : 'false');
		} catch {
			// Storage can be off; the switch still works for this visit.
		}
	}

	/**
	 * Live push (NEWS-384). Signed in, Home opens `/api/stream` once its first read is ready. Each
	 * event re-reads the dashboard in the background; the feed holds the new rows behind
	 * "↑ N new · show". The 5-minute re-check stays as the fallback.
	 */
	let live = $state<LiveStatus | null>(null);
	/** True while the view on screen came from a push read (the feed then holds new rows). */
	let fromPush = $state(false);
	/** When the last good dashboard read landed, for OFF · AS OF. */
	let lastGoodAt = $state<number | null>(null);
	let stream: LiveStream | null = null;
	let pushTimer: ReturnType<typeof setTimeout> | null = null;
	/** Events close together make one read. */
	const PUSH_SETTLE_MS = 250;

	/** Signed out: no stream and no chip. */
	function signedOut(): void {
		stream?.stop();
		stream = null;
		live = null;
		admin = false;
		missingLinks = [];
		feeds = [];
		suggestions = 0;
		lost = null;
		view = { kind: 'signed-out' };
	}

	function startLive(): void {
		// A browser with no EventSource keeps the 5-minute re-check alone.
		if (stream !== null || !alive || typeof EventSource === 'undefined') return;
		live = { state: 'connecting', since: null, asOf: lastGoodAt };
		stream = createLiveStream({
			onState: (state, since) => {
				live = { state, since, asOf: lastGoodAt };
			},
			onChange: (kinds) => {
				if (kinds.includes('morning')) seriesStale = true;
				schedulePush();
			},
			// A dropped stream came back: read once for anything sent meanwhile.
			onResync: () => schedulePush(),
		});
		stream.start();
	}

	function schedulePush(): void {
		if (pushTimer !== null) clearTimeout(pushTimer);
		pushTimer = setTimeout(() => {
			pushTimer = null;
			void pushRead();
		}, PUSH_SETTLE_MS);
	}

	/** A pushed read waits for a Follow, Hide or first load in flight, then reads in the background. */
	async function pushRead(): Promise<void> {
		if (!alive || view.kind !== 'ready') return;
		if (foregroundLoads > 0 || pendingActions > 0) {
			schedulePush();
			return;
		}
		await loadOnce(true, true);
	}

	/**
	 * The Market sparklines' series (NEWS-385), read after the first ready view, like the other Home
	 * reads. A failed read leaves it as it was (null on the first read: value only). The 5-minute
	 * re-check does not read it again; a live push that names `morning` does.
	 */
	let marketSeries = $state<MarketSeriesView | null>(null);
	let seriesRequested = false;
	let seriesStale = false;
	let seriesGeneration = 0;

	async function loadSeries(): Promise<void> {
		seriesRequested = true;
		seriesStale = false;
		const generation = ++seriesGeneration;
		try {
			const response = await fetch(apiUrl('/api/morning/market/series?days=7'), { credentials: 'include' });
			if (!response.ok) return;
			const parsed = parseMarketSeries(await response.json().catch(() => null));
			if (generation === seriesGeneration && alive && parsed !== null) marketSeries = parsed;
		} catch {
			// Value only: the card shows its figures with no line and no error text.
		}
	}

	/** NEWS-527: whose Home this is. Every load reads `/api/me`, so each one checks it. */
	const pageAccount = createPageAccount();
	/** A newer load drops an older one that is still in flight. */
	let loadGeneration = 0;
	/** False after unmount. */
	let alive = true;

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function isDashboard(value: unknown): value is DashboardOk {
		if (!isRecord(value) || value.ok !== true) return false;
		if (!Array.isArray(value.developing) || !value.developing.every(isDashboardStory)) return false;
		if (!Array.isArray(value.quiet) || !value.quiet.every(isDashboardStory)) return false;
		if (!Array.isArray(value.hidden) || !value.hidden.every(isHiddenStory)) return false;
		if (!Array.isArray(value.categories) || !value.categories.every(isDashboardCategory)) return false;
		if (!isRecord(value.trackers) || !Array.isArray(value.trackers.stories)) return false;
		if (value.morning !== undefined && !isRecord(value.morning)) return false;
		if (!isBreakingList(value.breaking)) return false;
		if (!isCfpBlock(value.cfp)) return false;
		if (value.updates !== undefined && !isHeaderUpdates(value.updates)) return false;
		return true;
	}

	/** Same key, same block: item ids, newCount and readUpTo. */
	function weatherKey(dashboard: { morning?: { weather: { id: string; postedAt: string } | null } }): string | null {
		const card = dashboard.morning?.weather ?? null;
		return card === null ? null : `${card.id}@${card.postedAt}`;
	}

	function cfpKey(cfp: CfpBlock): string {
		return JSON.stringify([cfp.items.map((entry) => [entry.id, 'removed' in entry]), cfp.newCount, cfp.readUpTo]);
	}

	/**
	 * `background` is the 5-minute and tab-visible re-check (NEWS-366): a failed read other than
	 * a 401 keeps the last good dashboard instead of replacing it with "data unavailable".
	 */
	async function load(background = false): Promise<void> {
		if (background) return loadOnce(true);
		foregroundLoads += 1;
		try {
			await loadOnce(false);
		} finally {
			foregroundLoads -= 1;
		}
	}

	/** Foreground loads in flight (first load, Follow, Hide reloads). A background re-check waits its turn. */
	let foregroundLoads = 0;
	/** Follow/Hide requests in flight, before their reload starts (NEWS-369). */
	let pendingActions = 0;
	function setPending(pending: boolean): void {
		pendingActions += pending ? 1 : -1;
	}

	async function loadOnce(background: boolean, pushed = false): Promise<void> {
		// NEWS-462: a failed read keeps the last good view with a line above it; with nothing to keep, it
		// draws the unreachable (or "went wrong on our side", or offline) state.
		const unavailable = (input: Parameters<typeof classifyFailure>[0] = { thrown: true }): void => {
			const failure = classifyFailure(input, isOnline());
			if (view.kind === 'ready') {
				lost = { failure, tries: (lost?.tries ?? 0) + 1 };
				return;
			}
			view = { kind: 'unavailable', failure, tries: (view.kind === 'unavailable' ? view.tries : 0) + 1 };
		};
		const generation = ++loadGeneration;
		try {
			const me = await fetch(apiUrl('/api/me'), { credentials: 'include' });
			if (generation !== loadGeneration) return;
			if (me.status === 401) {
				signedOut();
				return;
			}
			// A failed /api/me leaves Home in the same state as a failed dashboard read.
			if (statusClass(me.status) !== 'ok') {
				unavailable({ status: me.status });
				return;
			}
			const meBody: unknown = await me.json().catch(() => null);
			if (generation !== loadGeneration || !alive) return;
			if (pageAccount.changed(accountOf(meBody))) return;
			const account = isRecord(meBody) && isRecord(meBody.user);
			// NEWS-445: the header shows Refresh to the admin only.
			admin = isRecord(meBody) && meBody.admin === true;
			// NEWS-459: the account's Home panels, read alongside the dashboard. No account (the
			// password-only sign-in): none, and Home uses the defaults. A failed read ('failed') keeps
			// the panels already on screen, as a failed re-check keeps the last good view (NEWS-366);
			// only a first view with nothing to keep falls back to the defaults.
			const panelsRead: Promise<PanelSettings | null | 'failed'> = account
				? fetch(apiUrl('/api/me/settings'), { credentials: 'include' })
						.then(async (settings) =>
							settings.ok ? (parsePanelSettings(await settings.json().catch(() => null)) ?? 'failed') : 'failed',
						)
						.catch(() => 'failed' as const)
				: Promise.resolve(null);
			// The admin's notices (NEWS-547, NEWS-551, NEWS-522), read alongside too, so each line lands with the
			// first view. A failed read keeps the last one.
			const noticesRead: Promise<unknown> = admin
				? Promise.all([
						readMissingLinks().then((groups) => {
							if (groups !== null && alive && generation === loadGeneration) missingLinks = groups;
						}),
						readFeeds().then((read) => {
							if (read !== null && alive && generation === loadGeneration) feeds = read;
						}),
						readQueue().then((read) => {
							if (read.kind === 'ready' && alive && generation === loadGeneration) suggestions = read.value.counts.waiting;
						}),
					])
				: Promise.resolve();
			if (!admin) {
				missingLinks = [];
				feeds = [];
				suggestions = 0;
			}
			const noticesWait = waitBriefly(noticesRead);
			const dashboard = await fetch(apiUrl('/api/dashboard'), { credentials: 'include' });
			if (generation !== loadGeneration) return;
			if (dashboard.status === 401) {
				signedOut();
				return;
			}
			const body: unknown = await dashboard.json().catch(() => null);
			if (generation !== loadGeneration) return;
			if (!dashboard.ok || !isDashboard(body)) {
				unavailable({ status: dashboard.status, unparsable: dashboard.ok });
				return;
			}
			const read = await panelsRead;
			if (generation !== loadGeneration || !alive) return;
			const panels = read !== 'failed' ? read : view.kind === 'ready' && view.hasAccount ? view.panels : null;
			// A push read that lands while a Follow or Hide is in flight would show data from before
			// the write: drop it and read again once the action is done.
			if (pushed && (pendingActions > 0 || foregroundLoads > 0)) {
				schedulePush();
				return;
			}
			const wasReady = view.kind === 'ready';
			// Nothing to wait for when the overview came while no first view was loading (a failed first read).
			const topicsWait = !background && !pushed && !(headerLoaded && !firstTopicsStarted);
			if (!wasReady) {
				await Promise.all([noticesWait, topicsWait ? firstTopicsOrTimeout() : undefined]);
				if (generation !== loadGeneration || !alive) return;
			}
			// While live, a background re-check holds new rows like a push (when OFF it puts them in, as before), so nothing jumps in
			// above the reader without a tap. A Follow, Hide or first load shows the list as read.
			fromPush = pushed || (background && stream?.state === 'live');
			lastGoodAt = Date.now();
			if (live !== null) live = { ...live, asOf: lastGoodAt };
			lost = null;
			view = { kind: 'ready', dashboard: body, hasAccount: account, panels };
			const showsMorning = shownPanels(panels, { admin, morningSent: body.morning !== undefined }).has('morning');
			if (showsMorning && body.morning?.market != null && (!seriesRequested || seriesStale)) void loadSeries();
			startLive();
			// A good read after the stream gave up: try live again (a deploy can outlast the backoff).
			if (stream?.state === 'off') stream.retry();
			// A later load reads the overview again; My topics follows the read that lands.
			if (wasReady) {
				topicsPending = true;
				// The background re-check awaits the header read itself (see recheck).
				if (!background) void header?.reload();
			} else if (firstTopicsStarted) {
				// The first My topics read is in, or still on its way (past the wait); it fills the heatmap.
			} else if (headerLoaded) void loadTopics();
			else topicsPending = true;
		} catch {
			if (generation !== loadGeneration || !alive) return;
			unavailable();
		}
	}

	/** The retry button and the automatic retry: read again, in front, with the last view kept. */
	async function retryNow(): Promise<void> {
		const wasReady = view.kind === 'ready';
		await load(false);
		// A load on a ready page reads the header again itself; a first view that had failed does not.
		if (!wasReady && view.kind === 'ready') void header?.reload();
	}

	/**
	 * The header's 5-minute and tab-visible re-check (NEWS-366). Home supplies the header times
	 * with the dashboard, so it re-loads the dashboard, then re-reads the header whatever the
	 * dashboard read did (a failed read keeps the last view). Awaiting both keeps the watch's
	 * one-at-a-time guard held until the overview read ends.
	 */
	async function recheck(): Promise<void> {
		// A foreground load is in flight: skip, so the re-check cannot drop a Follow/Hide reload.
		if (foregroundLoads > 0 || pendingActions > 0) return;
		await load(true);
		await header?.reload();
	}

	/** NEWS-462: why Follow and Hide are off while the last good view is on screen. */
	const actionsOff = $derived(lost === null ? null : "Can't reach the news service");

	/** NEWS-459: What's moving's Yours/All choice in this browser, or null for the default. */
	let storedScope = $state<FeedScope | null>(null);

	function setScope(scope: FeedScope): void {
		storedScope = scope;
		// A tap is the reader's own change: the new list shows at once, never behind "N new".
		fromPush = false;
		try {
			window.localStorage.setItem(SCOPE_KEY, scope);
		} catch {
			// Storage can be off; the switch still works for this visit.
		}
	}

	const shown = $derived(
		view.kind === 'ready'
			? shownPanels(view.panels, { admin, morningSent: view.dashboard.morning !== undefined })
			: new Set<string>(),
	);
	const followed = $derived(
		view.kind === 'ready' ? followedIds(view.dashboard.developing, view.dashboard.quiet) : new Set<string>(),
	);
	/** Yours/All only for an account; the password-only sign-in follows nothing. */
	const scope = $derived<FeedScope | null>(
		view.kind === 'ready' && view.hasAccount ? defaultScope(storedScope, followed.size > 0) : null,
	);
	const feed = $derived(
		view.kind !== 'ready'
			? { breaking: [], developing: [] }
			: scope === 'yours'
				? yoursOnly(view.dashboard.breaking, view.dashboard.developing, followed)
				: { breaking: view.dashboard.breaking, developing: view.dashboard.developing },
	);

	/**
	 * NEWS-458: the newest shared stories, offered in the "Your stories" box when an account follows
	 * none (it replaces the Stories panel until something is followed).
	 */
	const offered = $derived(view.kind === 'ready' ? pickableStories(view.dashboard.developing, view.dashboard.quiet) : []);
	const emptyHome = $derived(view.kind === 'ready' && view.hasAccount && followed.size === 0 && offered.length > 0);

	/**
	 * NEWS-458: a first sign-in goes to the picker once the topic states are known. Checked once per
	 * Home mount, so unfollowing the only story later in the session never redirects.
	 */
	let pickerChecked = false;
	$effect(() => {
		if (pickerChecked || view.kind !== 'ready' || !myTopicsLoaded || myTopics === null) return;
		pickerChecked = true;
		const topicStates = myTopics.canFollow && myTopics.statesUnknown !== true ? myTopics.states : null;
		const first = showsPicker({
			hasAccount: view.hasAccount,
			admin,
			developing: view.dashboard.developing,
			quiet: view.dashboard.quiet,
			hidden: view.dashboard.hidden,
			cfpReadUpTo: view.dashboard.cfp.readUpTo,
			topicStates,
			skipped: readSkipped(sessionStore()),
		});
		if (!first) return;
		void confirmFirstRun().then((confirmed) => {
			if (confirmed && alive) void goto(PICKER_HREF, { replaceState: true });
		});
	});

	/**
	 * NEWS-459: the grid rows for the panels drawn, so a hidden panel leaves no empty row and no
	 * doubled gap. Wide: trackers, Morning, then the feed and Stories beside the rail. Narrow: the
	 * phone order (NEWS-382). With the Stories panel off (NEWS-518) its area holds the link to the
	 * Stories page.
	 */
	function gridAreas(panels: ReadonlySet<string>, empty = false): string {
		const wide = [
			"'trackers trackers'",
			...(panels.has('morning') ? ["'morning morning'"] : []),
			...(empty ? ["'yours right'"] : []),
			...(panels.has('moving') ? ["'moving right'"] : []),
			...(empty ? [] : ["'developing right'"]),
		];
		const rows = [...wide.slice(0, -1).map(() => 'auto'), '1fr'].join(' ');
		const narrow = ['trackers', 'yours', 'moving', 'morning', 'developing', 'topics', 'cfp', 'quiet']
			.filter((area) =>
				area === 'trackers' || (area === 'yours' ? empty : area === 'developing' ? !empty : panels.has(area)),
			)
			.map((area) => `'${area}'`);
		return `--areas-wide: ${wide.join(' ')}; --rows-wide: ${rows}; --areas-narrow: ${narrow.join(' ')}`;
	}

	onMount(() => {
		onlyWithNews = readOnlyWithNews();
		storedScope = readScope(window.localStorage);
		void load();
		return () => {
			alive = false;
			stream?.stop();
			stream = null;
			if (pushTimer !== null) clearTimeout(pushTimer);
		};
	});
</script>

<div class="dash">
	<RefreshHeader
		bind:this={header}
		current="home"
		active={view.kind === 'ready'}
		pending={view.kind === 'loading'}
		updates={view.kind === 'ready' ? (view.dashboard.updates ?? null) : null}
		{onOverview}
		{onLoaded}
		onRecheck={recheck}
		{live}
		{admin}
		cantReach={(view.kind === 'unavailable' && view.failure === 'unreachable') ||
			(lost !== null && lost.failure === 'unreachable')}
	/>

	{#if view.kind === 'loading'}
		<!-- NEWS-362: static skeletons in the same grid areas, so the data lands without moving the
		     header or the boxes. Refresh and the background re-check keep the loaded view instead. -->
		<LoadingStatus />
		<div class="skeleton" data-skeleton-page="home" aria-hidden="true">
			<div class="grid">
				<div class="area trackers sk-trackers" data-area="trackers">
					<Skeleton kind="title" width="220px" height="20px" />
					<Skeleton width="90px" />
					<Skeleton width="70px" />
					<Skeleton width="110px" />
				</div>
				<div class="area moving" data-area="moving">
					<Skeleton kind="box">
						<Skeleton width="30%" />
						{#each ['88%', '70%', '80%', '64%'] as width, row (row)}
							<div class="sk-row">
								<Skeleton width="60px" />
								<div class="sk-lines"><Skeleton width="22%" /><Skeleton kind="title" {width} /></div>
							</div>
						{/each}
					</Skeleton>
				</div>
				<div class="area morning" data-area="morning">
					<Skeleton width="72px" />
					<div class="sk-cards">
						{#each [4, 4, 3] as lines, card (card)}
							<Skeleton kind="box" height="118px">
								<Skeleton width="45%" />
								{#each Array.from({ length: lines - 1 }) as _, line (line)}
									<Skeleton width={line === lines - 2 ? '80%' : undefined} />
								{/each}
							</Skeleton>
						{/each}
					</div>
				</div>
				<div class="area developing" data-area="developing">
					<div class="all-stories"><Skeleton width="150px" /></div>
				</div>
				<div class="column right" data-column="right">
					<div class="area topics" data-area="topics">
						<Skeleton kind="box">
							<Skeleton width="45%" />
							<div class="sk-tiles">
								{#each Array.from({ length: 6 }) as _, tile (tile)}
									<Skeleton kind="tile" />
								{/each}
							</div>
						</Skeleton>
					</div>
					<div class="area cfp" data-area="cfp">
						<Skeleton kind="box">
							<Skeleton width="40%" />
							<Skeleton />
							<Skeleton width="90%" />
							<Skeleton />
							<Skeleton width="75%" />
						</Skeleton>
					</div>
				</div>
			</div>
		</div>
	{:else if view.kind === 'signed-out'}
		<p class="notice"><a href="/shell/sign-in">Sign in to see the dashboard</a></p>
	{:else if view.kind === 'unavailable'}
		<UnreachableNotice kind={view.failure} place="home" tries={view.tries} onRetry={retryNow} />
	{:else if view.kind === 'ready'}
		{#if lost !== null}
			<LostBanner kind={lost.failure} at={lastGoodAt} tries={lost.tries} onRetry={retryNow} />
		{/if}
		{#if admin}
			<FeedsLine {feeds} />
			<MissingLinksLine groups={missingLinks} />
			<SuggestionsLine waiting={suggestions} />
		{/if}
		<!-- The Round 4 feed-first layout (NEWS-382). The DOM order is the phone's visual order
		     (NEWS-391): trackers, feed, Morning, Developing, then the rail. At 960px and up the grid
		     puts Morning above the feed; below that the rail wrapper is `display: contents`. -->
		<div class="grid" style={gridAreas(shown, emptyHome)}>
			<div class="area trackers" data-area="trackers">
				<TrackersLine
					trackers={!shown.has('morning') ||
					(weatherClearedKey !== null && weatherClearedKey === weatherKey(view.dashboard))
						? { ...view.dashboard.trackers, weather: null }
						: view.dashboard.trackers}
					cfpNew={view.hasAccount && cfpClearedKey !== cfpKey(view.dashboard.cfp) ? view.dashboard.cfp.newCount : 0}
					showSwitch={view.hasAccount && shown.has('stories')}
					onlyWithNews={view.hasAccount && onlyWithNews}
					onToggle={setOnlyWithNews}
				/>
			</div>
			{#if emptyHome}
				<section class="area box yours" data-area="yours">
					<YourStoriesBox stories={offered.slice(0, 4)} total={offered.length} onReload={load} onPending={setPending} canPick={!admin} {actionsOff} />
				</section>
			{/if}
			<!-- "What's moving" (NEWS-383): Breaking items and the stories with news, newest first. A failed
			     background re-check keeps the last dashboard, so the feed keeps its last list. -->
			{#if shown.has('moving')}
				<section class="area moving" data-area="moving">
					<MovingFeed
						breaking={feed.breaking}
						developing={feed.developing}
						pushed={fromPush}
						{scope}
						onScope={setScope}
					/>
				</section>
			{/if}
			{#if shown.has('morning') && view.dashboard.morning !== undefined}
			<section class="area morning" data-area="morning">
				<!-- No hours: the cards carry their own times, which are right in any zone (NEWS-344, Dec 8). -->
				<h2>Morning</h2>
				<MorningCards
					morning={view.dashboard.morning}
					hasAccount={view.hasAccount}
					strip
					{marketSeries}
					weatherNew={view.dashboard.trackers.weather !== null && weatherClearedKey !== weatherKey(view.dashboard)}
					onWeatherCleared={() => {
						if (view.kind === 'ready') weatherClearedKey = weatherKey(view.dashboard);
					}}
				/>
			</section>
			{/if}
			{#if !emptyHome && !shown.has('stories')}
				<p class="area developing all-stories" data-area="developing">
					<a href={STORIES_LIST_HREF}>Browse all stories ›</a>
				</p>
			{:else if !emptyHome}
			<section class="area box developing" data-area="developing">
				<div class="box-head">
					<h2>Stories · following first</h2>
					<p class="hint">+N clears once you scroll past the new entries</p>
				</div>
				<DevelopingList
					part="developing"
					layout="line"
					developing={view.dashboard.developing}
					quiet={view.dashboard.quiet}
					categories={view.dashboard.categories}
					hidden={view.dashboard.hidden}
					hasAccount={view.hasAccount}
					onlyWithNews={view.hasAccount && onlyWithNews}
					{actionSeq}
					onAction={nextAction}
					onReload={load}
					onPending={setPending}
					actionsOff={actionsOff}
				/>
			</section>
			{/if}
			<div class="column right" data-column="right">
				<!-- The Topics heatmap (NEWS-386) draws its own box, with neutral tiles until My topics loads. -->
				{#if shown.has('topics')}
					<div class="area topics" data-area="topics">
						<TopicsHeatmap data={myTopics} loaded={myTopicsLoaded} />
					</div>
				{/if}
				<!-- CfpList draws its own box. -->
				{#if shown.has('cfp')}
				<section class="area cfp" id="cfp" data-area="cfp">
					<!-- A reload with new CFP data remounts the block, so its clearing starts afresh. -->
					{#key cfpKey(view.dashboard.cfp)}
						<CfpList
							cfp={view.dashboard.cfp}
							hasAccount={view.hasAccount}
							compact
							onCleared={() => {
								if (view.kind === 'ready') cfpClearedKey = cfpKey(view.dashboard.cfp);
							}}
						/>
					{/key}
				</section>
				{/if}
				<!-- Quiet folds in the rail (NEWS-382); its rows are unchanged inside. -->
				{#if shown.has('quiet')}
				<section class="area box quiet" data-area="quiet">
					<details>
						<summary
							><h2 class="fold-title">
								Quiet · no change since you read them · {view.dashboard.quiet.length}
							</h2></summary
						>
						<DevelopingList
							part="quiet"
							developing={view.dashboard.developing}
							quiet={view.dashboard.quiet}
							categories={view.dashboard.categories}
							hidden={view.dashboard.hidden}
							hasAccount={view.hasAccount}
							{actionSeq}
							onAction={nextAction}
							onReload={load}
							onPending={setPending}
							actionsOff={actionsOff}
						/>
					</details>
				</section>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.dash {
		min-height: 100vh;
		box-sizing: border-box;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
	}

	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
		grid-template-areas: var(
			--areas-wide,
			'trackers trackers'
			'morning morning'
			'moving right'
			'developing right'
		);
		/* The last row takes any extra height, so a tall rail never opens a gap between the feed
		   and Developing (NEWS-391). The loaded view sets the rows for the panels it draws (NEWS-459). */
		grid-template-rows: var(--rows-wide, auto auto auto 1fr);
		gap: 1rem;
		align-items: start;
	}

	/* The rail stacks its boxes, so a tall feed never stretches a rail row (NEWS-382). */
	.column {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-width: 0;
	}

	.right {
		grid-area: right;
	}

	.area {
		min-width: 0;
	}

	.trackers {
		grid-area: trackers;
	}

	.morning {
		grid-area: morning;
	}

	.moving {
		grid-area: moving;
	}

	.developing {
		grid-area: developing;
	}

	.yours {
		grid-area: yours;
	}

	.all-stories {
		display: flex;
		align-items: center;
		min-height: 44px;
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.all-stories a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: #8fb3ff;
		text-decoration: none;
	}

	.topics {
		grid-area: topics;
	}

	.cfp {
		grid-area: cfp;
	}

	.quiet {
		grid-area: quiet;
	}

	.quiet summary {
		cursor: pointer;
	}

	.fold-title {
		display: inline;
		margin: 0;
	}

	.quiet details[open] summary {
		margin-bottom: 0.6rem;
	}

	.box {
		box-sizing: border-box;
		padding: 1rem 1.1rem 1.1rem;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
	}

	.box-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1rem;
	}


	.hint {
		margin: 0 0 0.7rem;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b93;
	}

	h2 {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.notice {
		margin: 0.4rem 0 1rem;
		color: #8b8b93;
	}

	.notice a {
		color: #ededed;
	}

	/* NEWS-362: the loading skeleton's own pieces. The grid and areas are the loaded ones. */
	.sk-trackers {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		min-height: 2rem;
	}

	.sk-cards {
		display: grid;
		grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr) minmax(0, 1fr);
		gap: 1rem;
		margin-top: 0.7rem;
	}

	.sk-row {
		display: grid;
		grid-template-columns: 84px minmax(0, 1fr);
		gap: 12px;
		padding: 10px 0;
		border-top: 1px solid #1d1d21;
	}

	.sk-lines {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
	}

	.sk-tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}

	/* The Topics heatmap's tile height (NEWS-386). */
	.sk-tiles :global([data-skeleton='tile']) {
		height: 72px;
	}

	/* The Morning cards' own breakpoints (MorningCards.svelte). */
	@media (max-width: 72rem) {
		.sk-cards {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}

		.sk-cards > :global(:last-child) {
			grid-column: 1 / -1;
		}
	}

	@media (max-width: 43.99rem) {
		.sk-cards {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.75rem;
		}
	}

	/* The Topics heatmap's own breakpoint (TopicsHeatmap.svelte): two tiles across on a phone. */
	@media (max-width: 39.99rem) {
		.sk-tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	/* One column until the two-column layout fits, in the Round 4 phone order (NEWS-382):
	   trackers, feed, Morning, Developing, Topics, CFP, Quiet. The fallback is the skeleton's
	   areas, the panels that start on (NEWS-518). */
	@media (max-width: 59.99rem) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas: var(
				--areas-narrow,
				'trackers'
				'moving'
				'morning'
				'developing'
				'topics'
				'cfp'
			);
			grid-template-rows: none;
		}

		.column {
			display: contents;
		}
	}

	@media (max-width: 39.99rem) {
		.dash {
			padding: 0.5rem 0.75rem 1.75rem;
		}

		.grid {
			gap: 0.75rem;
		}

		/* Every button on the page is a 44px target on a phone (NEWS-344). */
		.grid :global(button) {
			min-height: 44px;
		}

		.box {
			padding: 0.85rem 0.8rem 0.9rem;
		}
	}

	/* NEWS-344: on a phone, standalone links and fold rows are 44px targets too. Links inside
	   running text keep their size. */
	@media (max-width: 39.99rem) {
		.dash :global(:is(nav, .crumbs, .note, .notice, .back) a),
		.dash :global(li > a:first-child) {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		/* A list item still, so its disclosure triangle stays. */
		.dash :global(summary) {
			min-height: 44px;
			box-sizing: border-box;
			padding-block: 0.7rem;
		}
	}
</style>
