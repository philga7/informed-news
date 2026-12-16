<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { signInHref } from '$lib/shell/signInReturn';
	import { STORIES_HREF } from '$lib/shell/shellNav';
	import StoryDetailsForm from './StoryDetailsForm.svelte';
	import { warnBeforeLeaving } from './unsaved.svelte';
	import { errorText, isStoryFormDirty, storyPayload, type StoryForm } from './writeForm';
	import { loadWriter, writeHref, type WriterState } from './writeLoad';
	import './write.css';

	/**
	 * New private story at /shell/stories/new (NEWS-343, NewStory artboard): its own short
	 * page with title, status, summary and categories. Create goes to the writing screen.
	 */

	const START: StoryForm = { title: '', status: 'developing', nowSummary: '', categoryIds: [] };

	let writerState = $state<WriterState>({ kind: 'loading' });
	let form = $state<StoryForm>({ ...START, categoryIds: [] });
	let busy = $state(false);
	let error = $state<string | null>(null);
	let saved = false;

	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	warnBeforeLeaving(() => !saved && isStoryFormDirty(form, START));

	async function create(): Promise<void> {
		busy = true;
		error = null;
		try {
			const response = await fetch(apiUrl('/api/my-stories'), {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(storyPayload(form)),
			});
			if (!response.ok) {
				error = await errorText(response);
				return;
			}
			const body = (await response.json()) as { id: string };
			saved = true;
			await goto(writeHref(body.id));
		} catch {
			error = 'Saving failed. Try again.';
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		let alive = true;
		void loadWriter().then((next) => {
			if (alive) writerState = next;
		});
		return () => {
			alive = false;
		};
	});
</script>

<svelte:head>
	<title>New private story · Informed News</title>
</svelte:head>

<ShellFrame current="stories">
	<div class="write-page">
		<div class="title-line">
			<h1>New private story</h1>
			<span class="private-chip">PRIVATE</span>
			<span class="private-note">Only you and the admin can see this.</span>
		</div>
		{#if writerState.kind === 'loading'}
			<p class="note">Loading…</p>
		{:else if writerState.kind === 'signed-out'}
			<p class="note"><a href={signIn}>Sign in to write a private story</a></p>
		{:else if writerState.kind === 'no-writing'}
			<p class="note" data-no-writing>Writing a private story needs an email sign-in. <a href={signIn}>Sign in with your email</a></p>
		{:else if writerState.kind === 'unavailable'}
			<p class="note">data unavailable</p>
		{:else}
			<StoryDetailsForm
				bind:form
				categories={writerState.categories}
				submitLabel="Create story"
				{busy}
				{error}
				onSubmit={() => void create()}
				onCancel={() => void goto(STORIES_HREF)}
			/>
		{/if}
	</div>
</ShellFrame>
