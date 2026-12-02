<script lang="ts">
import { tick } from 'svelte';
import TopicForm from './TopicForm.svelte';
import {
	TOPIC_SECTIONS,
	TOPICS_CORE_TITLE,
	TOPICS_EDIT_LABEL,
	TOPICS_FIELD_QUERY,
	TOPICS_MOVE_TO_CORE_LABEL,
	TOPICS_MOVE_TO_WATCH_LABEL,
	TOPICS_REMOVE_LABEL,
	TOPICS_SAVE_LABEL,
	TOPICS_WATCH_TITLE,
	topicToForm,
	type Topic,
	type TopicLevel,
	type TopicPayload,
} from './topics';

interface Props {
	topic: Topic;
	pending: boolean;
	error: string | null;
	onMoveLevel?: (level: TopicLevel) => void;
	onSave: (payload: TopicPayload) => Promise<boolean>;
	onRemove: () => void;
	onClearError?: () => void;
}

let { topic, pending, error, onMoveLevel, onSave, onRemove, onClearError }: Props = $props();

let editing = $state(false);
let editButton: HTMLButtonElement | undefined = $state();

const desired = $derived(topic.kind === 'desired');
const nextLevel = $derived<TopicLevel>(topic.level === 'core' ? 'watch' : 'core');
const sectionLabels = $derived(
	TOPIC_SECTIONS.filter((s) => topic.sections.includes(s.id)).map((s) => s.label),
);


function openEditor(): void {
	onClearError?.();
	editing = true;
}

async function closeEditor(): Promise<void> {
	onClearError?.();
	editing = false;
	await tick();
	editButton?.focus();
}

async function handleSave(payload: TopicPayload): Promise<void> {
	const ok = await onSave(payload);
	if (ok) await closeEditor();
}
</script>

<article aria-label={topic.name}>
	{#if editing}
		<TopicForm
			initial={topicToForm(topic)}
			submitLabel={TOPICS_SAVE_LABEL}
			{pending}
			{error}
			autofocusName={true}
			onSubmit={handleSave}
			onCancel={() => void closeEditor()}
		/>
	{:else}
		<div class="top">
			<h3>{topic.name}</h3>
			{#if desired}
				<span class="chip level">
					{topic.level === 'core' ? TOPICS_CORE_TITLE : TOPICS_WATCH_TITLE}
				</span>
			{/if}
		</div>

		{#if topic.description}
			<p class="desc">{topic.description}</p>
		{/if}

		{#if topic.keywords.length > 0}
			<ul class="chips">
				{#each topic.keywords as keyword}
					<li class="chip">{keyword}</li>
				{/each}
			</ul>
		{/if}

		{#if desired && topic.searchQuery}
			<p class="desc">
				{TOPICS_FIELD_QUERY}: <code>{topic.searchQuery}</code>
			</p>
		{/if}

		{#if sectionLabels.length > 0}
			<ul class="chips">
				{#each sectionLabels as label (label)}
					<li class="chip">{label}</li>
				{/each}
			</ul>
		{/if}

		{#if topic.notes}
			<p class="desc notes">{topic.notes}</p>
		{/if}

		{#if error}
			<p class="note" role="alert">{error}</p>
		{/if}
	{/if}

	<div class="actions">
		{#if !editing && desired && onMoveLevel}
			<button type="button" class="pill" disabled={pending} onclick={() => onMoveLevel(nextLevel)}>
				{nextLevel === 'core' ? TOPICS_MOVE_TO_CORE_LABEL : TOPICS_MOVE_TO_WATCH_LABEL}
			</button>
		{/if}
		<button
			bind:this={editButton}
			type="button"
			class={editing ? 'sr-only' : 'pill'}
			disabled={pending || editing}
			aria-expanded={editing}
			onclick={openEditor}
		>
			{TOPICS_EDIT_LABEL}
		</button>
		{#if !editing}
			<button type="button" class="pill" disabled={pending} onclick={onRemove}>
				{TOPICS_REMOVE_LABEL}
			</button>
		{/if}
	</div>
</article>

<style>
	article {
		border: 1px solid #2c3038;
		padding: 0.75rem 0.9rem;
	}

	.top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem;
	}

	h3 {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		overflow-wrap: anywhere;
	}

	.desc {
		margin: 0.4rem 0 0;
		color: #b7b2a6;
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	.notes {
		font-style: italic;
	}

	code {
		font-family: var(--font-mono);
		color: #e6e2d8;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		list-style: none;
		margin: 0.5rem 0 0;
		padding: 0;
	}

	.chip {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.05rem 0.5rem;
		color: #c8c3b8;
		overflow-wrap: anywhere;
	}

	.chip.level {
		flex-shrink: 0;
		text-transform: uppercase;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.7rem;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
