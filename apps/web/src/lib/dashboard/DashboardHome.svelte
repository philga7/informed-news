<script lang="ts">
	import { onMount } from 'svelte';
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
	import RefreshHeader from '$lib/shell/RefreshHeader.svelte';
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
		| { kind: 'ready'; dashboard: DashboardOk; hasAccount: boolean };

	let view = $state<View>({ kind: 'loading' });
	/** The My topics box (NEWS-312), read after the dashboard is ready. */
	let myTopics = $state<MyTopicsData | null>(null);
	let myTopicsLoaded = $state(false);
	let myTopicsError = $state<string | null>(null);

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
		if (!topicsPending) return;
		topicsPending = false;
		void loadTopics();
	}

	async function loadTopics(): Promise<void> {
		myTopics = overviewBody === null ? null : await myTopicsFromOverview(overviewBody);
		myTopicsLoaded = true;
	}

	async function setTopicState(topicId: string, state: TopicState | null): Promise<void> {
		if (!myTopics) return;
		setPending(true);
		try {
			await applyTopicState(topicId, state);
		} finally {
			setPending(false);
		}
	}

	async function applyTopicState(topicId: string, state: TopicState | null): Promise<void> {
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
		if (!isRecord(value.morning)) return false;
		if (!isBreakingList(value.breaking)) return false;
		if (!isCfpBlock(value.cfp)) return false;
		if (value.updates !== undefined && !isHeaderUpdates(value.updates)) return false;
		return true;
	}

	/** Same key, same block: item ids, newCount and readUpTo. */
	function weatherKey(dashboard: { morning: { weather: { id: string; postedAt: string } | null } }): string | null {
		const card = dashboard.morning.weather;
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

	async function loadOnce(background: boolean): Promise<void> {
		const unavailable = (): void => {
			if (background && view.kind === 'ready') return;
			view = { kind: 'unavailable' };
		};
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
				unavailable();
				return;
			}
			if (generation !== loadGeneration || !alive) return;
			const wasReady = view.kind === 'ready';
			view = { kind: 'ready', dashboard: body, hasAccount: account };
			// A later load reads the overview again; My topics follows the read that lands.
			if (wasReady) {
				topicsPending = true;
				// The background re-check awaits the header read itself (see recheck).
				if (!background) void header?.reload();
			} else if (headerLoaded) void loadTopics();
			else topicsPending = true;
		} catch {
			if (generation !== loadGeneration || !alive) return;
			unavailable();
		}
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

	onMount(() => {
		onlyWithNews = readOnlyWithNews();
		void load();
		return () => {
			alive = false;
		};
	});
</script>

<div class="dash">
	<RefreshHeader
		bind:this={header}
		current="home"
		active={view.kind === 'ready'}
		updates={view.kind === 'ready' ? (view.dashboard.updates ?? null) : null}
		{onOverview}
		{onLoaded}
		onRecheck={recheck}
	/>

	{#if view.kind === 'signed-out'}
		<p class="notice"><a href="/shell/sign-in">Sign in to see the dashboard</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="notice">data unavailable</p>
	{:else if view.kind === 'ready'}
		<!-- The mockup's order; grid areas let the phone pass (NEWS-344) reorder the boxes. -->
		<div class="grid">
			<div class="area trackers">
				<TrackersLine
					trackers={weatherClearedKey !== null && weatherClearedKey === weatherKey(view.dashboard)
						? { ...view.dashboard.trackers, weather: null }
						: view.dashboard.trackers}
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
					onPending={setPending}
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
					onPending={setPending}
				/>
			</section>
			<section class="area morning">
				<!-- No hours: the cards carry their own times, which are right in any zone (NEWS-344, Dec 8). -->
				<h2>Morning</h2>
				<MorningCards
					morning={view.dashboard.morning}
					hasAccount={view.hasAccount}
					weatherNew={view.dashboard.trackers.weather !== null && weatherClearedKey !== weatherKey(view.dashboard)}
					onWeatherCleared={() => {
						if (view.kind === 'ready') weatherClearedKey = weatherKey(view.dashboard);
					}}
				/>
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

	/* One column until the two-column layout fits, in the phone order with Quiet last (NEWS-344, Dec 3). */
	@media (max-width: 60rem) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'trackers'
				'breaking'
				'developing'
				'morning'
				'cfp'
				'topics'
				'quiet';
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
