<script lang="ts">
	import { STORY_STATUSES, type StoryForm } from './writeForm';

	/**
	 * The story details form (NEWS-343, NewStory artboard): title and status required,
	 * summary and categories optional. New story and Edit details both use it.
	 */
	let {
		form = $bindable(),
		categories,
		submitLabel,
		busy = false,
		error = null,
		onSubmit,
		onCancel,
	}: {
		form: StoryForm;
		categories: readonly { id: string; name: string }[];
		submitLabel: string;
		busy?: boolean;
		error?: string | null;
		onSubmit: () => void;
		onCancel: () => void;
	} = $props();

	const missing = $derived(form.title.trim() === '');

	function toggle(id: string): void {
		form.categoryIds = form.categoryIds.includes(id)
			? form.categoryIds.filter((value) => value !== id)
			: [...form.categoryIds, id];
	}

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (missing || busy) return;
		onSubmit();
	}
</script>

<form class="box write-form" onsubmit={submit} data-story-form>
	<p class="box-head">STORY</p>
	<label class="field write-field">
		<span>TITLE · REQUIRED</span>
		<input type="text" bind:value={form.title} placeholder="What are you following?" maxlength="300" required />
	</label>
	<label class="field write-field narrow">
		<span>STATUS · REQUIRED</span>
		<select bind:value={form.status}>
			{#if form.status === 'closed'}
				<!-- NEWS-404: only an agent or the operator closes a story; the form keeps it closed. -->
				<option value="closed" disabled>Closed</option>
			{/if}
			{#each STORY_STATUSES as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
	</label>
	<label class="field write-field">
		<span>CURRENT SUMMARY</span>
		<textarea rows="3" bind:value={form.nowSummary} placeholder="Where things stand now"></textarea>
	</label>
	{#if categories.length > 0}
		<div class="cats" role="group" aria-label="Categories">
			<span class="cats-label" aria-hidden="true">CATEGORIES</span>
			<div class="cat-row">
				{#each categories as category (category.id)}
					<button
						type="button"
						class="cat"
						aria-pressed={form.categoryIds.includes(category.id) ? 'true' : 'false'}
						onclick={() => toggle(category.id)}
					>
						{category.name}
					</button>
				{/each}
			</div>
		</div>
	{/if}
	{#if error !== null}
		<p class="write-error" role="alert">{error}</p>
	{/if}
	<div class="buttons">
		<button type="submit" class="btn primary" disabled={missing || busy}>{submitLabel}</button>
		<button type="button" class="btn" onclick={onCancel}>Cancel</button>
	</div>
</form>

<style>
	.write-form {
		max-width: 760px;
	}

	.cats {
		margin: 0.75rem 0;
	}

	.cats-label {
		display: block;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.06em;
		color: #8b8b92;
		padding-bottom: 0.4rem;
	}

	.cat-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.cat {
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		min-height: 2rem;
		padding: 0 0.75rem;
		border-radius: 999px;
		border: 1px solid #2e2e33;
		background: transparent;
		color: #a6a6ad;
		cursor: pointer;
	}

	.cat[aria-pressed='true'] {
		border-color: #8fb3ff;
		background: #151b2b;
		color: #ededed;
	}

	.buttons {
		display: flex;
		gap: 0.5rem;
		border-top: 1px solid #242428;
		padding-top: 0.75rem;
		margin-top: 0.5rem;
	}
</style>
