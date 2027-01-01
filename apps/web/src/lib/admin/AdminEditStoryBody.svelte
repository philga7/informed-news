<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { apiUrl } from '$lib/api/apiUrl';
	import { isTimeline, type Timeline } from '$lib/dashboard/StoryTimeline.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { ADMIN_STORIES_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import EntryDesk from '$lib/write/EntryDesk.svelte';
	import { warnBeforeLeaving } from '$lib/write/unsaved.svelte';
	import { loadWriter, storyHref } from '$lib/write/writeLoad';
	import '$lib/write/write.css';
	import { whenText } from './adminChecksClient';
	import AdminStoryForm from './AdminStoryForm.svelte';
	import DraftActions from './DraftActions.svelte';
	import {
		adminStoryApi,
		cadenceOf,
		changesOf,
		emptyForm,
		formFrom,
		formProblem,
		isDirty,
		readEditable,
		removeStory,
		saveStory,
		type EditableStory,
	} from './storyEditClient';

	/**
	 * Edit a shared story or a draft (NEWS-522, the EditStory drawing): the details on the left, Add an
	 * entry and the timeline on the right. Save sends only what changed, so a check that ran while the
	 * page was open keeps its work. Panels are written by the checks and are not here.
	 */
	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'no-writing' }
		| { kind: 'refused'; text: string }
		| { kind: 'ready'; story: EditableStory; timeline: Timeline; categories: { id: string; name: string }[] };

	let view = $state<View>({ kind: 'loading' });
	let form = $state(emptyForm());
	let start = $state(emptyForm());
	let busy = $state(false);
	let error = $state<string | null>(null);
	let saved = $state(false);
	/** The story on the page could not be read again after a change. */
	let stale = $state(false);
	let entryDirty = $state(false);
	let removing = $state(false);
	let reason = $state('');
	let removeBusy = $state(false);
	let removeError = $state<string | null>(null);
	let leaving = false;
	let loads = 0;

	const storyId = $derived(typeof page.params.id === 'string' ? page.params.id : '');
	const signIn = $derived(signInHref(page.url.pathname));
	const detailsDirty = $derived(isDirty(form, start));

	warnBeforeLeaving(() => !leaving && (detailsDirty || entryDirty || (removing && reason.trim() !== '')));

	async function read(id: string): Promise<View> {
		const writer = await loadWriter();
		if (writer.kind === 'signed-out' || writer.kind === 'no-writing') return { kind: writer.kind };
		if (writer.kind !== 'ready') return { kind: 'refused', text: 'data unavailable' };
		const [story, timeline] = await Promise.all([
			readEditable(id),
			fetch(apiUrl(`/api/stories/${encodeURIComponent(id)}/timeline?ahead=1`), { credentials: 'include', cache: 'no-store' })
				.then((response) => (response.ok ? response.json() : null))
				.catch((): unknown => null),
		]);
		if (story.kind === 'signed-out') return { kind: 'signed-out' };
		if (story.kind === 'refused') return { kind: 'refused', text: story.message };
		if (!isTimeline(timeline)) return { kind: 'refused', text: 'data unavailable' };
		return { kind: 'ready', story: story.value, timeline, categories: writer.categories };
	}

	/** Reads the story again. What is typed in the details stays; `fill` puts the stored details there. */
	async function load(id: string, fill: boolean): Promise<void> {
		const turn = ++loads;
		const next = await read(id);
		if (turn !== loads) return;
		// A re-read that failed takes nothing off the page: something typed may be waiting there.
		stale = next.kind !== 'ready' && view.kind === 'ready';
		if (stale) return;
		if (next.kind === 'ready' && (fill || !detailsDirty)) fillFrom(next.story);
		view = next;
	}

	function fillFrom(story: EditableStory): void {
		form = formFrom(story);
		start = formFrom(story);
		error = null;
	}

	$effect(() => {
		const id = storyId;
		view = { kind: 'loading' };
		saved = false;
		void load(id, true);
	});

	async function save(story: EditableStory): Promise<void> {
		error = formProblem(form);
		if (error !== null) return;
		busy = true;
		saved = false;
		const answer = await saveStory(storyId, changesOf(form, start));
		busy = false;
		if (answer.kind === 'signed-out') error = 'You are signed out. Sign in and try again.';
		else if (answer.kind === 'refused') error = answer.message;
		else {
			fillFrom(answer.value);
			if (view.kind === 'ready' && view.story.id === story.id) view = { ...view, story: answer.value };
			saved = true;
			// Also takes the place of a read that began before this save.
			void load(storyId, false);
		}
	}

	async function confirmRemove(): Promise<void> {
		if (reason.trim() === '') {
			removeError = 'Give a reason: readers see it in the story’s place.';
			return;
		}
		removeBusy = true;
		const answer = await removeStory(storyId, reason.trim());
		removeBusy = false;
		if (answer.kind === 'signed-out') removeError = 'You are signed out. Sign in and try again.';
		else if (answer.kind === 'refused') removeError = answer.message;
		else {
			leaving = true;
			await goto(ADMIN_STORIES_HREF);
		}
	}

	function checkLine(story: EditableStory): string {
		const by = story.agentName === null ? 'No agent checks it' : `Checked by ${story.agentName}`;
		if (story.draft) return `${by} · checks start when you publish`;
		if (story.status === 'closed') return `${by} · closed, so no more checks`;
		return `${by} · ${story.nextCheckAt === null ? 'no next check' : `next check ${whenText(story.nextCheckAt, new Date())}`}`;
	}

	/** When a new schedule takes hold. */
	function scheduleHint(story: EditableStory): string | null {
		if (story.draft || story.status === 'closed' || cadenceOf(form) === cadenceOf(start)) return null;
		if (cadenceOf(form) === null) return 'No more checks once you save.';
		if (story.nextCheckAt === null) return 'The first check starts soon after you save.';
		return `Takes hold after the next check, ${whenText(story.nextCheckAt, new Date())}.`;
	}
