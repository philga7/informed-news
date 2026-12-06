<script lang="ts">
	import { onMount } from 'svelte';
	import {
		parseBriefStatus,
		postRefresh,
		REFRESH_ERROR,
		REFRESH_LOGIN,
		REFRESH_POLL_MAX_MS,
		REFRESH_POLL_MS,
		settleRefresh,
		type BriefStatus,
	} from '$lib/brief/briefClient';
	import DevelopingList, {
		isDashboardCategory,
		isDashboardStory,
		isHiddenStory,
		type DashboardCategory,
		type DashboardStory,
		type HiddenStory,
	} from './DevelopingList.svelte';
	import BreakingList, { isBreakingList, type BreakingItem } from './BreakingList.svelte';
	import CfpList, { isCfpBlock, type CfpBlock } from './CfpList.svelte';
	import MorningCards, { type MorningDeck } from './MorningCards.svelte';
	import ShellHeader from '$lib/shell/ShellHeader.svelte';
	import { isHeaderUpdates, type HeaderUpdates } from '$lib/shell/headerTimes';
	import TrackersLine, { type Trackers } from './TrackersLine.svelte';
	import MyTopics from '$lib/topics/MyTopics.svelte';
	import {
		myTopicsFromOverview,
		TOPIC_STATE_ERROR,
		withTopicState,
		writeTopicState,
		type MyTopicsData,
		type TopicState,
	} from '$lib/topics/myTopics';

	/**
	 * Home at / and /shell. The nav is in the first render. Block headings appear
	 * after /api/me and /api/dashboard. A 401 skips the blocks.
	 */

	type DashboardOk = {
		ok: true;
		developing: DashboardStory[];
		quiet: DashboardStory[];
		hidden: HiddenStory[];
		categories: DashboardCategory[];
		trackers: Trackers;
		morning: MorningDeck;
		breaking: BreakingItem[];
		cfp: CfpBlock;
		/** The header's update times (NEWS-340). An older server omits them. */
		updates?: HeaderUpdates;
	};

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'ready'; dashboard: DashboardOk; hasAccount: boolean; status: BriefStatus | null };

	let view = $state<View>({ kind: 'loading' });
	/** The My topics box (NEWS-312), read after the dashboard is ready. */
	let myTopics = $state<MyTopicsData | null>(null);
	let myTopicsLoaded = $state(false);
	let myTopicsError = $state<string | null>(null);

	/** The last overview body read, for the My topics counts. */
	let overviewBody: unknown = null;

	async function loadTopics(): Promise<void> {
		myTopics = overviewBody === null ? null : await myTopicsFromOverview(overviewBody);
		myTopicsLoaded = true;
	}

	async function setTopicState(topicId: string, state: TopicState | null): Promise<void> {
		if (!myTopics) return;
		const before = myTopics.states.get(topicId) ?? null;
		myTopicsError = null;
		myTopics = { ...myTopics, states: withTopicState(myTopics.states, topicId, state) };
		if (!(await writeTopicState(topicId, state))) {
			if (myTopics && (myTopics.states.get(topicId) ?? null) === state) {
				myTopics = { ...myTopics, states: withTopicState(myTopics.states, topicId, before) };
			}
			myTopicsError = TOPIC_STATE_ERROR;
		}
	}
	let refreshing = $state(false);
	let refreshMessage = $state<string | null>(null);
	/** "Only trackers with news" (NEWS-340): off at first, then remembered in this browser. */
	const ONLY_NEWS_KEY = 'informed-news:only-trackers-with-news';
	let onlyWithNews = $state(false);
	/** The CFP data whose +N the block has cleared; a reload with new CFP data starts afresh. */
	let cfpClearedKey = $state<string | null>(null);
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
	 * The newest run the server had reported when "Refresh failed" was decided (NEWS-291).
	 * Server times only: a later successful run must be newer than this to clear the message.
	 * `undefined` means no failure is showing.
	 */
	let failedAfterRun: string | null | undefined = undefined;
	/** A newer load drops an older one that is still in flight. */
	let loadGeneration = 0;
	/** False after unmount, so a poll in flight does not schedule another. */
	let refreshWatchAlive = true;
	let runningWatch: { timer: number | null; waited: number } | null = null;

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
		if (!isRecord(value.morning)) return false;
		if (!isBreakingList(value.breaking)) return false;
		if (!isCfpBlock(value.cfp)) return false;
		if (value.updates !== undefined && !isHeaderUpdates(value.updates)) return false;
		return true;
	}

	/** Same key, same block: item ids, newCount and readUpTo. */
	function cfpKey(cfp: CfpBlock): string {
		return JSON.stringify([cfp.items.map((entry) => [entry.id, 'removed' in entry]), cfp.newCount, cfp.readUpTo]);
	}

	/** Overview status only. The shell does not render the Brief's stories. */
	async function loadStatus(): Promise<BriefStatus | null> {
		try {
			const response = await fetch('/api/brief/overview', {
				credentials: 'include',
				cache: 'no-store',
			});
			if (!response.ok) return null;
			const body: unknown = await response.json();
			overviewBody = body;
			return parseBriefStatus(body);
		} catch {
			return null;
		}
	}

	async function load(): Promise<void> {
		const generation = ++loadGeneration;
		try {
			const me = await fetch('/api/me', { credentials: 'include' });
			if (generation !== loadGeneration) return;
			if (me.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const meBody: unknown = await me.json().catch(() => null);
			if (generation !== loadGeneration) return;
			const account = isRecord(meBody) && isRecord(meBody.user);
			const dashboard = await fetch('/api/dashboard', { credentials: 'include' });
			if (generation !== loadGeneration) return;
			if (dashboard.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const body: unknown = await dashboard.json().catch(() => null);
			if (generation !== loadGeneration) return;
			if (!dashboard.ok || !isDashboard(body)) {
				view = { kind: 'unavailable' };
				return;
			}
			const status = await loadStatus();
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			view = { kind: 'ready', dashboard: body, hasAccount: account, status };
			watchRunningFetch();
			void loadTopics();
		} catch {
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			view = { kind: 'unavailable' };
		}
	}

	function clearRunningWatch(): void {
		if (!runningWatch) return;
		if (runningWatch.timer !== null) window.clearTimeout(runningWatch.timer);
		runningWatch = null;
	}

	/**
	 * A load that found a fetch already running has no click to settle. Read the
	 * overview until that run stops. Do not POST. At the poll cap, leave the
	 * running line and do not invent a failure.
	 */
	function watchRunningFetch(): void {
		if (!refreshWatchAlive || refreshing) return;
		if (view.kind !== 'ready' || !view.status?.running) {
			clearRunningWatch();
			return;
		}
		if (runningWatch) return;
		const watch: { timer: number | null; waited: number } = { timer: null, waited: 0 };
		runningWatch = watch;
		const schedule = (): void => {
			watch.timer = window.setTimeout(() => {
				watch.timer = null;
				void readRunningFetch();
			}, REFRESH_POLL_MS);
		};
		const readRunningFetch = async (): Promise<void> => {
			if (!refreshWatchAlive || runningWatch !== watch) return;
			watch.waited += REFRESH_POLL_MS;
			const status = await loadStatus();
			if (!refreshWatchAlive || runningWatch !== watch) return;
			if (status && !status.running) {
				runningWatch = null;
				if (view.kind === 'ready') view = { ...view, status };
				return;
			}
			if (!refreshWatchAlive || runningWatch !== watch) return;
			if (watch.waited >= REFRESH_POLL_MAX_MS) {
				runningWatch = null;
				return;
			}
			schedule();
		};
		schedule();
	}

	async function refreshPipeline(): Promise<void> {
		if (refreshing) return;
		if (view.kind !== 'ready' || view.status === null || !view.status.keysOn || view.status.running) {
			return;
		}
		refreshing = true;
		refreshMessage = null;
		failedAfterRun = undefined;
		clearRunningWatch();
		const generation = loadGeneration;
		const clickedAt = Date.now();
		try {
			const result = await postRefresh();
			if (!refreshWatchAlive || generation !== loadGeneration || view.kind !== 'ready') return;
			// A dropped POST can still be running on the server. Ask before calling it done.
			if (!result.ok && !result.unauthenticated) {
				const outcome = await settleRefresh(clickedAt);
				if (!refreshWatchAlive || generation !== loadGeneration || view.kind !== 'ready') return;
				if (outcome === 'failed') {
					refreshMessage = REFRESH_ERROR;
					failedAfterRun = view.status?.lastFetchAt ?? null;
				}
			} else if (!result.ok) {
				// Same wording as the Brief: an expired session is not fixed by retrying.
				refreshMessage = REFRESH_LOGIN;
			}
			const status = await loadStatus();
			if (!refreshWatchAlive || generation !== loadGeneration || view.kind !== 'ready') return;
			// A non-OK overview, bad JSON, or a network error is null. Keep the line we had.
			if (status === null) return;
			// The status read right after a failure is the newest run known at that failure.
			if (refreshMessage === REFRESH_ERROR) failedAfterRun = status.lastFetchAt;
			view = { ...view, status };
		} catch {
			// An unexpected throw leaves the line as it was.
		} finally {
			refreshing = false;
			if (refreshWatchAlive) watchRunningFetch();
		}
	}

	/** Any status load that reports a successful run ending after the failure clears it. */
	$effect(() => {
		if (view.kind !== 'ready' || view.status === null) return;
		const { lastFetchOk, lastFetchAt } = view.status;
		if (refreshMessage !== REFRESH_ERROR || failedAfterRun === undefined) return;
		if (lastFetchOk !== true || lastFetchAt === null) return;
		if (failedAfterRun === null || Date.parse(lastFetchAt) > Date.parse(failedAfterRun)) {
			refreshMessage = null;
			failedAfterRun = undefined;
		}
	});

	onMount(() => {
		onlyWithNews = readOnlyWithNews();
		void load();
		return () => {
			refreshWatchAlive = false;
			clearRunningWatch();
		};
	});
</script>

<div class="dash">
	<ShellHeader
		current="home"
		status={view.kind === 'ready' ? view.status : null}
		updates={view.kind === 'ready' ? (view.dashboard.updates ?? null) : null}
		running={refreshing}
		onRefresh={refreshPipeline}
	>
		{#if refreshMessage}
			{#if refreshMessage === REFRESH_LOGIN}
				<p role="alert"><a href="/shell/topics/edit">{REFRESH_LOGIN}</a></p>
			{:else}
				<p role="alert">{refreshMessage}</p>
			{/if}
		{/if}
	</ShellHeader>

	{#if view.kind === 'signed-out'}
		<p class="notice"><a href="/shell/sign-in">Sign in to see the dashboard</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="notice">data unavailable</p>
	{:else if view.kind === 'ready'}
		<!-- The mockup's order; grid areas let the phone pass (NEWS-344) reorder the boxes. -->
		<div class="grid">
			<div class="area trackers">
				<TrackersLine
					trackers={view.dashboard.trackers}
					cfpNew={view.hasAccount && cfpClearedKey !== cfpKey(view.dashboard.cfp) ? view.dashboard.cfp.newCount : 0}
					showSwitch={view.hasAccount}
					onlyWithNews={view.hasAccount && onlyWithNews}
					onToggle={setOnlyWithNews}
				/>
			</div>
			<section class="area breaking">
				<BreakingList breaking={view.dashboard.breaking} />
			</section>
			<section class="area box developing">
				<div class="box-head">
					<h2>Developing stories</h2>
					<p class="hint">+N clears once you scroll past the new entries</p>
				</div>
				<DevelopingList
					part="developing"
					developing={view.dashboard.developing}
					quiet={view.dashboard.quiet}
					categories={view.dashboard.categories}
					hidden={view.dashboard.hidden}
					hasAccount={view.hasAccount}
					onlyWithNews={view.hasAccount && onlyWithNews}
					{actionSeq}
					onAction={nextAction}
					onReload={load}
				/>
			</section>
			<section class="area box quiet">
				<h2>Quiet · no change since you read them</h2>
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
				/>
			</section>
			<section class="area morning">
				<div class="box-head start">
					<h2>Morning</h2>
					<p class="hint">· 6–8 AM</p>
				</div>
				<MorningCards morning={view.dashboard.morning} />
			</section>
			<!-- CfpList draws its own box. -->
			<section class="area cfp" id="cfp">
				<!-- A reload with new CFP data remounts the block, so its clearing starts afresh. -->
				{#key cfpKey(view.dashboard.cfp)}
					<CfpList
						cfp={view.dashboard.cfp}
						hasAccount={view.hasAccount}
						onCleared={() => {
							if (view.kind === 'ready') cfpClearedKey = cfpKey(view.dashboard.cfp);
						}}
					/>
				{/key}
			</section>
			<section class="area box topics">
				{#if myTopics}
					<MyTopics data={myTopics} onState={(id, state) => void setTopicState(id, state)} />
					{#if myTopicsError}<p class="notice" role="alert">{myTopicsError}</p>{/if}
				{:else}
					<h2>My topics</h2>
					<p class="empty">{myTopicsLoaded ? 'My topics could not be loaded.' : 'Loading…'}</p>
				{/if}
			</section>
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
		grid-template-areas:
			'trackers trackers'
			'breaking breaking'
			'developing quiet'
			'morning morning'
			'cfp topics';
		gap: 1rem;
		align-items: start;
	}

	.area {
		min-width: 0;
	}

	.trackers {
		grid-area: trackers;
	}

	.breaking {
		grid-area: breaking;
	}

	.developing {
		grid-area: developing;
	}

	.quiet {
		grid-area: quiet;
	}

	.morning {
		grid-area: morning;
	}

	.cfp {
		grid-area: cfp;
	}

	.topics {
		grid-area: topics;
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

	.box-head.start {
		justify-content: flex-start;
		gap: 0.25rem 0.5rem;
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

	.empty,
	.notice {
		margin: 0.4rem 0 1rem;
		color: #8b8b93;
	}

	.notice a {
		color: #ededed;
	}

	/* One column, in the same order, until the two-column layout fits (the phone pass is NEWS-344). */
	@media (max-width: 60rem) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'trackers'
				'breaking'
				'developing'
				'quiet'
				'morning'
				'cfp'
				'topics';
		}
	}

	@media (max-width: 39.99rem) {
		.dash {
			padding: 1rem 0.9rem 2.5rem;
		}

		.box {
			padding: 0.85rem 0.8rem 0.9rem;
		}
	}
</style>
