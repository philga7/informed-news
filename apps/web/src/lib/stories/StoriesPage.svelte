<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import DevelopingList, {
		isDashboardCategory,
		isDashboardStory,
		isHiddenStory,
		type DashboardCategory,
		type DashboardStory,
		type HiddenStory,
		type StoryStatus,
	} from '$lib/dashboard/DevelopingList.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { accountOf, createPageAccount } from '$lib/shell/pageAccount';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import Skeleton from '$lib/shell/Skeleton.svelte';
	import { SUGGEST_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import { categoryFromSearch, filterStories, STATUS_FILTERS, withNewsCount } from './storyFilters';
	import { canWrite } from '$lib/write/writeLoad';

	/** The new private story page (NEWS-343). */
	const NEW_STORY_HREF = '/shell/stories/new';

	/**
	 * The Stories page at /shell/stories (NEWS-341): every tracked story the reader can see,
	 * quiet stories and branches included, followed first, then most recently updated (NEWS-405). One box of filters
	 * (category, status, "Only with news") above one list. Rows are the dashboard's, with
	 * Follow and Hide, and the hidden foot with Unhide. `?category=<id>` chooses a category.
	 */

	type StoriesOk = {
		ok: true;
		stories: DashboardStory[];
		hidden: HiddenStory[];
		categories: DashboardCategory[];
		/** Closed stories the reader can see, listed or not (NEWS-404). Older servers leave it out. */
		closedCount?: number;
	};

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'ready'; data: StoriesOk; hasAccount: boolean; writer: boolean; admin: boolean };

	let view = $state<View>({ kind: 'loading' });
	let categoryId = $state<string | null>(null);
	let status = $state<StoryStatus | null>(null);
	let onlyWithNews = $state(false);
	let mine = $state(false);
	/** NEWS-404: closed stories are listed only with this on; it is kept in the address as ?closed=1. */
	let includeClosed = $state(new URLSearchParams(page.url.search).get('closed') === '1');
	/** ?closed= as last seen in the address. */
	let appliedClosed = untrack(() => includeClosed);
	/** The address's query last applied, so a link to `?category=` chooses it even on this page. */
	let appliedSearch: string | null = null;
	let loadGeneration = 0;
	let alive = true;
	const account = createPageAccount();

	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function isStories(value: unknown): value is StoriesOk {
		return (
			isRecord(value) &&
			value.ok === true &&
			Array.isArray(value.stories) &&
			value.stories.every(isDashboardStory) &&
			Array.isArray(value.hidden) &&
			value.hidden.every(isHiddenStory) &&
			Array.isArray(value.categories) &&
			value.categories.every(isDashboardCategory) &&
			(value.closedCount === undefined ||
				(typeof value.closedCount === 'number' && Number.isInteger(value.closedCount) && value.closedCount >= 0))
		);
	}

	async function load(): Promise<void> {
		const generation = ++loadGeneration;
		try {
			const me = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
			if (generation !== loadGeneration || !alive) return;
			if (me.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const meBody: unknown = await me.json().catch(() => null);
			if (generation !== loadGeneration || !alive) return;
			if (account.changed(accountOf(meBody))) return;
			const hasAccount = isRecord(meBody) && isRecord(meBody.user);
			const res = await fetch(includeClosed ? apiUrl('/api/stories?closed=1') : apiUrl('/api/stories'), {
				credentials: 'include',
				cache: 'no-store',
			});
			if (generation !== loadGeneration || !alive) return;
			if (res.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const body: unknown = await res.json().catch(() => null);
			if (generation !== loadGeneration || !alive) return;
			if (!res.ok || !isStories(body)) {
				view = { kind: 'unavailable' };
				return;
			}
			if (categoryId !== null && !body.categories.some((category) => category.id === categoryId)) {
				categoryId = null;
			}
			view = { kind: 'ready', data: body, hasAccount, writer: canWrite(meBody), admin: isRecord(meBody) && meBody.admin === true };
		} catch {
			if (generation !== loadGeneration || !alive) return;
			view = { kind: 'unavailable' };
		}
	}

	/**
	 * `?category=<id>` chooses a category when the page opens and whenever the address
	 * changes on this page (the header's Stories link, Back and Forward). Choosing a pill
	 * does not change the address.
	 */
	$effect(() => {
		const search = page.url.search;
		// Keyed on ?category= alone, so ?closed=1 (NEWS-404) never resets a chosen category.
		const params = new URLSearchParams(search);
		// The header's Stories link, Back and Forward can change ?closed= too (NEWS-404).
		// Only a change in the address counts, so the toggle's own write isn't undone here.
		const closed = params.get('closed') === '1';
		if (view.kind === 'ready' && closed !== appliedClosed) {
			appliedClosed = closed;
			if (closed !== untrack(() => includeClosed)) {
				includeClosed = closed;
				void load();
			}
		}
		const key = params.get('category') ?? '';
		if (view.kind !== 'ready' || key === appliedSearch) return;
		appliedSearch = key;
		const categories = untrack(() => (view.kind === 'ready' ? view.data.categories : []));
		categoryId = categoryFromSearch(search, categories);
	});

	function onIncludeClosed(): void {
		const url = new URL(page.url.href);
		if (includeClosed) url.searchParams.set('closed', '1');
		else url.searchParams.delete('closed');
		replaceState(`${url.pathname}${url.search}`, {});
		void load();
	}

	const shown = $derived(
		view.kind === 'ready' ? filterStories(view.data.stories, { categoryId, status, onlyWithNews, mine }) : [],
	);

	onMount(() => {
		void load();
		const stopWatching = watchSession(() => {
			// A list read still on its way does not bring the stories back.
			loadGeneration += 1;
			view = { kind: 'signed-out' };
		}, account);
		return () => {
			stopWatching();
			alive = false;
		};
	});
</script>

<svelte:head>
	<title>Stories · Informed News</title>
</svelte:head>

<ShellFrame current="stories" signedOut={view.kind === 'signed-out'}>
	<div class="head">
		<h1 class="page">Stories</h1>
		{#if view.kind === 'ready'}
			{@const total = view.data.stories.length}
			<p class="summary">
				{total} {total === 1 ? 'story' : 'stories'} · <span class="news">{withNewsCount(view.data.stories)} with news</span
				>{#if (view.data.closedCount ?? 0) > 0}{` · ${view.data.closedCount} closed`}{/if}
			</p>
			{#if view.writer}
				<div class="new-links">
					<!-- The admin makes the story instead (NEWS-522). -->
					{#if !view.admin}<a class="new-story plain" href={SUGGEST_HREF}>Suggest a story</a>{/if}
					<a class="new-story" href={NEW_STORY_HREF} data-new-story>New private story</a>
				</div>
			{/if}
		{:else if view.kind === 'loading'}
			<!-- The summary's own text box, so the heading line keeps its loaded height. -->
			<p class="summary" aria-hidden="true"><span class="sk-inline" style:width="140px"></span></p>
			<!-- Room for "New private story", which an email account sees once its access loads. -->
			<span class="sk-new" aria-hidden="true">&nbsp;</span>
		{/if}
	</div>

	{#if view.kind === 'loading'}
		<!-- NEWS-363: static placeholders in the filter box and the list box, so the data lands
		     without moving the heading. A reload after Hide or Follow keeps the list instead. -->
		<LoadingStatus />
		<div class="skeleton" data-skeleton-page="stories" aria-hidden="true">
			<div class="box filters">
				{#each [[46, 90, 110, 90], [46, 96, 66, 120]] as widths, row (row)}
					<div class="sk-pills" data-skeleton-part="pill-row">
						{#each widths as width, pill (pill)}
							<span class="sk-pill" style:width="{width}px"></span>
						{/each}
					</div>
				{/each}
			</div>
			<div class="box list">
				<Skeleton width="30%" />
				{#each [['80%', '100%'], ['66%', '90%'], ['74%', null]] as [title, line], row (row)}
					<div class="sk-row" data-skeleton-part="row">
						<Skeleton width="80px" />
						<div class="sk-lines">
							<Skeleton kind="title" width={title ?? undefined} />
							{#if line}<Skeleton width={line} />{/if}
						</div>
						<span class="sk-when"><Skeleton width="90px" /></span>
					</div>
				{/each}
			</div>
		</div>
	{:else if view.kind === 'signed-out'}
		<p class="note"><a href={signIn}>Sign in to see the stories</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="note">data unavailable</p>
	{:else if view.kind === 'ready'}
		<div class="box filters">
			<div class="filter-row" role="group" aria-label="Category" data-swipe="pills">
				<span class="filter-label" aria-hidden="true">CATEGORY</span>
				<button type="button" aria-pressed={categoryId === null ? 'true' : 'false'} onclick={() => (categoryId = null)}>
					All {view.data.stories.length}
				</button>
				{#each view.data.categories as category (category.id)}
					<button
						type="button"
						aria-pressed={categoryId === category.id ? 'true' : 'false'}
						onclick={() => (categoryId = category.id)}
					>
						{category.name} {category.count}
					</button>
				{/each}
			</div>
			<div class="filter-row" role="group" aria-label="Status" data-swipe="pills">
				<span class="filter-label" aria-hidden="true">STATUS</span>
				<button type="button" aria-pressed={status === null ? 'true' : 'false'} onclick={() => (status = null)}>Any</button>
				{#each STATUS_FILTERS as option (option.status)}
					<button
						type="button"
						aria-pressed={status === option.status ? 'true' : 'false'}
						onclick={() => (status = option.status)}
					>
						{option.label}
					</button>
				{/each}
			</div>
			<div class="checks">
				<label class="only-news"><input type="checkbox" bind:checked={onlyWithNews} /> Only with news</label>
				{#if view.hasAccount}
					<label class="only-news"><input type="checkbox" bind:checked={mine} data-mine /> Mine</label>
				{/if}
				<label class="only-news" class:on={includeClosed}
					><input type="checkbox" bind:checked={includeClosed} onchange={onIncludeClosed} data-closed /> Include closed ({view.data.closedCount ?? 0})</label
				>
			</div>
		</div>

		<div class="box list">
			<h2 class="page-h2">All stories · followed first, then most recently updated</h2>
			<DevelopingList
				developing={shown}
				quiet={[]}
				categories={view.data.categories}
				hidden={view.data.hidden}
				hasAccount={view.hasAccount}
				onReload={() => void load()}
				part="developing"
				variant="stories"
				emptyText={view.data.stories.length === 0 ? 'nothing yet' : 'No stories match.'}
			/>
		</div>
	{/if}
</ShellFrame>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.4rem 1.1rem;
		margin: 0 0 0.9rem;
	}

	.summary {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a6a6ad;
	}

	.news {
		color: #8fb3ff;
	}

	.box {
		box-sizing: border-box;
		max-width: 100%;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.9rem 1rem;
		margin: 0 0 0.9rem;
		min-width: 0;
	}

	.filter-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding-bottom: 0.6rem;
	}

	.filter-label {
		width: 4.5rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b92;
	}

	.filter-row button {
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		min-height: 2rem;
		padding: 0 0.75rem;
		border-radius: 999px;
		border: 1px solid #2e2e33;
		background: transparent;
		color: #a6a6ad;
		cursor: pointer;
	}

	.filter-row button[aria-pressed='true'] {
		border-color: #8fb3ff;
		background: #151b2b;
		color: #ededed;
	}

	.new-links {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-left: auto;
	}

	.new-story.plain {
		border-color: #3f3f46;
		color: #ededed;
	}

	.new-story {
		display: inline-flex;
		align-items: center;
		min-height: 2rem;
		padding: 0 0.75rem;
		border-radius: 7px;
		border: 1px solid #8fb3ff;
		color: #8fb3ff;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		text-decoration: none;
	}

	.checks {
		display: flex;
		flex-wrap: wrap;
		gap: 0 1.25rem;
	}

	.only-news.on {
		color: #ededed;
	}

	.only-news {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a6a6ad;
	}

	/* NEWS-363: the loading skeleton, drawn from the loaded boxes (SkeletonPages, PhoneSkeletons). */
	.sk-inline {
		display: inline-block;
		vertical-align: middle;
		height: 10px;
		border-radius: 4px;
		background: #1c1c20;
	}

	/* The link's own box (same font, height and border width), so it sits on the same baseline. */
	.sk-new {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		width: 9.5rem;
		min-height: 2rem;
		border: 1px solid transparent;
		border-radius: 7px;
		background: #18181c;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.sk-pills {
		display: flex;
		gap: 0.5rem;
		overflow: hidden;
		padding-bottom: 0.6rem;
	}

	.sk-pill {
		flex: none;
		height: 2rem;
		border-radius: 999px;
		background: #18181c;
	}

	.skeleton .list {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}

	.sk-row {
		display: grid;
		grid-template-columns: 90px minmax(0, 1fr) 120px;
		gap: 0.75rem;
		padding-top: 0.65rem;
		border-top: 1px solid #1d1d21;
	}

	.sk-lines {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
	}

	.sk-when {
		display: flex;
		justify-content: flex-end;
	}

	.list :global(article) {
		overflow-wrap: anywhere;
	}

	/* NEWS-344 (PhoneStories): each pill row swipes in its own strip, and every control is
	   at least 44px tall. */
	@media (max-width: 39.99rem) {
		.head {
			display: grid;
			gap: 0.3rem;
		}

		.new-links {
			margin-left: 0;
			width: 100%;
		}

		.new-story {
			flex: 1 1 auto;
			justify-content: center;
			min-height: 44px;
		}

		.box {
			padding: 0.8rem;
		}

		.filter-row {
			flex-wrap: nowrap;
			overflow-x: auto;
			padding-bottom: 0.4rem;
			scrollbar-width: thin;
		}

		.filter-label {
			display: none;
		}

		.sk-new {
			margin-left: 0;
			width: auto;
			min-height: 44px;
		}

		.sk-pills {
			padding-bottom: 0.4rem;
		}

		.sk-pill {
			height: 44px;
		}

		.sk-row {
			grid-template-columns: minmax(0, 1fr);
			gap: 7px;
		}

		.sk-when {
			display: none;
		}

		.filter-row button {
			flex: none;
			min-height: 44px;
			padding: 0 0.9rem;
			white-space: nowrap;
		}

		.only-news {
			min-height: 44px;
		}
	}
</style>
