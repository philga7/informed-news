<script lang="ts">
import { onMount, untrack } from 'svelte';
import {
	TOPIC_SECTIONS,
	TOPICS_CANCEL_LABEL,
	TOPICS_CORE_TITLE,
	TOPICS_FIELD_DESCRIPTION,
	TOPICS_FIELD_KEYWORDS,
	TOPICS_FIELD_KIND,
	TOPICS_FIELD_LEVEL,
	TOPICS_FIELD_NAME,
	TOPICS_FIELD_NOTES,
	TOPICS_FIELD_QUERY,
	TOPICS_FIELD_SECTIONS,
	TOPICS_KIND_DESIRED,
	TOPICS_KIND_UNDESIRED,
	TOPICS_NAME_REQUIRED,
	TOPICS_PENDING_LABEL,
	TOPICS_WATCH_TITLE,
	formToPayload,
	type TopicFormState,
	type TopicPayload,
} from './topics';

interface Props {
	initial: TopicFormState;
	submitLabel: string;
	pending: boolean;
	error: string | null;
	onSubmit: (payload: TopicPayload) => void | Promise<void>;
	onCancel?: () => void;
	/** When true, focus the name field on mount (inline editor). */
	autofocusName?: boolean;
}

let {
	initial,
	submitLabel,
	pending,
	error,
	onSubmit,
	onCancel,
	autofocusName = false,
}: Props = $props();

let form = $state<TopicFormState>(
	untrack(() => ({ ...initial, sections: [...initial.sections] })),
);
let localError = $state<string | null>(null);
let nameInput: HTMLInputElement | undefined = $state();

const desired = $derived(form.kind === 'desired');
const shownError = $derived(localError ?? error);


onMount(() => {
	if (autofocusName) nameInput?.focus();
});

function handleSubmit(event: SubmitEvent): void {
	event.preventDefault();
	if (pending) return;
	if (!form.name.trim()) {
		localError = TOPICS_NAME_REQUIRED;
		return;
	}
	localError = null;
	void onSubmit(formToPayload(form));
}
</script>

<form onsubmit={handleSubmit}>
	<div class="kind-row">
		<fieldset>
			<legend>{TOPICS_FIELD_KIND}</legend>
			<div class="choices">
				<label class="choice">
					<input type="radio" value="desired" bind:group={form.kind} disabled={pending} />
					{TOPICS_KIND_DESIRED}
				</label>
				<label class="choice">
					<input type="radio" value="undesired" bind:group={form.kind} disabled={pending} />
					{TOPICS_KIND_UNDESIRED}
				</label>
			</div>
		</fieldset>
		{#if desired}
			<label class="field level">
				{TOPICS_FIELD_LEVEL}
				<select bind:value={form.level} disabled={pending}>
					<option value="core">{TOPICS_CORE_TITLE}</option>
					<option value="watch">{TOPICS_WATCH_TITLE}</option>
				</select>
			</label>
		{/if}
	</div>

	<label class="field">
		{TOPICS_FIELD_NAME}
		<input
			bind:this={nameInput}
			type="text"
			maxlength="80"
			required
			autocomplete="off"
			bind:value={form.name}
			disabled={pending}
		/>
	</label>

	<label class="field">
		{TOPICS_FIELD_DESCRIPTION}
		<textarea rows="2" bind:value={form.description} disabled={pending}></textarea>
	</label>

	<label class="field">
		{TOPICS_FIELD_KEYWORDS}
		<textarea rows="2" bind:value={form.keywordsText} disabled={pending}></textarea>
	</label>

	{#if desired}
		<label class="field">
			{TOPICS_FIELD_QUERY}
			<input
				type="text"
				class="mono"
				autocomplete="off"
				bind:value={form.searchQuery}
				disabled={pending}
			/>
		</label>
	{/if}

	<label class="field">
		{TOPICS_FIELD_NOTES}
		<textarea rows="2" bind:value={form.notes} disabled={pending}></textarea>
	</label>

	{#if desired}
		<fieldset>
			<legend>{TOPICS_FIELD_SECTIONS}</legend>
			<div class="choices wrap">
				{#each TOPIC_SECTIONS as section (section.id)}
					<label class="choice">
						<input
							type="checkbox"
							value={section.id}
							bind:group={form.sections}
							disabled={pending}
						/>
						{section.label}
					</label>
				{/each}
			</div>
		</fieldset>
	{/if}

	{#if shownError}
		<p class="note" role="alert">{shownError}</p>
	{/if}

	<div class="actions">
		{#if onCancel}
			<button type="button" class="pill" onclick={onCancel} disabled={pending}>
				{TOPICS_CANCEL_LABEL}
			</button>
		{/if}
		<button type="submit" class="pill" disabled={pending || !form.name.trim()}>
			{pending ? TOPICS_PENDING_LABEL : submitLabel}
		</button>
	</div>
</form>

<style>
	form {
		max-width: 36rem;
	}

	.kind-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1.5rem;
		align-items: flex-end;
	}

	fieldset {
		border: 0;
		margin: 0.75rem 0;
		padding: 0;
		min-width: 0;
	}

	legend {
		padding: 0;
		font-size: 0.875rem;
	}

	.choices {
		display: flex;
		gap: 1rem;
		margin-top: 0.4rem;
	}

	.choices.wrap {
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
	}

	.choice {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.875rem;
	}

	.level {
		width: 9rem;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		margin-top: 0.75rem;
	}
</style>
