<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import Skeleton from '$lib/shell/Skeleton.svelte';
	import { signInHref } from '$lib/shell/signInReturn';
	import {
		articleDateLabel,
		countWord,
		isSourcesRead,
		lastCitedLabel,
		type SourcesRange,
		type SourcesRead,
	} from './sources';

	/**
	 * The Sources page at /shell/sources (NEWS-342): the outlets the reader's stories cite,
	 * most cited first. Each row shows the outlet, its group, how many citations and stories,
	 * and when it was last cited, and opens to those articles with their stories. Last 30
	 * days by default, or All time. No ratings, and no blocking or editing outlets here.
	 */

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'ready'; data: SourcesRead };

	let view = $state<View>({ kind: 'loading' });
	// The range and the open outlets live in the URL (?range=all&open=<outlet>&open=<outlet>) so
	// Back from a story restores them (NEWS-356). No range parameter, or an unknown value, means
	// 30 days. Any number of rows may be open.
	function readUrl(search: string): { range: SourcesRange; open: string[] } {
		const params = new URLSearchParams(search);
		return { range: params.get('range') === 'all' ? 'all' : '30d', open: [...new Set(params.getAll('open'))] };
	}

	function searchFor(nextRange: SourcesRange, open: string[]): string {
		const params = new URLSearchParams();
		if (nextRange === 'all') params.set('range', 'all');
		for (const name of open) params.append('open', name);
		const query = params.toString();
		return query === '' ? '' : `?${query}`;
	}

	const initial = readUrl(page.url.search);
	let range = $state<SourcesRange>(initial.range);
	let openNames = $state<string[]>(initial.open);
	// Addresses this page wrote and has not yet seen come back, so the effect below can tell them
	// from a navigation made elsewhere (the header Sources link).
	let pending: string[] = [];
	let loadGeneration = 0;
	let alive = true;

	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	/**
	 * Write the range and open rows to the URL. `goto` with replaceState: SvelteKit's
	 * `replaceState` keeps the old `page.url` in the entry, so Back would lose the query.
	 */
	function writeUrl(): void {
		const search = searchFor(range, openNames);
		// A write that has not landed is not in page.url yet, so compare with what was last written.
		if (search === (pending.at(-1) ?? page.url.search)) return;
		pending.push(search);
		void goto(`${page.url.pathname}${search}`, { replaceState: true, noScroll: true, keepFocus: true });
	}

	// The address changed under us, e.g. the header Sources link goes to the bare address:
	// make the view match it.
	$effect(() => {
		const search = page.url.search;
		untrack(() => {
			const mine = pending.indexOf(search);
			if (mine >= 0) {
				pending = pending.slice(mine + 1);
				return;
			}
			// A navigation made elsewhere replaces any write of ours still on its way.
			pending = [];
			const next = readUrl(search);
			openNames = next.open;
			if (next.range !== range) {
				range = next.range;
				void load(next.range);
			}
		});
	});

	function chooseRange(next: SourcesRange): void {
		if (next === range) return;
		openNames = [];
		range = next;
		writeUrl();
		void load(next);
	}

	function toggled(event: Event, name: string): void {
		const open = (event.currentTarget as HTMLDetailsElement).open;
		if (open && !openNames.includes(name)) {
			openNames = [...openNames, name];
			writeUrl();
		} else if (!open && openNames.includes(name)) {
			openNames = openNames.filter((n) => n !== name);
			writeUrl();
		}
	}

	async function load(next: SourcesRange): Promise<void> {
		const generation = ++loadGeneration;
		range = next;
		try {
			const res = await fetch(apiUrl(`/api/sources?range=${next}`), { credentials: 'include', cache: 'no-store' });
			if (generation !== loadGeneration || !alive) return;
			if (res.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			const body: unknown = await res.json().catch(() => null);
			if (generation !== loadGeneration || !alive) return;
			if (res.ok && isSourcesRead(body)) {
				view = { kind: 'ready', data: body };
				// A name in the address that this list does not have (an old link) is dropped from it.
				const known = openNames.filter((name) => body.outlets.some((outlet) => outlet.name === name));
				if (known.length !== openNames.length) {
					openNames = known;
					writeUrl();
				}
			} else {
				view = { kind: 'unavailable' };
			}
		} catch {
			if (generation !== loadGeneration || !alive) return;
			view = { kind: 'unavailable' };
		}
	}

	onMount(() => {
		void load(range);
		const stopWatching = watchSession(() => {
			// A list read still on its way does not bring the outlets back.
			loadGeneration += 1;
			view = { kind: 'signed-out' };
		});
		return () => {
			stopWatching();
			alive = false;
		};
	});
</script>

<svelte:head>
	<title>Sources · Informed News</title>
</svelte:head>

<ShellFrame current="sources" signedOut={view.kind === 'signed-out'}>
	<div class="head">
		<h1 class="page">Sources</h1>
		<p class="summary">outlets cited in your stories</p>
		{#if view.kind !== 'signed-out'}
			<div class="ranges" role="group" aria-label="Time range">
				<button type="button" aria-pressed={range === '30d' ? 'true' : 'false'} onclick={() => chooseRange('30d')}>
					Last 30 days
				</button>
				<button type="button" aria-pressed={range === 'all' ? 'true' : 'false'} onclick={() => chooseRange('all')}>
					All time
				</button>
			</div>
		{/if}
	</div>

	{#if view.kind === 'loading'}
		<!-- NEWS-363: static outlet rows in the loaded box, two lines per outlet on a phone. Only
		     the first read shows them: a range switch keeps the old list until the new one lands. -->
		<LoadingStatus />
		<div class="box skeleton" data-skeleton-page="sources" aria-hidden="true">
			<div class="box-head"><Skeleton width="11rem" /></div>
			{#each ['60%', '50%', '70%', '44%'] as width, row (row)}
				<div class="sk-outlet" data-skeleton-part="row">
					<span class="sk-name"><Skeleton kind="title" {width} /></span>
					<span class="sk-num"><Skeleton /></span>
					<span class="sk-num"><Skeleton /></span>
					<span class="sk-when"><Skeleton /></span>
				</div>
			{/each}
		</div>
	{:else if view.kind === 'signed-out'}
		<p class="note"><a href={signIn}>Sign in to see your sources</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="note">data unavailable</p>
	{:else if view.kind === 'ready'}
		<div class="box">
			<div class="box-head">
				<h2 class="page-h2">Outlets · most cited first</h2>
				<span class="aside">What was cited, not a rating</span>
			</div>
			{#if view.data.outlets.length === 0}
				<p class="nothing">{view.data.range === '30d' ? 'Nothing cited in the last 30 days.' : 'Nothing cited yet.'}</p>
			{/if}
			{#each view.data.outlets as outlet (outlet.name)}
				<details class="outlet" open={openNames.includes(outlet.name)} ontoggle={(event) => toggled(event, outlet.name)}>
					<summary>
						<span class="name">{outlet.name}</span>
						<span class="group">{#if outlet.group !== null}<span class="group-box">{outlet.group}</span>{/if}</span>
						<span class="num">{countWord(outlet.citations, 'citation', 'citations')}</span>
						<span class="num">{countWord(outlet.stories, 'story', 'stories')}</span>
						<span class="when"
							><time datetime={outlet.lastCitedAt}>{lastCitedLabel(outlet.lastCitedAt, outlet.lastCitedPrecision)}</time></span
						>
					</summary>
					<ul class="articles">
						{#each outlet.articles as article, index (index)}
							<li>
								<div class="article-main">
									{#if article.url !== null}
										<a class="article-title" href={article.url} target="_blank" rel="noopener noreferrer"
											>{article.title ?? outlet.name} <span aria-hidden="true">↗</span></a
										>
									{:else}
										<span class="article-title">{article.title ?? outlet.name}</span>
									{/if}
									<p class="article-story">
										in <a href="/shell/story/{encodeURIComponent(article.storyId)}">{article.storyTitle}</a
										>{#if article.note !== null}{' · '}note: {article.note}{/if}
									</p>
								</div>
								<time class="article-date" datetime={article.citedAt}>{articleDateLabel(article.citedAt, article.citedPrecision)}</time>
							</li>
						{/each}
					</ul>
				</details>
			{/each}
		</div>
	{/if}
</ShellFrame>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.5rem 1.1rem;
		margin: 0 0 0.9rem;
	}

	.summary,
	.aside {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a6a6ad;
	}

	.ranges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-left: auto;
	}

	.ranges button {
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		min-height: 2rem;
		padding: 0 0.75rem;
		border-radius: 7px;
		border: 1px solid #34343a;
		background: transparent;
		color: #ededed;
		cursor: pointer;
	}

	.ranges button[aria-pressed='true'] {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.box {
		box-sizing: border-box;
		max-width: 100%;
		min-width: 0;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.9rem 1rem;
	}

	.box-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.aside {
		color: #8b8b92;
	}

	.nothing {
		margin: 0.4rem 0;
		color: #a1a1aa;
	}

	.outlet {
		border-top: 1px solid #242428;
	}

	summary {
		cursor: pointer;
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.9rem;
		padding: 0.75rem 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	.name {
		flex: 1 1 13rem;
		min-width: 0;
		overflow-wrap: anywhere;
		font-family: var(--font-sans);
		font-size: 0.95rem;
		font-weight: 600;
	}

	.group {
		width: 9.5rem;
	}

	.group-box {
		display: block;
		padding: 0.2rem 0.45rem;
		border: 1px solid #38383e;
		border-radius: 5px;
		font-size: 0.68rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #a6a6ad;
		overflow-wrap: anywhere;
	}

	.num {
		width: 6.25rem;
		text-align: right;
	}

	.when {
		width: 8rem;
		text-align: right;
		color: #8b8b92;
	}

	/* NEWS-363: the loading rows sit where the outlet rows land (SkeletonPages, PhoneSkeletons). */
	.skeleton .box-head {
		padding-bottom: 0.6rem;
	}

	.sk-outlet {
		display: flex;
		align-items: center;
		gap: 0.4rem 0.9rem;
		min-height: 2.75rem;
		padding: 0.75rem 0.25rem;
		box-sizing: border-box;
		border-top: 1px solid #242428;
	}

	.sk-name {
		flex: 1 1 13rem;
		min-width: 0;
	}

	.sk-num {
		width: 6.25rem;
	}

	.sk-when {
		width: 8rem;
	}

	.articles {
		list-style: none;
		margin: 0 0.25rem 0.6rem 1rem;
		padding: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.articles li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
		padding: 0.5rem 0;
		border-top: 1px solid #242428;
	}

	.article-main {
		flex: 1 1 18rem;
		min-width: 0;
	}

	.article-title {
		font-family: var(--font-sans);
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	.article-story {
		margin: 0.15rem 0 0;
		font-size: 0.7rem;
		color: #8b8b92;
		overflow-wrap: anywhere;
	}

	.article-story a {
		color: #8fb3ff;
	}

	.article-date {
		color: #8b8b92;
	}

	/* NEWS-344 (PhoneSources): two even lines per row. The outlet and its group, then
	   citations, stories and the last date in three equal columns. */
	@media (max-width: 39.99rem) {
		.ranges button {
			min-height: 44px;
		}

		/* NEWS-369: the story link under an article is a 44px target. */
		.article-story a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		summary {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			grid-template-areas:
				'name name group'
				'cites stories when';
			gap: 0.35rem 0.5rem;
			min-height: 44px;
		}

		.name {
			grid-area: name;
		}

		.group {
			grid-area: group;
			width: auto;
			justify-self: end;
			min-width: 0;
		}

		.num:nth-of-type(3) {
			grid-area: cites;
		}

		.num:nth-of-type(4) {
			grid-area: stories;
		}

		.num,
		.when {
			width: auto;
			text-align: left;
		}

		.when {
			grid-area: when;
			text-align: right;
		}

		.articles {
			margin-left: 0.25rem;
		}

		.sk-outlet {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			grid-template-areas:
				'name name name'
				'cites stories when';
			gap: 0.6rem 0.5rem;
		}

		.sk-name {
			grid-area: name;
		}

		.sk-num,
		.sk-when {
			width: auto;
		}
	}
</style>
