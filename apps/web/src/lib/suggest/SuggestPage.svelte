<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { STORIES_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import { warnBeforeLeaving } from '$lib/write/unsaved.svelte';
	import { storyHref } from '$lib/write/writeLoad';
	import '$lib/write/write.css';
	import { dayText, readOwn, sendSuggestion, takeBack, type Read, type Sent, type Suggestion } from './suggestions';

	/**
	 * Suggest a story at /shell/stories/suggest (NEWS-522, the Suggest drawing): the form, and the
	 * reader's own suggestions with their answers. Three can wait at a time.
	 */
	const EMPTY = { subject: '', reason: '', link: '' };

	let view = $state<{ kind: 'loading' } | Read<{ limit: number; suggestions: Suggestion[] }>>({ kind: 'loading' });
	let form = $state({ ...EMPTY });
	let busy = $state(false);
	let error = $state<string | null>(null);
	let listError = $state<string | null>(null);
	let sent = $state(false);
	let takenBack = $state(false);
	let listHeading = $state<HTMLHeadingElement | null>(null);

	const signIn = $derived(signInHref(page.url.pathname));
	const waiting = $derived(view.kind === 'ready' ? view.value.suggestions.filter((item) => item.state === 'waiting').length : 0);
	const full = $derived(view.kind === 'ready' && waiting >= view.value.limit);

	warnBeforeLeaving(() => Object.values(form).some((value) => value.trim() !== ''));

	/** Reads the list again. A read that failed leaves the page, and what is typed on it, as it was. */
	async function load(): Promise<void> {
		const next = await readOwn();
		if (next.kind === 'ready' || view.kind !== 'ready') view = next;
		else listError ??= 'The list could not be read again. Reload the page to see it as it is now.';
	}

	const problem = (answer: Exclude<Sent, { kind: 'done' }>): string =>
		answer.kind === 'signed-out' ? 'You are signed out. Sign in and try again.' : answer.message;

	async function send(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy || full) return;
		error = null;
		listError = null;
		sent = false;
		takenBack = false;
		if (form.subject.trim() === '') {
			error = 'Enter a subject.';
			return;
		}
		busy = true;
		const answer = await sendSuggestion(form);
		if (answer.kind === 'done') {
			form = { ...EMPTY };
			await load();
			sent = true;
		} else {
			error = problem(answer);
			// Three may be waiting by now, sent from another tab.
			if (answer.kind === 'refused') await load();
		}
		busy = false;
	}

	async function back(id: string): Promise<void> {
		if (busy) return;
		busy = true;
		listError = null;
		sent = false;
		takenBack = false;
		const answer = await takeBack(id);
		if (answer.kind !== 'done') listError = problem(answer);
		// Read again on a refusal too: it was answered meanwhile.
		await load();
		takenBack = answer.kind === 'done';
		busy = false;
		await tick();
		// Its button is gone; keep the keyboard's place.
		listHeading?.focus();
	}

	function dates(item: Suggestion): string {
		const start = `sent ${dayText(item.sentAt)}`;
		if (item.answeredAt === null) return start;
		return `${start} · ${item.state === 'added' ? 'added' : 'answered'} ${dayText(item.answeredAt)}`;
	}

	onMount(() => void load());
</script>

<svelte:head>
	<title>Suggest a story · Informed News</title>
</svelte:head>

