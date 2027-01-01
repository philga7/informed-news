<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { ADMIN_NEW_STORY_HREF, ADMIN_STORIES_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import { warnBeforeLeaving } from '$lib/write/unsaved.svelte';
	import { loadWriter, storyHref, type WriterState } from '$lib/write/writeLoad';
	import '$lib/write/write.css';
	import { readQueue, type QueuedSuggestion } from '$lib/suggest/suggestions';
	import { readStories } from './adminStoriesClient';
	import AdminStoryForm from './AdminStoryForm.svelte';
	import { createDraft, emptyForm, formProblem, isDirty } from './storyEditClient';

	/**
	 * New story (NEWS-522, the NewStory drawing). Create draft goes to the draft's story page, which
	 * only the admin sees until they publish it there.
	 */
	let writer = $state<WriterState>({ kind: 'loading' });
	let hubs = $state<{ id: string; title: string }[]>([]);
	let form = $state(emptyForm());
	let start = $state(emptyForm());
	/** The reader's suggestion this story is made from (?suggestion=). */
	let suggestion = $state<QueuedSuggestion | null>(null);
	let suggestionGone = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let leaving = false;
	const suggestionId = page.url.searchParams.get('suggestion');
	const signIn = signInHref(`${ADMIN_NEW_STORY_HREF}${page.url.search}`);

	warnBeforeLeaving(() => !leaving && isDirty(form, start));

	onMount(() => {
		let alive = true;
		const queue = suggestionId === null ? Promise.resolve(null) : readQueue();
		void Promise.all([loadWriter(), readStories(), queue]).then(([next, stories, read]) => {
			if (!alive) return;
			if (read !== null) fillFrom(read.kind === 'ready' ? read.value.suggestions : []);
			if (stories.kind === 'ready') {
				hubs = stories.stories
					.filter((s) => s.role === 'hub' && s.visibility === 'shared' && s.removed === null && s.status !== 'closed')
					.map(({ id, title }) => ({ id, title }))
					.sort((a, b) => a.title.localeCompare(b.title));
			}
			writer = stories.kind === 'unavailable' && next.kind === 'ready' ? { kind: 'unavailable' } : next;
		});
		return () => {
			alive = false;
		};
	});

	const isFree = (item: QueuedSuggestion) => item.id === suggestionId && item.state === 'waiting' && item.draftId === null;

	/** Approve: the subject is the title, and the link goes where the checker reads it. */
	function fillFrom(queue: QueuedSuggestion[]): void {
		const found = queue.find(isFree);
		if (found === undefined) {
			suggestionGone = true;
			return;
		}
		suggestion = found;
		const filled = { ...emptyForm(), title: found.subject, watchInstructions: found.link === null ? '' : `Start from ${found.link}` };
		form = filled;
		start = { ...filled };
	}

	/** After a refusal: a suggestion taken back or answered meanwhile is let go, and the form stays. */
	async function letGo(): Promise<void> {
		if (suggestion === null) return;
		const read = await readQueue();
		if (read.kind !== 'ready' || read.value.suggestions.some(isFree)) return;
		suggestion = null;
		suggestionGone = true;
	}

	async function create(): Promise<void> {
		error = formProblem(form);
		if (error !== null) return;
		busy = true;
		const answer = await createDraft(form, suggestion?.id ?? null);
		// Stays busy once made, so a second press while the page changes makes no second draft.
		busy = answer.kind === 'done';
		if (answer.kind === 'signed-out') writer = { kind: 'signed-out' };
		else if (answer.kind === 'refused') {
			error = answer.message;
			await letGo();
		} else {
			leaving = true;
			await goto(storyHref(answer.value));
		}
	}
</script>

<div class="write-page">
	<div class="title-line"><h1>New story</h1></div>
	{#if writer.kind === 'loading'}
		<LoadingStatus />
	{:else if writer.kind === 'signed-out'}
		<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
	{:else if writer.kind === 'no-writing'}
		<p class="note" data-no-writing>Making a story needs an email sign-in. <a href={signIn}>Sign in with your email</a></p>
	{:else if writer.kind === 'unavailable'}
		<p class="note">data unavailable</p>
	{:else}
		<div class="narrow-form">
			{#if suggestion !== null}
				<div class="box from" data-from-suggestion>
					<p>From {suggestion.from}’s suggestion. They see Added once you publish.</p>
					{#if suggestion.reason !== null}<p class="why">“{suggestion.reason}”</p>{/if}
				</div>
			{:else if suggestionGone}
				<p class="note" role="status">That suggestion isn’t waiting any more, or couldn’t be read. This starts an ordinary draft.</p>
			{/if}
			<AdminStoryForm
				bind:form
				categories={writer.categories}
				{hubs}
				heading="STORY"
				submitLabel="Create draft"
				{busy}
				canSubmit={form.title.trim() !== ''}
				{error}
				note="Only you see a draft. Readers see the story, and its checks start, when you publish it."
				onSubmit={() => void create()}
				onCancel={() => void goto(ADMIN_STORIES_HREF)}
			/>
		</div>
	{/if}
</div>

<style>
	.write-page .title-line {
		margin-top: 0;
	}

	.from p {
		margin: 0;
		font-size: 0.875rem;
		color: #a6a6ad;
		overflow-wrap: anywhere;
	}

	.from .why {
		margin-top: 0.4rem;
		white-space: pre-line;
		color: #ededed;
	}

	.narrow-form {
		max-width: 760px;
	}
</style>
