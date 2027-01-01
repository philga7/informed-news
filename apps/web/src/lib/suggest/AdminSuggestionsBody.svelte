<script lang="ts">
	import { onMount, tick } from 'svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { ADMIN_NEW_STORY_HREF, ADMIN_SUGGESTIONS_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import { storyHref } from '$lib/write/writeLoad';
	import '$lib/write/write.css';
	import { queueCount } from './queueCount.svelte';
	import { dayText, decline, readQueue, type Counts, type QueuedSuggestion, type Read, type SuggestionState } from './suggestions';

	/**
	 * The admin's Suggestions page (NEWS-522, the AdminSuggestions drawing). Approve opens New story
	 * filled from the suggestion; the reader sees Added once that story is published. Decline asks
	 * for an optional note first.
	 */
	const FILTERS: { id: SuggestionState; label: string }[] = [
		{ id: 'waiting', label: 'Waiting' },
		{ id: 'added', label: 'Added' },
		{ id: 'declined', label: 'Declined' },
	];

	let view = $state<{ kind: 'loading' } | Read<{ counts: Counts; suggestions: QueuedSuggestion[] }>>({ kind: 'loading' });
	let filter = $state<SuggestionState>('waiting');
	let declining = $state<string | null>(null);
	let note = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let declined = $state(false);
	let heading = $state<HTMLHeadingElement | null>(null);
	let noteField = $state<HTMLInputElement | null>(null);

	const shown = $derived(view.kind === 'ready' ? view.value.suggestions.filter((item) => item.state === filter) : []);
	const signIn = signInHref(ADMIN_SUGGESTIONS_HREF);

	async function load(): Promise<void> {
		const next = await readQueue();
		if (next.kind === 'ready') queueCount.waiting = next.value.counts.waiting;
		if (next.kind === 'ready' || view.kind !== 'ready') view = next;
		else error ??= 'The list could not be read again. Reload the page to see it as it is now.';
	}

	async function ask(id: string): Promise<void> {
		declining = id;
		note = '';
		error = null;
		declined = false;
		await tick();
		noteField?.focus();
	}

	async function submit(event: SubmitEvent, id: string): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = null;
		const answer = await decline(id, note);
		if (answer.kind === 'done') {
			declining = null;
			await load();
			declined = true;
		} else {
			error = answer.kind === 'signed-out' ? 'You are signed out. Sign in and try again.' : answer.message;
			// It may have been taken back or answered meanwhile.
			if (answer.kind === 'refused') await load();
		}
		busy = false;
		await tick();
		// Its button is gone with it; keep the keyboard's place.
		if (noteField === null) heading?.focus();
	}

	async function cancel(id: string): Promise<void> {
		declining = null;
		await tick();
		document.getElementById(`decline-${id}`)?.focus();
	}

	onMount(() => void load());
</script>

<div class="write-page">
	<div class="title-line"><h1 tabindex="-1" bind:this={heading}>Suggestions</h1></div>
	{#if view.kind === 'loading'}
		<LoadingStatus />
	{:else if view.kind === 'signed-out'}
		<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
	{:else if view.kind !== 'ready'}
		<p class="note">data unavailable</p>
	{:else}
		<div class="filters" role="group" aria-label="Show">
			{#each FILTERS as option (option.id)}
				<button
					type="button"
					class="pill"
					aria-pressed={filter === option.id ? 'true' : 'false'}
					onclick={() => {
						filter = option.id;
						declining = null;
						error = null;
						declined = false;
					}}>{option.label} <span>{view.value.counts[option.id]}</span></button
				>
			{/each}
		</div>
		{#if error !== null}<p class="write-error" role="alert">{error}</p>{/if}
		{#if declined}<p class="note" role="status">Declined. The reader sees it on their list.</p>{/if}
		{#each shown as item (item.id)}
			<article class="box" data-suggestion={item.id}>
				<div class="top">
					<h2>{item.subject}</h2>
					<span class="meta"
						>{item.from} · {dayText(item.sentAt)}{item.answeredAt === null ? '' : ` · ${item.state} ${dayText(item.answeredAt)}`}</span
					>
				</div>
				{#if item.reason !== null}<p class="reason">{item.reason}</p>{/if}
				{#if item.link !== null}
					<a class="link" href={item.link} target="_blank" rel="noopener noreferrer">{item.link} ↗</a>
				{/if}
				{#if item.note !== null}<p class="reason">Your note: “{item.note}”</p>{/if}
				{#if item.state === 'added' && item.storyId !== null}
					<div class="buttons"><a class="btn" href={storyHref(item.storyId)}>Open story</a></div>
				{:else if item.state === 'waiting' && item.draftId !== null}
					<p class="reason">You made a draft from it. The reader sees Added once you publish.</p>
					<div class="buttons"><a class="btn primary" href={storyHref(item.draftId)}>Open draft</a></div>
				{:else if item.state === 'waiting' && declining === item.id}
					<form class="decline" onsubmit={(event) => void submit(event, item.id)}>
						<label class="field write-field">
							<span>NOTE TO THE READER</span>
							<input
								type="text"
								maxlength="500"
								autocomplete="off"
								placeholder="Optional. They see it beside Declined"
								bind:value={note}
								bind:this={noteField}
							/>
						</label>
						<div class="buttons">
							<button type="submit" class="btn danger" disabled={busy}>Decline</button>
							<button type="button" class="btn" disabled={busy} onclick={() => void cancel(item.id)}>Cancel</button>
						</div>
					</form>
				{:else if item.state === 'waiting'}
					<div class="buttons">
						<a class="btn primary" href={`${ADMIN_NEW_STORY_HREF}?suggestion=${encodeURIComponent(item.id)}`} aria-label={`Approve ${item.subject}`}
							>Approve…</a
						>
						<button
							type="button"
							class="btn"
							id={`decline-${item.id}`}
							disabled={busy}
							aria-label={`Decline ${item.subject}`}
							onclick={() => void ask(item.id)}>Decline…</button
						>
					</div>
				{/if}
			</article>
		{:else}
			<p class="note">{filter === 'waiting' ? 'Nothing is waiting.' : `None ${filter} yet.`}</p>
		{/each}
	{/if}
</div>

<style>
	.write-page .title-line {
		margin-top: 0;
	}

	.filters,
	.buttons,
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.filters {
		margin: 0 0 0.9rem;
	}

	.top {
		justify-content: space-between;
	}

	.pill {
		min-height: 2.25rem;
		padding: 0 0.75rem;
		border: 1px solid #3f3f46;
		border-radius: 999px;
		background: transparent;
		color: #c4c4ca;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		cursor: pointer;
	}

	.pill[aria-pressed='true'] {
		border-color: #71717a;
		background: #1d1d21;
		color: #ededed;
	}

	.pill span {
		color: #a6a6ad;
	}

	article {
		display: grid;
		gap: 0.6rem;
	}

	h2 {
		flex: 1 1 14rem;
		min-width: 0;
		margin: 0;
		font-size: 0.97rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.meta,
	.link {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b93;
		overflow-wrap: anywhere;
	}

	.link {
		justify-self: start;
		font-size: 0.75rem;
		color: #8fb3ff;
	}

	.reason {
		margin: 0;
		font-size: 0.84rem;
		line-height: 1.5;
		color: #a6a6ad;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}

	.decline {
		padding-top: 0.75rem;
		border-top: 1px solid #242428;
	}

	a.btn {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		text-decoration: none;
	}

	.btn.danger {
		color: #f87171;
		border-color: #7f1d1d;
	}

	@media (max-width: 39.99rem) {
		.pill {
			min-height: 44px;
		}
	}
</style>
