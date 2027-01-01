<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { ADMIN_NEW_STORY_HREF, ADMIN_STORIES_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import { warnBeforeLeaving } from '$lib/write/unsaved.svelte';
	import { loadWriter, storyHref, type WriterState } from '$lib/write/writeLoad';
	import '$lib/write/write.css';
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
	const START = emptyForm();
	let busy = $state(false);
	let error = $state<string | null>(null);
	let leaving = false;
	const signIn = signInHref(ADMIN_NEW_STORY_HREF);

	warnBeforeLeaving(() => !leaving && isDirty(form, START));

	onMount(() => {
		let alive = true;
		void Promise.all([loadWriter(), readStories()]).then(([next, stories]) => {
			if (!alive) return;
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

	async function create(): Promise<void> {
		error = formProblem(form);
		if (error !== null) return;
		busy = true;
		const answer = await createDraft(form);
		// Stays busy once made, so a second press while the page changes makes no second draft.
		busy = answer.kind === 'done';
		if (answer.kind === 'signed-out') writer = { kind: 'signed-out' };
		else if (answer.kind === 'refused') error = answer.message;
		else {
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

	.narrow-form {
		max-width: 760px;
	}
</style>
