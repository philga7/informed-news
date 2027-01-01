<script lang="ts">
	import { STORY_STATUSES } from '$lib/write/writeForm';
	import { CUSTOM, NO_CHECKS, SCHEDULES, type AdminStoryForm, type KeptField } from './storyEditClient';

	/**
	 * The admin's story form (NEWS-522, the NewStory and EditStory drawings): title, status, check
	 * schedule, NOW summary, categories and watch instructions, and for a new story the larger story
	 * it is part of. With `start` (the Edit page) each field says whether the checks can change it.
	 */
	let {
		form = $bindable(),
		start = null,
		kept = [],
		categories,
		hubs = null,
		scheduleHint = null,
		heading,
		submitLabel,
		busy = false,
		canSubmit = true,
		error = null,
		note = null,
		onSubmit,
		onCancel,
	}: {
		form: AdminStoryForm;
		/** The form as it was filled, on the Edit page. */
		start?: AdminStoryForm | null;
		kept?: readonly KeptField[];
		categories: readonly { id: string; name: string }[];
		/** The stories a new one can be part of; null leaves the field out. */
		hubs?: readonly { id: string; title: string }[] | null;
		scheduleHint?: string | null;
		heading: string;
		submitLabel: string;
		busy?: boolean;
		canSubmit?: boolean;
		error?: string | null;
		note?: string | null;
		onSubmit: () => void;
		onCancel: () => void;
	} = $props();

	const uid = $props.id();
	/** Categories shown before "+ N more"; a chosen one always shows. */
	const SHORT = 6;
	let allCategories = $state(false);
	const shown = $derived(
		allCategories ? categories : categories.filter((category, i) => i < SHORT || form.categoryIds.includes(category.id)),
	);
	const closed = $derived(start?.status === 'closed');

	function toggle(id: string): void {
		form.categoryIds = form.categoryIds.includes(id)
			? form.categoryIds.filter((value) => value !== id)
			: [...form.categoryIds, id];
	}

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy || !canSubmit) return;
		onSubmit();
	}
</script>

