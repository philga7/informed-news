<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import BriefScreen from '$lib/brief/BriefScreen.svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';
	import { signInHref } from '$lib/shell/signInReturn';
	import MyTopics from './MyTopics.svelte';
	import {
		countsLabel,
		LEVEL_NAME,
		loadMyTopics,
		orderMyTopics,
		topicHref,
		TOPIC_STATE_ERROR,
		TOPICS_HREF,
		withTopicState,
		writeTopicState,
		type MyTopicsData,
		type TopicState,
	} from './myTopics';

	/**
	 * All topics (`topicId` null) and a topic page (NEWS-312), as the approved
	 * draft draws them: the topic Brief with its tools, a row of topic pills, and
	 * My topics as a side column. Follow and Hide topic sit on the topic page
	 * header and beside each heading on All topics.
	 */
	let { topicId = null }: { topicId?: string | null } = $props();

	let data = $state<MyTopicsData | null>(null);
	let loaded = $state(false);
	let saveError = $state<string | null>(null);

	const ordered = $derived(data ? orderMyTopics(data.summaries, data.states) : { visible: [], hidden: [] });
	const hiddenIds = $derived(new Set(ordered.hidden.map((t) => t.topicId)));
	const current = $derived(topicId !== null ? (data?.summaries.find((t) => t.topicId === topicId) ?? null) : null);
	const currentState = $derived(topicId !== null ? (data?.states.get(topicId) ?? null) : null);
	const shownTotal = $derived(ordered.visible.reduce((sum, t) => sum + t.shown, 0));
	const openStoryId = $derived(page.url.searchParams.get('story'));
	const returnHref = $derived(signInHref(page.url.pathname + page.url.search));
	const notFound = $derived(topicId !== null && loaded && data !== null && current === null);

	async function setState(id: string, state: TopicState | null): Promise<void> {
		if (!data) return;
		const before = data.states.get(id) ?? null;
		saveError = null;
		data = { ...data, states: withTopicState(data.states, id, state) };
		beginWrite();
		const saved = await writeTopicState(id, state).finally(endWrite);
		if (!saved) {
			// Put back only this topic, and only if no later change to it has replaced this one.
			if (data && (data.states.get(id) ?? null) === state) {
				data = { ...data, states: withTopicState(data.states, id, before) };
			}
			saveError = TOPIC_STATE_ERROR;
		}
	}

	function toggleFollow(id: string): void {
		void setState(id, data?.states.get(id) === 'follow' ? null : 'follow');
	}

	function toggleHide(id: string): void {
		void setState(id, data?.states.get(id) === 'hide' ? null : 'hide');
	}

	onMount(() => {
		void (async () => {
			data = await loadMyTopics();
			loaded = true;
		})();
	});
</script>

