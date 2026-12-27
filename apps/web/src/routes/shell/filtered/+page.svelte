<script lang="ts">
	import { watchSession } from '$lib/shell/sessionRecheck';
	import { signInHere } from '$lib/shell/signInReturn';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { onMount } from 'svelte';
	import FilteredGroupSection from '$lib/topics/FilteredGroupSection.svelte';
	import {
		FILTERED_BACK_TO_BRIEF,
		FILTERED_DISCLAIMER,
		FILTERED_EMPTY,
		FILTERED_HEADING,
		FILTERED_INTRO,
		FILTERED_LOADING_LABEL,
		FILTERED_LOGIN_HINT,
		FILTERED_PAGE_DESCRIPTION,
		FILTERED_PAGE_TITLE,
		FILTERED_SCOPES,
		FILTERED_SCOPE_LABEL,
		fetchFilteredOut,
		groupFilteredItems,
		reasonCounts,
		runSummaryLine,
		type FilteredOut,
		type FilteredOutScope,
	} from '$lib/topics/filteredOut';

	let scope = $state<FilteredOutScope>('last');
	let loading = $state(true);
	let unauthenticated = $state(false);
	/** NEWS-512: the session check said so. A refused list alone leaves the header to its own read. */
	let sessionEnded = $state(false);
	let loadError = $state<string | null>(null);
	let data = $state<FilteredOut | null>(null);
	let now = $state(new Date());

	let requestId = 0;

	const groups = $derived(data ? groupFilteredItems(data.items) : []);
	const summaryRow = $derived(data ? reasonCounts(data.counts) : []);
	const summaryLine = $derived(data ? runSummaryLine(data.run) : null);


	async function load(next: FilteredOutScope): Promise<void> {
		const id = ++requestId;
		scope = next;
		loading = true;
		loadError = null;

		const result = await fetchFilteredOut(next);
		if (id !== requestId) return;
		loading = false;
		now = new Date();

		if (result.ok) {
			unauthenticated = false;
			data = result.data;
			return;
		}
		data = null;
		unauthenticated = result.unauthenticated;
		if (!result.unauthenticated) loadError = result.error;
	}

	function selectScope(next: FilteredOutScope): void {
		if (next === scope && !loadError) return;
		void load(next);
	}

	onMount(() => {
		void load('last');
		return watchSession(() => {
			// A list read still on its way does not bring the stories back.
			requestId += 1;
			loading = false;
			loadError = null;
			data = null;
			unauthenticated = true;
			sessionEnded = true;
		});
	});
</script>

<svelte:head>
	<title>{FILTERED_PAGE_TITLE}</title>
	<meta name="description" content={FILTERED_PAGE_DESCRIPTION} />
</svelte:head>

<ShellFrame signedOut={sessionEnded}>
	<h1 class="page">{FILTERED_HEADING}</h1>
	<p class="intro">{FILTERED_INTRO}</p>

	{#if unauthenticated}
		<p class="note"><a href={signInHere()}>{FILTERED_LOGIN_HINT}</a></p>
	{:else}
		<div class="bar">
			<p class="run" data-testid="filtered-run">{summaryLine ?? ''}</p>
			<div class="scopes" role="group" aria-label="Scope">
				{#each FILTERED_SCOPES as option (option)}
					<button
						type="button"
						class="pill"
						aria-pressed={scope === option}
						disabled={loading}
						onclick={() => selectScope(option)}
					>
						{FILTERED_SCOPE_LABEL[option]}
					</button>
				{/each}
			</div>
		</div>

		<p class="note">{FILTERED_DISCLAIMER}</p>

		{#if loading}
			<p class="note">{FILTERED_LOADING_LABEL}</p>
		{:else if loadError}
			<p class="note" role="alert">{loadError}</p>
		{:else if data}
			{#if groups.length === 0}
				<p class="note">{FILTERED_EMPTY}</p>
			{:else}
				<ul class="reasons" aria-label="Reasons" data-testid="filtered-reasons">
					{#each summaryRow as reason (reason.group)}
						<li>
							<a href="#filtered-{reason.group}">{reason.label} {reason.count}</a>
						</li>
					{/each}
				</ul>

				{#each groups as group (`${data.scope}:${group.group}`)}
					<FilteredGroupSection {group} {now} />
				{/each}
			{/if}
		{/if}
	{/if}

	<p class="back"><a href="/shell/topics">{FILTERED_BACK_TO_BRIEF}</a></p>
</ShellFrame>

<style>
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin-top: 0.8rem;
	}

	.run {
		margin: 0;
	}

	.scopes {
		display: flex;
		gap: 0.5rem;
	}

	.scopes .pill[aria-pressed='true'] {
		background: #2c3038;
	}

	.reasons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		list-style: none;
		margin: 0.8rem 0 0;
		padding: 0;
		font-size: 0.8rem;
	}

	.reasons a {
		display: inline-block;
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.05rem 0.6rem;
		text-decoration: none;
	}

	/* NEWS-369: scope buttons are 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		.scopes .pill {
			min-height: 44px;
		}
	}
</style>
