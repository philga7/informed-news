<script lang="ts">
	import { onMount } from 'svelte';
	import { LABEL_OPTIONS, type EntryForm } from './writeForm';

	/**
	 * Add an entry (NEWS-343, YourStory artboard). Date, label and headline are required;
	 * time may be empty (a day-only entry). The optional fields sit in one block, which
	 * the phone layout (NEWS-344) can fold as PhoneWrite draws. Correct reuses this form,
	 * filled from the old entry, and says which entry it corrects.
	 */
	let {
		form = $bindable(),
		correcting = null,
		busy = false,
		error = null,
		onSubmit,
		onCancel = null,
	}: {
		form: EntryForm;
		/** The headline of the entry being corrected, or null for a new entry. */
		correcting?: string | null;
		busy?: boolean;
		error?: string | null;
		onSubmit: () => void;
		onCancel?: (() => void) | null;
	} = $props();

	/**
	 * NEWS-344 (PhoneWrite): on a phone the optional fields fold under "More". Wide screens
	 * show them open, and a correction opens them so its filled-in values are in view.
	 */
	let folded = $state(false);
	onMount(() => {
		folded = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 39.99rem)').matches;
	});

	function addSource(): void {
		form.sources = [...form.sources, { url: '', label: '' }];
	}

	function leaveOut(id: string): void {
		form.artifacts = form.artifacts.filter((artifact) => artifact.id !== id);
	}

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy) return;
		onSubmit();
	}
</script>

<form class="box write-form entry-form" class:correcting={correcting !== null} onsubmit={submit} data-entry-form>
	<p class="box-head">
		<span>{correcting === null ? 'ADD AN ENTRY' : 'CORRECT AN ENTRY'}</span>
		<span class="hint">Date and time start at now</span>
	</p>
	{#if correcting !== null}
		<p class="correcting-line" data-correcting>Correcting: {correcting}</p>
	{/if}
	<div class="row">
		<label class="field write-field date">
			<span>DATE · REQUIRED</span>
			<input type="date" bind:value={form.date} required />
		</label>
		<label class="field write-field time">
			<span>TIME</span>
			<input type="time" bind:value={form.time} />
			<small>Leave empty for day only</small>
		</label>
		<label class="field write-field label">
			<span>LABEL · REQUIRED</span>
			<select bind:value={form.label}>
				{#each LABEL_OPTIONS as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
		</label>
	</div>
	<label class="field write-field">
		<span>HEADLINE · REQUIRED</span>
		<input type="text" bind:value={form.headline} placeholder="What happened, in one line" maxlength="200" />
	</label>
	<label class="field write-field">
		<span>DETAILS</span>
		<textarea rows="3" bind:value={form.body} placeholder="Optional"></textarea>
	</label>
	<details class="more-fold" open={!folded || correcting !== null}>
		<summary>More: what changed, tags, sources</summary>
	<div class="more" data-entry-more>
		<div class="row">
			<label class="field write-field wide">
				<span>WHAT CHANGED</span>
				<textarea rows="2" bind:value={form.changes} placeholder="One short bullet per line"></textarea>
			</label>
			<label class="field write-field">
				<span>TAGS</span>
				<input type="text" bind:value={form.tags} placeholder="comma separated" />
			</label>
		</div>
		{#if form.artifacts.length > 0}
			<div class="field write-field artifacts">
				<span id="carried-artifacts">ARTIFACTS</span>
				<ul aria-labelledby="carried-artifacts">
					{#each form.artifacts as artifact (artifact.id)}
						<li>
							<span class="artifact-title">{artifact.title}</span>
							<button type="button" class="btn" aria-label="Remove {artifact.title}" onclick={() => leaveOut(artifact.id)}>Remove</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
		{#each form.sources as source, i (i)}
			<div class="row">
				<label class="field write-field wide">
					<span>SOURCE LINK</span>
					<input type="url" bind:value={source.url} placeholder="https://" />
				</label>
				<label class="field write-field">
					<span>OUTLET OR LABEL</span>
					<input type="text" bind:value={source.label} />
				</label>
			</div>
		{/each}
	</div>
	</details>
	{#if error !== null}
		<p class="write-error" role="alert">{error}</p>
	{/if}
	<div class="buttons">
		<button type="button" class="btn" onclick={addSource}>Add another source</button>
		<button type="submit" class="btn primary" disabled={busy}>
			{correcting === null ? 'Add entry' : 'Add correction'}
		</button>
		{#if onCancel !== null}
			<button type="button" class="btn" onclick={onCancel}>Cancel</button>
		{/if}
	</div>
</form>

<style>
	.entry-form {
		max-width: 960px;
	}

	.more-fold > summary {
		display: none;
	}

	/* Closed on any width (a phone turned to landscape), the row stays to open it again. */
	.more-fold:not([open]) > summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #8b8b92;
		cursor: pointer;
	}

	.more-fold:not([open]) > summary::after {
		content: ' ▾';
		margin-left: 0.35rem;
	}

	@media (max-width: 39.99rem) {
		.more-fold > summary {
			display: flex;
			align-items: center;
			min-height: 44px;
			font-family: var(--font-mono);
			font-size: 0.7rem;
			letter-spacing: 0.06em;
			text-transform: uppercase;
			color: #8b8b92;
			cursor: pointer;
		}

		.more-fold[open] > summary::after {
			content: ' ▴';
			margin-left: 0.35rem;
		}
	}

	.entry-form.correcting {
		border-left: 2px solid #8fb3ff;
	}

	.hint {
		letter-spacing: 0;
	}

	.correcting-line {
		margin: 0 0 0.5rem;
		font-size: 0.875rem;
		color: #8fb3ff;
		overflow-wrap: anywhere;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0 0.75rem;
	}

	.row > .write-field {
		flex: 1 1 13rem;
		min-width: 0;
	}

	.row > .wide {
		flex: 1 1 20rem;
	}

	.row > .time {
		flex: 1 1 8rem;
	}

	small {
		display: block;
		margin-top: 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b92;
	}

	.artifacts ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.artifacts li {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding-top: 0.35rem;
	}

	.artifact-title {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.artifacts li .btn {
		flex: none;
		min-height: 44px;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
</style>