{#snippet keptTag(field: KeptField)}
	{#if start !== null}
		{#if kept.includes(field)}
			<span class="tag green" data-kept={field}>KEPT: BOTS CAN’T CHANGE IT</span>
		{:else}
			<span class="tag" data-kept={field}>KEPT ONCE YOU CHANGE IT</span>
		{/if}
	{/if}
{/snippet}

{#snippet mayChange()}
	{#if start !== null && !closed}<span class="tag amber">NEXT CHECK MAY CHANGE IT</span>{/if}
{/snippet}

<form class="box story-form" onsubmit={submit} data-admin-story-form>
	<h2 class="box-head">{heading}</h2>
	<!-- Off while it saves: what is typed then would be replaced by the saved details. -->
	<fieldset disabled={busy}>
	<div class="row">
		<span class="label-line"><label for="{uid}-title">TITLE · REQUIRED</label>{@render keptTag('title')}</span>
		<input id="{uid}-title" type="text" maxlength="300" autocomplete="off" placeholder="What is this story about?" bind:value={form.title} />
	</div>
	<div class="pair">
		<div class="row">
			<span class="label-line"><label for="{uid}-status">STATUS · REQUIRED</label>{@render mayChange()}</span>
			<select id="{uid}-status" bind:value={form.status} disabled={closed}>
				{#if closed}<option value="closed">Closed</option>{/if}
				{#each STORY_STATUSES as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
		</div>
		<div class="row">
			<span class="label-line"><label for="{uid}-schedule">CHECK SCHEDULE</label>{@render keptTag('cadence')}</span>
			<select id="{uid}-schedule" bind:value={form.schedule}>
				{#each SCHEDULES as schedule (schedule)}
					<option value={schedule}>{schedule}</option>
				{/each}
				<option value={CUSTOM}>Custom…</option>
				<option value={NO_CHECKS}>No checks</option>
			</select>
			{#if form.schedule === CUSTOM}
				<input
					type="text"
					maxlength="200"
					autocomplete="off"
					aria-label="Custom schedule"
					placeholder="Tuesdays and Fridays, 8 AM"
					bind:value={form.custom}
				/>
				<small>Days and times, or “Every 6 hours”. Times are Eastern.</small>
			{/if}
			{#if scheduleHint !== null}<small data-schedule-hint>{scheduleHint}</small>{/if}
		</div>
	</div>
	<div class="row">
		<span class="label-line"><label for="{uid}-now">NOW SUMMARY</label>{@render mayChange()}</span>
		<textarea
			id="{uid}-now"
			rows="4"
			placeholder="Optional. Left empty, a check writes it once there is something new."
			bind:value={form.nowSummary}
		></textarea>
	</div>
	{#if categories.length > 0}
		<div class="row" role="group" aria-label="Categories">
			<span class="label-line"><span class="lbl" aria-hidden="true">CATEGORIES</span>{@render keptTag('categories')}</span>
			<div class="cats">
				{#each shown as category (category.id)}
					<button
						type="button"
						class="cat"
						aria-pressed={form.categoryIds.includes(category.id) ? 'true' : 'false'}
						onclick={() => toggle(category.id)}>{category.name}</button
					>
				{/each}
				{#if shown.length < categories.length}
					<button type="button" class="cat" onclick={() => (allCategories = true)}>+ {categories.length - shown.length} more</button>
				{/if}
			</div>
		</div>
	{/if}
	<div class="row">
		<span class="label-line"><label for="{uid}-watch">WATCH INSTRUCTIONS</label><span class="tag blue">ONLY YOU SEE THIS</span></span>
		<textarea id="{uid}-watch" rows="3" maxlength="2000" bind:value={form.watchInstructions}></textarea>
		<small>Claude reads this at every check. Story Desk doesn’t.</small>
	</div>
	{#if hubs !== null}
		<div class="row">
			<span class="label-line"><label for="{uid}-hub">PART OF A LARGER STORY</label></span>
			<select id="{uid}-hub" bind:value={form.hubId}>
				<option value="">No, it stands alone</option>
				{#each hubs as hub (hub.id)}
					<option value={hub.id}>{hub.title}</option>
				{/each}
			</select>
			<small>Can’t be changed later.</small>
		</div>
	{/if}
	</fieldset>
	{#if error !== null}<p class="write-error" role="alert">{error}</p>{/if}
	<div class="buttons">
		<button type="submit" class="btn primary" disabled={busy || !canSubmit}>{submitLabel}</button>
		<button type="button" class="btn" disabled={busy} onclick={onCancel}>Cancel</button>
	</div>
	{#if note !== null}<p class="foot">{note}</p>{/if}
</form>

<style>
	h2.box-head {
		font-weight: 500;
	}

	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.row {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
		margin: 0 0 1rem;
	}

	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
		gap: 0 0.75rem;
	}

	.label-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 4px 10px;
		min-height: 1.3rem;
	}

	label,
	.lbl {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.05em;
		color: #8b8b92;
	}

	.tag {
		font-family: var(--font-mono);
		font-size: 0.65rem;
		letter-spacing: 0.04em;
		padding: 2px 6px;
		border: 1px solid #38383e;
		border-radius: 4px;
		color: #a6a6ad;
	}

	.tag.green {
		border-color: #2b6b50;
		color: #3fcf8e;
	}

	.tag.amber {
		border-color: #5a4420;
		color: #e5a53d;
	}

	.tag.blue {
		border-color: #2b3d66;
		color: #8fb3ff;
	}

	input,
	select,
	textarea {
		box-sizing: border-box;
		width: 100%;
		min-height: 2.5rem;
		padding: 0.5rem 0.65rem;
		border: 1px solid #34343a;
		border-radius: 7px;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 0.875rem;
		line-height: 1.45;
		color-scheme: dark;
	}

	textarea {
		resize: vertical;
	}

	small,
	.foot {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b92;
	}

	.cats,
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}

	.cat {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		min-height: 2.1rem;
		padding: 0 0.75rem;
		border: 1px solid #3f3f46;
		border-radius: 999px;
		background: transparent;
		color: #a6a6ad;
		cursor: pointer;
	}

	.cat[aria-pressed='true'] {
		border-color: #8fb3ff;
		background: #151b2b;
		color: #ededed;
	}

	.foot {
		margin: 0.75rem 0 0;
	}

	@media (max-width: 39.99rem) {
		input,
		select,
		.cat {
			min-height: 44px;
		}
	}
</style>