<ShellFrame current="stories" signedOut={view.kind === 'signed-out'}>
	<div class="write-page">
		<div class="title-line"><h1>Suggest a story</h1></div>
		{#if view.kind === 'loading'}
			<LoadingStatus />
		{:else if view.kind === 'signed-out'}
			<p class="note"><a href={signIn}>Sign in to suggest a story</a></p>
		{:else if view.kind === 'no-writing'}
			<p class="note" data-no-writing>Suggesting a story needs an email sign-in. <a href={signIn}>Sign in with your email</a></p>
		{:else if view.kind === 'unavailable'}
			<p class="note">data unavailable</p>
		{:else}
			<div class="columns">
				<form class="box" onsubmit={(event) => void send(event)} data-suggest-form>
					<div class="box-head"><h2>SUGGEST A STORY</h2><span data-waiting>{waiting} of {view.value.limit} waiting</span></div>
					<fieldset disabled={busy}>
						<label class="field write-field">
							<span>SUBJECT · REQUIRED</span>
							<input type="text" maxlength="200" autocomplete="off" placeholder="What should we follow?" bind:value={form.subject} />
						</label>
						<label class="field write-field">
							<span>WHY IT MATTERS</span>
							<textarea rows="3" maxlength="1000" placeholder="Optional" bind:value={form.reason}></textarea>
						</label>
						<label class="field write-field">
							<span>LINK</span>
							<input
								type="text"
								inputmode="url"
								maxlength="1000"
								autocomplete="off"
								placeholder="Optional. An article or an official page"
								bind:value={form.link}
							/>
						</label>
					</fieldset>
					{#if error !== null}<p class="write-error" role="alert">{error}</p>{/if}
					{#if sent}<p class="sent" role="status">Sent. You will see the answer here.</p>{/if}
					<div class="buttons">
						<button type="submit" class="btn primary" disabled={busy || full}>Send suggestion</button>
						<button type="button" class="btn" disabled={busy} onclick={() => void goto(STORIES_HREF)}>Cancel</button>
					</div>
					<p class="foot">
						{#if full}Three are waiting. Take one back, or wait for an answer, to send another.{:else}Every suggestion is read before
							a story is added. You can have three waiting at a time.{/if}
					</p>
				</form>
				<div class="box" role="region" aria-label="Your suggestions">
					<div class="box-head"><h2 tabindex="-1" bind:this={listHeading}>YOUR SUGGESTIONS</h2></div>
					{#if takenBack}<p class="sent" role="status">Taken back.</p>{/if}
					{#if listError !== null}<p class="write-error" role="alert">{listError}</p>{/if}
					{#each view.value.suggestions as item (item.id)}
						<article class="item" data-suggestion={item.id}>
							<div class="line">
								<h3>{item.subject}</h3>
								<span class="chip" data-state={item.state}>{item.state.toUpperCase()}</span>
							</div>
							<div class="line">
								<span class="dates">{dates(item)}</span>
								{#if item.state === 'waiting'}
									<button type="button" class="btn" disabled={busy} aria-label={`Take back ${item.subject}`} onclick={() => void back(item.id)}
										>Take it back</button
									>
								{:else if item.storyId !== null}
									<a class="open" href={storyHref(item.storyId)} aria-label={`Open the story from ${item.subject}`}>Open story ›</a>
								{/if}
							</div>
							{#if item.note !== null}<p class="answer">Note: “{item.note}”</p>{/if}
						</article>
					{:else}
						<p class="foot">Nothing yet. What you send is listed here with its answer.</p>
					{/each}
				</div>
			</div>
		{/if}
	</div>
</ShellFrame>

<style>
	.columns {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
		gap: 0 1rem;
		align-items: start;
	}

	h2 {
		margin: 0;
		font: inherit;
		font-weight: 500;
	}

	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.buttons,
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.line {
		justify-content: space-between;
	}

	.foot {
		margin: 0.8rem 0 0;
		font-size: 0.8125rem;
		line-height: 1.5;
		color: #a6a6ad;
	}

	.sent {
		margin: 0 0 0.6rem;
		font-size: 0.875rem;
		color: #3fcf8e;
	}

	.item {
		display: grid;
		gap: 0.4rem;
		padding: 0.75rem 0;
		border-top: 1px solid #242428;
	}

	h3 {
		flex: 1 1 12rem;
		min-width: 0;
		margin: 0;
		font-size: 0.95rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.chip,
	.dates,
	.open {
		font-family: var(--font-mono);
		font-size: 0.7rem;
	}

	.chip {
		padding: 0.15rem 0.4rem;
		border: 1px solid #5a4420;
		border-radius: 4px;
		color: #e5a53d;
	}

	.chip[data-state='added'] {
		border-color: #2b6b50;
		color: #3fcf8e;
	}

	.chip[data-state='declined'] {
		border-color: #38383e;
		color: #a6a6ad;
	}

	.dates {
		color: #8b8b93;
	}

	.open {
		display: inline-flex;
		align-items: center;
		min-height: 2rem;
		color: #8fb3ff;
	}

	.answer {
		margin: 0;
		font-size: 0.875rem;
		color: #a6a6ad;
		overflow-wrap: anywhere;
	}

	@media (max-width: 39.99rem) {
		.open {
			min-height: 44px;
		}
	}
</style>