</script>

<div class="write-page edit-page">
	{#if view.kind === 'loading'}
		<LoadingStatus />
	{:else if view.kind === 'signed-out'}
		<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
	{:else if view.kind === 'no-writing'}
		<p class="note" data-no-writing>Editing a story needs an email sign-in. <a href={signIn}>Sign in with your email</a></p>
	{:else if view.kind === 'refused'}
		<p class="note" data-refused>{view.text}</p>
		<p class="back"><a href={ADMIN_STORIES_HREF}>← Admin stories</a></p>
	{:else}
		{@const story = view.story}
		<div class="title-line">
			<h1>{story.title}</h1>
			{#if story.draft}<span class="chip blue">DRAFT</span>{:else}<span class="chip green">EVERYONE SEES THIS</span>{/if}
			<div class="top-buttons">
				<a class="btn" href={storyHref(story.id)}>Story page</a>
				{#if !story.draft}
					<button
						type="button"
						class="btn danger"
						onclick={() => {
							removing = true;
							removeError = null;
						}}>Remove story</button
					>
				{/if}
			</div>
		</div>
		<p class="meta">{checkLine(story)}{story.hub === null ? '' : ` · part of ${story.hub.title}`}</p>
		{#if story.draft}
			<DraftActions
				storyId={story.id}
				editing
				beforePublish={() => !detailsDirty || window.confirm('Publish without the details you have not saved?')}
				onPublished={() => void load(storyId, false)}
				onDiscard={() => (leaving = true)}
			/>
		{/if}
		{#if removing}
			<div class="box" data-remove-story>
				<label class="field write-field">
					<span>REASON · REQUIRED</span>
					<input type="text" bind:value={reason} placeholder="Readers see it in the story’s place" maxlength="500" />
				</label>
				{#if removeError !== null}<p class="write-error" role="alert">{removeError}</p>{/if}
				<div class="row-buttons">
					<button type="button" class="btn danger" disabled={removeBusy} onclick={() => void confirmRemove()}>Remove story</button>
					<button
						type="button"
						class="btn"
						disabled={removeBusy}
						onclick={() => {
							removing = false;
							reason = '';
						}}>Keep it</button
					>
				</div>
			</div>
		{/if}
		{#if stale}
			<p class="note" role="alert">
				Your change is saved, but the page could not be read again.
				<button type="button" class="btn" onclick={() => void load(storyId, false)}>Try again</button>
			</p>
		{/if}
		<div class="columns">
			<div class="col">
				<AdminStoryForm
					bind:form
					{start}
					kept={story.kept}
					categories={view.categories}
					heading="DETAILS"
					submitLabel="Save details"
					scheduleHint={scheduleHint(story)}
					{busy}
					canSubmit={detailsDirty}
					{error}
					note="Panels are written by the checks and can’t be edited here."
					onSubmit={() => void save(story)}
					onCancel={() => fillFrom(story)}
				/>
				{#if saved && !detailsDirty}<p class="note" role="status">Saved.</p>{/if}
			</div>
			<div class="col">
				<EntryDesk
					api={adminStoryApi(story.id)}
					entries={view.timeline.entries}
					who={(id) => story.writers[id] ?? ''}
					bind:dirty={entryDirty}
					onChanged={() => load(storyId, false)}
				/>
			</div>
		</div>
	{/if}
</div>

<style>
	.top-buttons,
	.row-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.top-buttons {
		margin-left: auto;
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

	.chip {
		font-family: var(--font-mono);
		font-size: 0.65rem;
		letter-spacing: 0.04em;
		padding: 2px 6px;
		border: 1px solid;
		border-radius: 4px;
	}

	.chip.green {
		border-color: #2b6b50;
		color: #3fcf8e;
	}

	.chip.blue {
		border-color: #2b3d66;
		color: #8fb3ff;
	}

	.meta {
		margin: 0 0 0.9rem;
		font-size: 0.8125rem;
		color: #a6a6ad;
	}

	.columns {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 480px), 1fr));
		gap: 0 1rem;
		align-items: start;
	}

	.col {
		min-width: 0;
	}
</style>