{#snippet followButtons(id: string, name: string)}
	{#if data?.canFollow}
		<button
			type="button"
			class="act"
			aria-pressed={data.states.get(id) === 'follow'}
			aria-label={`Follow ${name}`}
			onclick={() => toggleFollow(id)}>{data.states.get(id) === 'follow' ? 'Following' : 'Follow'}</button
		>
		<button
			type="button"
			class="act"
			aria-label={data.states.get(id) === 'hide' ? `Show topic ${name}` : `Hide topic ${name}`}
			onclick={() => toggleHide(id)}>{data.states.get(id) === 'hide' ? 'Show topic' : 'Hide topic'}</button
		>
	{/if}
{/snippet}

{#snippet sectionActions(section: { topicId: string; name: string })}
	{@render followButtons(section.topicId, section.name)}
{/snippet}

<svelte:head>
	<title>{current ? `${current.name} · Topics · Informed News` : 'Topics · Informed News'}</title>
</svelte:head>

<ShellFrame current="topics">
	<div class="layout">
		<div class="main">
			<header class="page-head">
				{#if topicId === null}
					<h2 class="title">All topics</h2>
					{#if data}<p class="sub">{shownTotal} {shownTotal === 1 ? 'story' : 'stories'} · last two days</p>{/if}
				{:else if notFound}
					<h2 class="title">Topic not found</h2>
					<p class="sub"><a href={TOPICS_HREF}>See all topics</a></p>
				{:else}
					<h2 class="title">{current?.name ?? 'Topic'}</h2>
					{#if current}
						<p class="sub">
							<span class="level">{LEVEL_NAME[current.level].toUpperCase()}</span> · {countsLabel(current)}
							{#if currentState === 'hide'}· <span class="hidden-mark">Hidden</span>{/if}
						</p>
						<div class="actions">{@render followButtons(current.topicId, current.name)}</div>
					{/if}
				{/if}
				{#if saveError}<p class="error" role="alert">{saveError}</p>{/if}
			</header>

			{#if data && ordered.visible.length > 0}
				<nav class="pills" aria-label="Topics" data-swipe="pills">
					<a class="topic-pill" href={TOPICS_HREF} aria-current={topicId === null ? 'page' : undefined}
						>All <span>{shownTotal}</span></a
					>
					{#each ordered.visible as topic (topic.topicId)}
						<a
							class="topic-pill"
							href={topicHref(topic.topicId)}
							aria-current={topic.topicId === topicId ? 'page' : undefined}>{topic.name} <span>{topic.shown}</span></a
						>
					{/each}
				</nav>
			{/if}

			{#if topicId !== null && !notFound}
				<p class="stories-head">Stories · last two days</p>
				<p class="stories-sub">Pinned first, then by significance</p>
			{/if}

			<!-- Wait for the reader's topic states, so a hidden topic never flashes on All topics. -->
			{#if loaded && !notFound}
				{#key topicId}
					<BriefScreen
						embedded
						{topicId}
						hiddenTopicIds={topicId === null ? hiddenIds : new Set()}
						{openStoryId}
						sectionActions={topicId === null && data?.canFollow ? sectionActions : undefined}
					/>
				{/key}
			{/if}
		</div>

		<aside class="side" aria-label="My topics">
			{#if data}
				<MyTopics
					{data}
					variant="side"
					currentTopicId={topicId}
					signInHref={data.signedIn ? null : returnHref}
					onState={(id, state) => void setState(id, state)}
				/>
			{:else if loaded}
				<p class="sub">My topics could not be loaded.</p>
			{/if}
		</aside>
	</div>
</ShellFrame>

<style>
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 18rem);
		gap: 1.25rem;
		align-items: start;
	}

	.main {
		min-width: 0;
	}

	.page-head {
		margin-bottom: 0.9rem;
	}

	.title {
		margin: 0;
		font-size: 1.5rem;
		font-weight: 700;
		color: #ededed;
		overflow-wrap: anywhere;
	}

	.sub,
	.stories-sub {
		margin: 0.3rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	.sub a {
		color: #8fb3ff;
	}

	.level {
		letter-spacing: 0.08em;
	}

	.hidden-mark {
		color: #e5a53d;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.6rem;
	}

	.act {
		background: #111113;
		color: #ededed;
		border: 1px solid #242428;
		border-radius: 6px;
		padding: 0.25rem 0.6rem;
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
	}

	.act[aria-pressed='true'] {
		border-color: #3fcf8e;
		color: #3fcf8e;
	}

	.error {
		margin: 0.5rem 0 0;
		color: #e5a53d;
		font-size: 0.85rem;
	}

	.pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin: 0 0 1rem;
	}

	.topic-pill {
		display: inline-flex;
		gap: 0.35rem;
		align-items: baseline;
		padding: 0.2rem 0.65rem;
		border: 1px solid #242428;
		border-radius: 999px;
		background: #111113;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 0.8rem;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	.topic-pill span {
		font-family: var(--font-mono);
		color: #8b8b93;
	}

	.topic-pill[aria-current='page'] {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.stories-head {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	/* One column, stories first and My topics below them, until two columns fit (NEWS-344). */
	@media (max-width: 60rem) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	/* NEWS-344 (PhoneTopic): the topic pills swipe in their own strip; controls are 44px tall. */
	@media (max-width: 39.99rem) {
		.pills {
			flex-wrap: nowrap;
			overflow-x: auto;
			padding-bottom: 0.25rem;
			scrollbar-width: thin;
		}

		.topic-pill {
			flex: none;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
			padding: 0 0.9rem;
			white-space: nowrap;
			overflow-wrap: normal;
		}

		.layout :global(button) {
			min-height: 44px;
		}
	}
</style>
