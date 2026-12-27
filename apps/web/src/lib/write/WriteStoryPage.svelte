<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { correctionLines, isTimeline, type Timeline, type TimelineEntry } from '$lib/dashboard/StoryTimeline.svelte';
	import { entryLabelChip } from '$lib/dashboard/entryLabels';
	import { isRemovedStub, type RemovedStub } from '$lib/dashboard/removal';
	import { signInHref } from '$lib/shell/signInReturn';
	import { STORIES_HREF } from '$lib/shell/shellNav';
	import EntryForm from './EntryForm.svelte';
	import StoryDetailsForm from './StoryDetailsForm.svelte';
	import { warnBeforeLeaving } from './unsaved.svelte';
	import {
		emptyEntryForm,
		entryFormFrom,
		entryPayload,
		entryProblem,
		errorText,
		isEntryFormDirty,
		isStoryFormDirty,
		storyPayload,
		type EntryForm as EntryFormState,
		type StoryForm,
		isDatedAhead,
		showsAt,
		storedMoment,
	} from './writeForm';
	import { loadWriter, storyHref } from './writeLoad';
	import './write.css';

	/**
	 * The writing screen of a private story at /shell/story/<id>/write (NEWS-343, YourStory
	 * artboard). Edit details and Remove story at the top, the NOW summary, "Add an entry"
	 * open above the timeline, and Correct and Remove on each entry. Entries are never
	 * rewritten: Correct adds a correcting entry, Remove asks for a reason on that row.
	 * Only the owner who wrote the story here reaches it; anyone else gets the server's answer.
	 * This is the one screen that lists entries dated ahead (NEWS-361): it asks with `?ahead=1`,
	 * and marks each with when it shows everywhere else. It writes no read place.
	 */
	const CLOCK_MS = 30_000;

	type Details = { title: string; status: StoryForm['status']; nowSummary: string | null; categoryIds: string[] };

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'no-writing' }
		| { kind: 'unavailable' }
		| { kind: 'refused'; text: string }
		| { kind: 'ready'; details: Details; timeline: Timeline; categories: { id: string; name: string }[] };

	type Entry = TimelineEntry & { corrects?: string | null; correctedBy?: string | null; removed?: { text: string } };

	let view = $state<View>({ kind: 'loading' });
	let entryForm = $state<EntryFormState>(emptyEntryForm(new Date()));
	let entryStart = $state<EntryFormState>(emptyEntryForm(new Date()));
	let correcting = $state<{ id: string; headline: string } | null>(null);
	let entryBusy = $state(false);
	let entryError = $state<string | null>(null);
	/** NEWS-361: the entry just saved. While it is dated ahead and not removed, a note says when it shows. */
	let saved = $state<{ id: unknown; at: string } | null>(null);
	/** Moves with a clock, so the "shows at" marks go once their time comes. */
	let nowMs = $state(Date.now());

	let editing = $state(false);
	let detailsForm = $state<StoryForm>({ title: '', status: 'developing', nowSummary: '', categoryIds: [] });
	let detailsStart = $state<StoryForm>({ title: '', status: 'developing', nowSummary: '', categoryIds: [] });
	let detailsBusy = $state(false);
	let detailsError = $state<string | null>(null);

	/** The entry asking for a reason, or 'story' for Remove story. */
	let removing = $state<string | null>(null);
	let reason = $state('');
	let removeBusy = $state(false);
	let removeError = $state<string | null>(null);
	let leaving = false;

	const storyId = $derived(typeof page.params.id === 'string' ? page.params.id : '');
	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	warnBeforeLeaving(
		() =>
			!leaving &&
			(isEntryFormDirty(entryForm, entryStart) ||
				(editing && isStoryFormDirty(detailsForm, detailsStart)) ||
				(removing !== null && reason.trim() !== '')),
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
		nowMs = Date.now();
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

	function freshEntryForm(): void {
		const fresh = emptyEntryForm(new Date());
		entryForm = fresh;
		entryStart = { ...fresh, sources: fresh.sources.map((row) => ({ ...row })) };
		correcting = null;
		entryError = null;
	}

	async function addEntry(): Promise<void> {
		const problem = entryProblem(entryForm, new Date(), correcting ? entryStart : undefined);
		if (problem !== null) {
			entryError = problem;
			return;
		}
		entryBusy = true;
		entryError = null;
		saved = null;
		const at = storedMoment(entryForm);
		try {
			const response = await fetch(apiUrl(`/api/my-stories/${encodeURIComponent(storyId)}/entries`), {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(entryPayload(entryForm)),
			});
			if (!response.ok) {
				entryError = await errorText(response, entryForm.artifacts);
				return;
			}
			const answer: unknown = await response.json().catch(() => null);
			freshEntryForm();
			await load(storyId);
			saved = { id: (answer as { id?: unknown } | null)?.id, at };
		} catch {
			entryError = 'Saving failed. Try again.';
		} finally {
			entryBusy = false;
		}
	}

	async function startCorrect(entry: Entry): Promise<void> {
		// Correct replaces the form: ask first when something is typed there.
		if (isEntryFormDirty(entryForm, entryStart) && !window.confirm('Replace what you typed in the entry form?')) return;
		const filled = entryFormFrom(entry, new Date());
		entryForm = filled;
		entryStart = { ...filled, sources: filled.sources.map((row) => ({ ...row })) };
		correcting = { id: entry.id, headline: entry.headline };
		entryError = null;
		await tick();
		const form = document.querySelector('[data-entry-form]');
		if (form instanceof HTMLElement && typeof form.scrollIntoView === 'function') form.scrollIntoView({ block: 'start' });
	}

	function startEdit(details: Details): void {
		detailsForm = formOf(details);
		detailsStart = formOf(details);
		detailsError = null;
		editing = true;
		removing = null;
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

	function askReason(target: string): void {
		if (target === 'story' && editing && isStoryFormDirty(detailsForm, detailsStart)) {
			if (!window.confirm('Drop the details you were editing?')) return;
		}
		removing = target;
		reason = '';
		removeError = null;
		if (target === 'story') editing = false;
	}

	async function confirmRemove(): Promise<void> {
		const target = removing;
		if (target === null) return;
		if (reason.trim() === '') {
			removeError = 'Give a reason.';
			return;
		}
		removeBusy = true;
		removeError = null;
		const base = apiUrl(`/api/my-stories/${encodeURIComponent(storyId)}`);
		const path = target === 'story' ? `${base}/remove` : `${base}/entries/${encodeURIComponent(target)}/remove`;
		try {
			const response = await fetch(path, {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ reason: reason.trim() }),
			});
			if (!response.ok) {
				removeError = await errorText(response);
				return;
			}
			removing = null;
			reason = '';
			if (target === 'story') {
				leaving = true;
				await goto(STORIES_HREF);
				return;
			}
			if (saved?.id === target) saved = null;
			await load(storyId);
		} catch {
			removeError = 'Saving failed. Try again.';
		} finally {
			removeBusy = false;
		}
	}

	function when(entry: Entry): string {
		const at = new Date(entry.occurredAt);
		if (entry.precision === 'day') {
			return new Date(`${entry.occurredAt.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
				weekday: 'short',
				month: 'short',
				day: 'numeric',
			});
		}
		const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
		const today = new Date();
		if (at.toDateString() === today.toDateString()) return time;
		const sameYear = at.getFullYear() === today.getFullYear();
		const day = at.toLocaleDateString(undefined, sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
		return `${day} ${time}`;
	}

	$effect(() => {
		const id = storyId;
		view = { kind: 'loading' };
		void load(id);
	});

	onMount(() => {
		freshEntryForm();
		const tickClock = (): void => {
			nowMs = Date.now();
		};
		const clock = setInterval(tickClock, CLOCK_MS);
		document.addEventListener('visibilitychange', tickClock);
		return () => {
			clearInterval(clock);
			document.removeEventListener('visibilitychange', tickClock);
		};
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
			{@const entries = view.timeline.entries as (Entry | RemovedStub)[]}
			<div class="title-line">
				<h1>{view.details.title}</h1>
				<span class="private-chip">PRIVATE</span>
				<span class="private-note">Only you and the admin can see this.</span>
				<div class="top-buttons">
					<a class="btn link-btn" href={storyHref(storyId)}>Story page</a>
					<button type="button" class="btn" onclick={() => view.kind === 'ready' && startEdit(view.details)}>Edit details</button>
					<button type="button" class="btn" onclick={() => askReason('story')}>Remove story</button>
				</div>
			</div>

			{#if removing === 'story'}
				<div class="box reason-box" data-remove-story>
					<label class="field write-field">
						<span>REASON · REQUIRED</span>
						<input type="text" bind:value={reason} placeholder="Why is this story being removed?" maxlength="500" />
					</label>
					{#if removeError !== null}<p class="write-error" role="alert">{removeError}</p>{/if}
					<div class="row-buttons">
						<button type="button" class="btn" disabled={removeBusy} onclick={() => void confirmRemove()}>Remove story</button>
						<button type="button" class="btn" onclick={() => (removing = null)}>Keep it</button>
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

			<EntryForm
				bind:form={entryForm}
				correcting={correcting?.headline ?? null}
				busy={entryBusy}
				error={entryError}
				onSubmit={() => void addEntry()}
				onCancel={correcting !== null ? freshEntryForm : null}
			/>
			{#if saved !== null && isDatedAhead(saved.at, nowMs)}
				<p class="note ahead-note" role="status">
					Saved. It is dated ahead: it is listed below and shows at {showsAt(saved.at, { now: new Date(nowMs) })}.
				</p>
			{/if}

			<div class="box timeline" data-write-timeline>
				<p class="box-head">
					<span>TIMELINE · NEWEST FIRST</span>
					<span class="hint">Entries are corrected or removed, never rewritten</span>
				</p>
				{#if entries.length === 0}
					<p class="note empty">No entries yet.</p>
				{/if}
				{#each entries as item (item.id)}
					{#if isRemovedStub(item) || item.removed !== undefined}
						<article class="entry removed" data-entry-id={item.id}>
							<p class="removal">{isRemovedStub(item) ? item.text : item.removed?.text}</p>
						</article>
					{:else}
						{@const chip = entryLabelChip(item.label)}
						<article class="entry" data-entry-id={item.id}>
							<div class="chip-col"><span class="chip" data-tone={chip.tone}>{chip.text}</span></div>
							<div class="main">
								<h3>{item.headline}</h3>
								{#if item.body !== null}<p class="body">{item.body}</p>{/if}
								{#each correctionLines(item, entries) as line (line)}
									<p class="corr">{line}</p>
								{/each}
								{#if isDatedAhead(item.occurredAt, nowMs)}
									<p class="corr">shows at {showsAt(item.occurredAt, { now: new Date(nowMs) })}</p>
								{/if}
								{#if removing === item.id}
									<div class="reason-row">
										<label class="field write-field">
											<span>REASON · REQUIRED</span>
											<input type="text" bind:value={reason} placeholder="Why is this being removed?" maxlength="500" />
										</label>
										{#if removeError !== null}<p class="write-error" role="alert">{removeError}</p>{/if}
										<div class="row-buttons">
											<button type="button" class="btn" disabled={removeBusy} onclick={() => void confirmRemove()}>Remove entry</button>
											<button type="button" class="btn" onclick={() => (removing = null)}>Keep it</button>
										</div>
									</div>
								{:else}
									<div class="row-buttons">
										{#if !item.corrects && !item.correctedBy}
											<button type="button" class="btn" onclick={() => void startCorrect(item)}>Correct</button>
										{/if}
										<button type="button" class="btn" onclick={() => askReason(item.id)}>Remove</button>
									</div>
								{/if}
							</div>
							<div class="when"><div>{when(item)}</div><div class="who">your entry</div></div>
						</article>
					{/if}
				{/each}
			</div>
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

	.timeline,
	.reason-box {
		max-width: 960px;
	}

	.hint {
		letter-spacing: 0;
	}

	.entry {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1.1rem;
		border-top: 1px solid #242428;
		padding: 0.8rem 0.25rem;
	}

	.chip-col {
		width: 9.5rem;
		flex: none;
	}

	.chip {
		display: inline-block;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.04em;
		padding: 0.2rem 0.45rem;
		border: 1px solid #38383e;
		border-radius: 5px;
		color: #a6a6ad;
	}

	.chip[data-tone='green'] {
		border-color: #1f5c43;
		color: #3fcf8e;
	}

	.chip[data-tone='amber'] {
		border-color: #5a4420;
		color: #e5a53d;
	}

	.main {
		flex: 1 1 18rem;
		min-width: 0;
	}

	h3 {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.body {
		margin: 0.2rem 0 0;
		font-size: 0.875rem;
		color: #a6a6ad;
		overflow-wrap: anywhere;
	}

	.corr {
		margin: 0.3rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8fb3ff;
		overflow-wrap: anywhere;
	}

	.row-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding-top: 0.55rem;
	}

	.reason-row {
		margin-top: 0.6rem;
		border-left: 2px solid #e5a53d;
		padding-left: 0.75rem;
	}

	.when {
		margin-left: auto;
		text-align: right;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.who {
		color: #8b8b92;
		padding-top: 0.3rem;
	}

	.removal {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b92;
		overflow-wrap: anywhere;
	}

	.empty {
		margin: 0;
	}

	/* NEWS-344 (PhoneWrite): the label and time on top, then the headline at full width. */
	@media (max-width: 39.99rem) {
		.entry:not(.removed) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: center;
		}

		.entry:not(.removed) .chip-col {
			width: auto;
			grid-row: 1;
		}

		.entry:not(.removed) .when {
			grid-row: 1;
			grid-column: 2;
			text-align: right;
		}

		.entry:not(.removed) .main {
			grid-column: 1 / -1;
		}
	}
</style>
