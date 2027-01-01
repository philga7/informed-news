<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { correctionLines, type TimelineEntry } from '$lib/dashboard/StoryTimeline.svelte';
	import { entryLabelChip } from '$lib/dashboard/entryLabels';
	import { isRemovedStub, type RemovedStub } from '$lib/dashboard/removal';
	import EntryForm from './EntryForm.svelte';
	import {
		emptyEntryForm,
		entryFormFrom,
		entryPayload,
		entryProblem,
		errorText,
		isDatedAhead,
		isEntryFormDirty,
		showsAt,
		storedMoment,
		type EntryForm as EntryFormState,
	} from './writeForm';

	/**
	 * "Add an entry" above the timeline, with Correct and Remove on each entry (NEWS-343). Entries
	 * are never rewritten: Correct adds a correcting entry, Remove asks for a reason on that row.
	 * Entries dated ahead are listed and marked with when they show everywhere else (NEWS-361).
	 * The writing screen of a private story and the admin's Edit page (NEWS-522) both use it.
	 */
	let {
		api,
		entries: items,
		who,
		dirty = $bindable(false),
		onChanged,
	}: {
		/** The story's address from apiUrl, such as /api/my-stories/<id>: entries go under it. */
		api: string;
		entries: readonly (TimelineEntry | RemovedStub)[];
		/** Who wrote an entry, for its row. */
		who: (id: string) => string;
		/** True while something typed here is not saved. */
		dirty?: boolean;
		/** Reads the story again after a change. */
		onChanged: () => Promise<void>;
	} = $props();

	const CLOCK_MS = 30_000;

	type Entry = TimelineEntry & { corrects?: string | null; correctedBy?: string | null; removed?: { text: string } };
	const entries = $derived(items as (Entry | RemovedStub)[]);

	let entryForm = $state<EntryFormState>(emptyEntryForm(new Date()));
	let entryStart = $state<EntryFormState>(emptyEntryForm(new Date()));
	let correcting = $state<{ id: string; headline: string } | null>(null);
	let entryBusy = $state(false);
	let entryError = $state<string | null>(null);
	/** NEWS-361: the entry just saved. While it is dated ahead and not removed, a note says when it shows. */
	let saved = $state<{ id: unknown; at: string } | null>(null);
	/** Moves with a clock, so the "shows at" marks go once their time comes. */
	let nowMs = $state(Date.now());

	/** The entry asking for a reason. */
	let removing = $state<string | null>(null);
	let reason = $state('');
	let removeBusy = $state(false);
	let removeError = $state<string | null>(null);

	$effect(() => {
		dirty = isEntryFormDirty(entryForm, entryStart) || (removing !== null && reason.trim() !== '');
	});

	async function reload(): Promise<void> {
		await onChanged();
		nowMs = Date.now();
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
			const response = await fetch(`${api}/entries`, {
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
			await reload();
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

	function askReason(id: string): void {
		removing = id;
		reason = '';
		removeError = null;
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
		try {
			const response = await fetch(`${api}/entries/${encodeURIComponent(target)}/remove`, {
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
			if (saved?.id === target) saved = null;
			await reload();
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
				<div class="when"><div>{when(item)}</div><div class="who">{who(item.id)}</div></div>
			</article>
		{/if}
	{/each}
</div>

<style>
	.timeline {
		max-width: 960px;
		container-type: inline-size;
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

	/* NEWS-344 (PhoneWrite): the label and time on top, then the headline at full width. By the
	   box's own width, since the admin's Edit page (NEWS-522) shows it in half a page. */
	@container (max-width: 39.99rem) {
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
