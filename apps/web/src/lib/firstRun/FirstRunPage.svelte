<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { apiUrl } from '$lib/api/apiUrl';
	import {
		isDashboardStory,
		type DashboardStory,
	} from '$lib/dashboard/DevelopingList.svelte';
	import { relativePhrase } from '$lib/dashboard/relativeTime';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { accountOf, createPageAccount } from '$lib/shell/pageAccount';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import { signInHref } from '$lib/shell/signInReturn';
	import { loadMyTopics, writeTopicState, type TopicSummary } from '$lib/topics/myTopics';
	import {
		branchCount,
		categoryFilters,
		followButtonCount,
		followStory,
		inCategory,
		pickableStories,
		pluralCount,
		STATUS_WORD,
		writeSkipped,
		sessionStore,
	} from './firstRun';

	/**
	 * The first sign-in picker at /shell/welcome (NEWS-458). Step 1 lists the shared stories,
	 * newest update first, with category pills. Step 2 (optional) lists the topics. Follow uses the
	 * existing story and topic follow routes, once per pick. "Skip for now" goes to Home.
	 */

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'ready' };

	const COLLAPSED_ROWS = 4;
	const FOLLOW_FAILED = 'Follow failed. Try again.';

	let view = $state<View>({ kind: 'loading' });
	let all = $state<DashboardStory[]>([]);
	let rows = $state<DashboardStory[]>([]);
	let topics = $state<TopicSummary[]>([]);
	let category = $state<string | null>(null);
	let showAll = $state(false);
	let pickedStories = $state<Set<string>>(new Set());
	let pickedTopics = $state<Set<string>>(new Set());
	let saving = $state(false);
	let failure = $state<string | null>(null);
	const account = createPageAccount();
	/** The session check said signed out, or the page is closed: a load still on its way changes nothing. */
	let ended = false;

	const filters = $derived(categoryFilters(rows));
	const filtered = $derived(inCategory(rows, category));
	const visible = $derived(showAll ? filtered : filtered.slice(0, COLLAPSED_ROWS));
	const hiddenCount = $derived(filtered.length - visible.length);
	const canFollowAny = $derived(pickedStories.size + pickedTopics.size > 0);
	const now = Date.now();

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	async function load(): Promise<void> {
		try {
			const me = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
			if (me.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const meBody: unknown = await me.json().catch(() => null);
			if (ended || account.changed(accountOf(meBody))) return;
			const hasAccount = isRecord(meBody) && isRecord(meBody.user);
			// The operator and a password-only sign-in have no picker; Home is theirs.
			if (!hasAccount || (isRecord(meBody) && meBody.admin === true)) {
				void goto('/shell', { replaceState: true });
				return;
			}
			const [dashboard, topicData] = await Promise.all([
				fetch(apiUrl('/api/dashboard'), { credentials: 'include', cache: 'no-store' }),
				loadMyTopics(),
			]);
			if (dashboard.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const body: unknown = await dashboard.json().catch(() => null);
			if (ended) return;
			if (
				!dashboard.ok ||
				!isRecord(body) ||
				!Array.isArray(body.developing) ||
				!body.developing.every(isDashboardStory) ||
				!Array.isArray(body.quiet) ||
				!body.quiet.every(isDashboardStory)
			) {
				view = { kind: 'unavailable' };
				return;
			}
			all = [...body.developing, ...body.quiet];
			rows = pickableStories(body.developing, body.quiet);
			// Topics are optional: with no way to follow them, step 2 is left out.
			topics = topicData?.canFollow ? topicData.summaries.filter((t) => !topicData.states.has(t.topicId)) : [];
			view = { kind: 'ready' };
		} catch {
			if (ended) return;
			view = { kind: 'unavailable' };
		}
	}

	function toggle(set: Set<string>, id: string): Set<string> {
		const next = new Set(set);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		return next;
	}

	function choose(id: string | null): void {
		category = id;
		showAll = false;
	}

	function skip(): void {
		try {
			writeSkipped(sessionStore());
		} finally {
			void goto('/shell');
		}
	}

	async function submit(): Promise<void> {
		if (saving || !canFollowAny) return;
		saving = true;
		failure = null;
		const stories = [...pickedStories];
		const topicIds = [...pickedTopics];
		// No session check while the follows are saving, as for every Follow (NEWS-374).
		beginWrite();
		const results = await Promise.all([
			...stories.map(async (id) => ({ kind: 'story' as const, id, ok: await followStory(id) })),
			...topicIds.map(async (id) => ({ kind: 'topic' as const, id, ok: await writeTopicState(id, 'follow') })),
		]).finally(endWrite);
		// What the server took is done; a retry sends only what failed.
		const nextStories = new Set(pickedStories);
		const nextTopics = new Set(pickedTopics);
		for (const result of results) if (result.ok) (result.kind === 'story' ? nextStories : nextTopics).delete(result.id);
		pickedStories = nextStories;
		pickedTopics = nextTopics;
		saving = false;
		if (results.every((result) => result.ok)) void goto('/shell');
		else failure = FOLLOW_FAILED;
	}

	function metaLine(story: DashboardStory): string {
		const parts: string[] = [];
		if (story.latestEntryAt !== null) parts.push(relativePhrase(story.latestEntryAt, now));
		const branches = branchCount(story.id, all);
		if (branches > 0) parts.push(pluralCount(branches, 'branch', 'branches'));
		return parts.join(' · ');
	}

	onMount(() => {
		void load();
		const stopWatching = watchSession(() => {
			ended = true;
			view = { kind: 'signed-out' };
		}, account);
		return () => {
			ended = true;
			stopWatching();
		};
	});
</script>

<div class="page">
	<header>
		<strong>informed-news</strong>
		<span class="dim">Step 1 of 2 · Stories</span>
	</header>

	{#if view.kind === 'loading'}
		<LoadingStatus />
	{:else if view.kind === 'signed-out'}
		<p class="notice"><a href={signInHref('/shell/welcome')}>Sign in to pick stories</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="notice">data unavailable</p>
	{:else}
		<div class="intro">
			<div class="eyebrow">FIRST SIGN-IN</div>
			<h1>Pick the stories you want to follow</h1>
			<p>
				Followed stories come first on Home, and their new updates are counted for you. You can change this any time from a
				story or from Stories.
			</p>
		</div>

		<div class="pills" role="group" aria-label="Category">
			<button type="button" class="pill" aria-pressed={category === null} onclick={() => choose(null)}>All {rows.length}</button>
			{#each filters as filter (filter.id)}
				<button type="button" class="pill" aria-pressed={category === filter.id} onclick={() => choose(filter.id)}
					>{filter.name} {filter.count}</button
				>
			{/each}
		</div>

		<div class="box list">
			{#each visible as story (story.id)}
				<label class="row">
					<input type="checkbox" checked={pickedStories.has(story.id)} onchange={() => (pickedStories = toggle(pickedStories, story.id))} />
					<span class="text">
						<span class="title">{story.title}</span>
						{#if story.nowSummary}<span class="now"><span class="nowtag">NOW</span> {story.nowSummary}</span>{/if}
					</span>
					<span class="meta">
						<span class="chip {story.status}">{STATUS_WORD[story.status]}</span>
						<span class="when">{metaLine(story)}</span>
					</span>
				</label>
			{/each}
			{#if hiddenCount > 0}
				<div class="more">
					+ {hiddenCount} more ·
					<button type="button" class="link" onclick={() => (showAll = true)}>Show all</button>
				</div>
			{/if}
		</div>

		{#if topics.length > 0}
			<div class="box">
				<h2><span>Step 2 · Topics (optional)</span><span class="fills">fills the Topics panel on Home</span></h2>
				<div class="topic-pills">
					{#each topics as topic (topic.topicId)}
						<label class="pill topic">
							<input
								type="checkbox"
								checked={pickedTopics.has(topic.topicId)}
								onchange={() => (pickedTopics = toggle(pickedTopics, topic.topicId))}
							/>
							{topic.name}
						</label>
					{/each}
				</div>
			</div>
		{/if}

		<div class="foot">
			<span class="count" aria-live="polite"
				>{pluralCount(pickedStories.size, 'story', 'stories')} · {pluralCount(pickedTopics.size, 'topic', 'topics')}</span
			>
			{#if failure !== null}<span class="failed" role="alert">{failure}</span>{/if}
			<button type="button" class="btn" onclick={skip}>Skip for now</button>
			<button type="button" class="btn primary" disabled={!canFollowAny || saving} onclick={() => void submit()}
				>Follow {followButtonCount(pickedStories.size, pickedTopics.size)} and go to Home</button
			>
		</div>
	{/if}
</div>

<style>
	.page {
		min-height: 100vh;
		box-sizing: border-box;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.5;
		padding: 1rem 1.5rem 2rem;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		max-width: 960px;
		margin: 0 auto;
		width: 100%;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1.25rem;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		border-bottom: 1px solid #242428;
		padding-bottom: 0.6rem;
	}

	.dim,
	.when {
		color: #8b8b93;
	}

	.notice {
		margin: 0.4rem 0 1rem;
		color: #8b8b93;
	}

	.notice a {
		color: #ededed;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}

	.eyebrow {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.09em;
		color: #8b8b93;
	}

	h1 {
		margin: 0.2rem 0 0.3rem;
		font-size: 1.75rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.intro p {
		margin: 0;
		color: #c4c4ca;
	}

	.pills,
	.topic-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.pill {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 44px;
		padding: 0 0.8rem;
		border-radius: 6px;
		border: 1px solid #3f3f46;
		background: transparent;
		color: #ededed;
		font: inherit;
		box-sizing: border-box;
		cursor: pointer;
		white-space: nowrap;
	}

	.pill[aria-pressed='true'] {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.pill input {
		accent-color: #8fb3ff;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0.9rem;
		min-width: 0;
	}

	.list {
		padding-block: 0;
	}

	.row {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr) auto;
		gap: 0.75rem;
		align-items: start;
		border-top: 1px solid #1d1d21;
		padding: 0.55rem 0;
		min-height: 44px;
		box-sizing: border-box;
		cursor: pointer;
	}

	.row:first-child {
		border-top: none;
	}

	.row input {
		width: 20px;
		height: 20px;
		margin: 0.65rem 12px;
		accent-color: #8fb3ff;
	}

	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.title {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.now {
		font-size: 0.82rem;
		color: #a6a6ad;
		overflow-wrap: anywhere;
	}

	.nowtag {
		font-family: var(--font-mono);
		font-size: 0.65rem;
		color: #8fb3ff;
	}

	.meta {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.2rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		text-align: right;
	}

	.chip {
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		white-space: nowrap;
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.chip.active {
		color: #f87171;
		border-color: #6b2e2e;
	}

	.chip.developing {
		color: #e5a53d;
		border-color: #6b5228;
	}

	.more {
		border-top: 1px solid #1d1d21;
		padding: 0 0 0.2rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}

	.link {
		min-height: 44px;
		padding: 0 0.3rem;
		background: none;
		border: none;
		color: #8fb3ff;
		font: inherit;
		cursor: pointer;
	}

	h2 {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.3rem 0.75rem;
		margin: 0 0 0.6rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		font-weight: 500;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.fills {
		letter-spacing: 0;
		text-transform: none;
	}

	.foot {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		align-items: center;
		border-top: 1px solid #242428;
		padding-top: 0.9rem;
	}

	.count {
		margin-right: auto;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	.failed {
		color: #f87171;
		font-size: 0.85rem;
	}

	.btn {
		min-height: 44px;
		padding: 0 0.9rem;
		border-radius: 6px;
		border: 1px solid #3f3f46;
		background: transparent;
		color: #ededed;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		box-sizing: border-box;
		cursor: pointer;
	}

	.btn.primary {
		background: #8fb3ff;
		border-color: #8fb3ff;
		color: #0a0a0b;
		font-weight: 600;
	}

	.btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	@media (max-width: 39.99rem) {
		.page {
			padding: 0.6rem 0.75rem 1.5rem;
			gap: 1rem;
		}

		h1 {
			font-size: 1.35rem;
		}

		/* The pills scroll inside their own strip; the page never scrolls sideways. */
		.pills {
			flex-wrap: nowrap;
			overflow-x: auto;
			padding-bottom: 0.2rem;
		}

		.row {
			grid-template-columns: 44px minmax(0, 1fr);
		}

		.row .meta {
			grid-column: 2;
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			justify-content: flex-start;
			text-align: left;
		}

		.now {
			display: none;
		}

		.foot .btn {
			flex: 1 1 100%;
			order: 2;
		}

		.foot .btn.primary {
			order: 1;
		}

		.count {
			flex: 1 1 100%;
		}
	}
</style>
