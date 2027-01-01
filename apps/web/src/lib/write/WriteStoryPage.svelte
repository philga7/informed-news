<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { isTimeline, type Timeline } from '$lib/dashboard/StoryTimeline.svelte';
	import { signInHref } from '$lib/shell/signInReturn';
	import { STORIES_HREF } from '$lib/shell/shellNav';
	import EntryDesk from './EntryDesk.svelte';
	import StoryDetailsForm from './StoryDetailsForm.svelte';
	import { warnBeforeLeaving } from './unsaved.svelte';
	import { errorText, isStoryFormDirty, storyPayload, type StoryForm } from './writeForm';
	import { loadWriter, storyHref } from './writeLoad';
	import './write.css';

	/**
	 * The writing screen of a private story at /shell/story/<id>/write (NEWS-343, YourStory
	 * artboard). Edit details and Remove story at the top, the NOW summary, "Add an entry"
	 * open above the timeline, and Correct and Remove on each entry. Entries are never
	 * rewritten: Correct adds a correcting entry, Remove asks for a reason on that row.
	 * Only the owner who wrote the story here reaches it; anyone else gets the server's answer.
	 * It lists entries dated ahead too (NEWS-361): it asks with `?ahead=1`, and EntryDesk marks
	 * each with when it shows everywhere else. It writes no read place.
	 */
	type Details = { title: string; status: StoryForm['status']; nowSummary: string | null; categoryIds: string[] };

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'no-writing' }
		| { kind: 'unavailable' }
		| { kind: 'refused'; text: string }
		| { kind: 'ready'; details: Details; timeline: Timeline; categories: { id: string; name: string }[] };

	let view = $state<View>({ kind: 'loading' });
	let entryDirty = $state(false);

	let editing = $state(false);
	let detailsForm = $state<StoryForm>({ title: '', status: 'developing', nowSummary: '', categoryIds: [] });
	let detailsStart = $state<StoryForm>({ title: '', status: 'developing', nowSummary: '', categoryIds: [] });
	let detailsBusy = $state(false);
	let detailsError = $state<string | null>(null);

	/** True while Remove story asks for a reason. */
	let removing = $state(false);
	let reason = $state('');
	let removeBusy = $state(false);
	let removeError = $state<string | null>(null);
	let leaving = false;

	const storyId = $derived(typeof page.params.id === 'string' ? page.params.id : '');
	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	warnBeforeLeaving(
		() =>
			!leaving &&
			(entryDirty ||
				(editing && isStoryFormDirty(detailsForm, detailsStart)) ||
				(removing && reason.trim() !== '')),
	);

	function formOf(details: Details): StoryForm {
		return {
			title: details.title,
			status: details.status,
			nowSummary: details.nowSummary ?? '',
			categoryIds: [...details.categoryIds],
		};
	}

	function isDetails(value: unknown): value is { ok: true; story: Details } {
		if (typeof value !== 'object' || value === null) return false;
		const story = (value as { story?: unknown }).story;
		return (
			typeof story === 'object' &&
			story !== null &&
			typeof (story as Details).title === 'string' &&
			typeof (story as Details).status === 'string' &&
			Array.isArray((story as Details).categoryIds)
		);
	}

	/** Counts the loads: a slow answer never replaces a later one. */
	let loads = 0;

	async function load(id: string): Promise<void> {
		const turn = ++loads;
		const next = await read(id);
		if (turn !== loads) return;
		view = next;
	}

	async function read(id: string): Promise<typeof view> {
		const writer = await loadWriter();
		if (writer.kind !== 'ready') {
			return writer.kind === 'loading' ? { kind: 'unavailable' } : writer;
		}
		try {
			const [detailsRes, timelineRes] = await Promise.all([
				fetch(apiUrl(`/api/my-stories/${encodeURIComponent(id)}`), { credentials: 'include', cache: 'no-store' }),
				fetch(apiUrl(`/api/stories/${encodeURIComponent(id)}/timeline?ahead=1`), { credentials: 'include', cache: 'no-store' }),
			]);
			if (detailsRes.status === 401) {
				return { kind: 'signed-out' };
			}
			if (!detailsRes.ok) {
				return { kind: 'refused', text: await errorText(detailsRes) };
			}
			const details: unknown = await detailsRes.json().catch(() => null);
			const timeline: unknown = await timelineRes.json().catch(() => null);
			if (!isDetails(details) || !timelineRes.ok || !isTimeline(timeline)) {
				return { kind: 'unavailable' };
			}
			return { kind: 'ready', details: details.story, timeline, categories: writer.categories };
		} catch {
			return { kind: 'unavailable' };
		}
	}

	function startEdit(details: Details): void {
		detailsForm = formOf(details);
		detailsStart = formOf(details);
		detailsError = null;
		editing = true;
		removing = false;
	}

	async function saveDetails(): Promise<void> {
		detailsBusy = true;
		detailsError = null;
		try {
			const response = await fetch(apiUrl(`/api/my-stories/${encodeURIComponent(storyId)}`), {
				method: 'PUT',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(storyPayload(detailsForm)),
			});
			if (!response.ok) {
				detailsError = await errorText(response);
				return;
			}
			editing = false;
			await load(storyId);
		} catch {
			detailsError = 'Saving failed. Try again.';
		} finally {
			detailsBusy = false;
		}
	}

	function askReason(): void {
		if (editing && isStoryFormDirty(detailsForm, detailsStart) && !window.confirm('Drop the details you were editing?')) return;
		removing = true;
		reason = '';
		removeError = null;
		editing = false;
	}

	async function confirmRemove(): Promise<void> {
		if (reason.trim() === '') {
			removeError = 'Give a reason.';
			return;
		}
		removeBusy = true;
		removeError = null;
		try {
			const response = await fetch(apiUrl(`/api/my-stories/${encodeURIComponent(storyId)}/remove`), {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ reason: reason.trim() }),
			});
			if (!response.ok) {
				removeError = await errorText(response);
				return;
			}
			leaving = true;
			await goto(STORIES_HREF);
		} catch {
			removeError = 'Saving failed. Try again.';
		} finally {
			removeBusy = false;
		}
	}

	$effect(() => {
		const id = storyId;
		view = { kind: 'loading' };
		void load(id);
	});
</script>

<svelte:head>
	<title>{view.kind === 'ready' ? `Write · ${view.details.title}` : 'Write · Informed News'}</title>
</svelte:head>

<ShellFrame current="stories">
	<div class="write-page">
		{#if view.kind === 'loading'}
			<p class="note">Loading…</p>
		{:else if view.kind === 'signed-out'}
			<p class="note"><a href={signIn}>Sign in to write</a></p>
		{:else if view.kind === 'no-writing'}
			<p class="note" data-no-writing>Writing a private story needs an email sign-in. <a href={signIn}>Sign in with your email</a></p>
		{:else if view.kind === 'unavailable'}
			<p class="note">data unavailable</p>
		{:else if view.kind === 'refused'}
			<p class="note" data-refused>{view.text}</p>
			<p class="back"><a href={STORIES_HREF}>← Stories</a></p>
		{:else}
			<div class="title-line">
				<h1>{view.details.title}</h1>
				<span class="private-chip">PRIVATE</span>
				<span class="private-note">Only you and the admin can see this.</span>
				<div class="top-buttons">
					<a class="btn link-btn" href={storyHref(storyId)}>Story page</a>
					<button type="button" class="btn" onclick={() => view.kind === 'ready' && startEdit(view.details)}>Edit details</button>
					<button type="button" class="btn" onclick={() => askReason()}>Remove story</button>
				</div>
			</div>

			{#if removing}
				<div class="box reason-box" data-remove-story>
					<label class="field write-field">
						<span>REASON · REQUIRED</span>
						<input type="text" bind:value={reason} placeholder="Why is this story being removed?" maxlength="500" />
					</label>
					{#if removeError !== null}<p class="write-error" role="alert">{removeError}</p>{/if}
					<div class="row-buttons">
						<button type="button" class="btn" disabled={removeBusy} onclick={() => void confirmRemove()}>Remove story</button>
						<button type="button" class="btn" onclick={() => (removing = false)}>Keep it</button>
					</div>
				</div>
			{/if}

			{#if editing}
				<StoryDetailsForm
					bind:form={detailsForm}
					categories={view.categories}
					submitLabel="Save details"
					busy={detailsBusy}
					error={detailsError}
					onSubmit={() => void saveDetails()}
					onCancel={() => (editing = false)}
				/>
			{:else if view.details.nowSummary !== null}
				<div class="box now"><span class="now-label">NOW</span> {view.details.nowSummary}</div>
			{/if}

			<EntryDesk
				api={apiUrl(`/api/my-stories/${encodeURIComponent(storyId)}`)}
				entries={view.timeline.entries}
				who={() => 'your entry'}
				bind:dirty={entryDirty}
				onChanged={() => load(storyId)}
			/>
		{/if}
	</div>
</ShellFrame>

<style>
	.top-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-left: auto;
	}

	.link-btn {
		display: inline-flex;
		align-items: center;
		text-decoration: none;
	}

	.now {
		max-width: 960px;
		font-size: 0.875rem;
		color: #a6a6ad;
	}

	.now-label {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b92;
	}

	.reason-box {
		max-width: 960px;
	}
</style>
