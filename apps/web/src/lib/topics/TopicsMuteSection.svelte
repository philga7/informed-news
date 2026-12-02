<script lang="ts">
import {
	MUTES_ADD_LABEL,
	MUTES_DELETE_LABEL,
	MUTES_EMPTY_COPY,
	MUTES_KEYWORD_LABEL,
	MUTES_KEYWORD_PLACEHOLDER,
	MUTES_SOURCE_LABEL,
	MUTES_SOURCE_PLACEHOLDER,
	TOPICS_MUTES_HELP,
	TOPICS_MUTES_TITLE,
	type MuteRule,
} from './topics';

interface Props {
	rules: MuteRule[];
	keyword: string;
	source: string;
	pendingMute: boolean;
	pendingDelete: boolean;
	loadError: string | null;
	actionError: string | null;
	/** When false, hide the "no mute rules" empty copy (e.g. topics load failed). */
	showEmpty?: boolean;
	onKeywordChange: (value: string) => void;
	onSourceChange: (value: string) => void;
	onAdd: (event: SubmitEvent) => void | Promise<void>;
	onDelete: (id: string) => void | Promise<void>;
}

let {
	rules,
	keyword,
	source,
	pendingMute,
	pendingDelete,
	loadError,
	actionError,
	showEmpty = true,
	onKeywordChange,
	onSourceChange,
	onAdd,
	onDelete,
}: Props = $props();

</script>

<section aria-labelledby="topics-mutes-title">
	<h2 id="topics-mutes-title">{TOPICS_MUTES_TITLE}</h2>
	<p class="desc">{TOPICS_MUTES_HELP}</p>

	{#if loadError}
		<p class="note" role="alert">{loadError}</p>
	{/if}
	{#if actionError}
		<p class="note" role="alert">{actionError}</p>
	{/if}

	<form onsubmit={onAdd}>
		<label class="field">
			{MUTES_KEYWORD_LABEL}
			<input
				type="text"
				placeholder={MUTES_KEYWORD_PLACEHOLDER}
				autocomplete="off"
				value={keyword}
				oninput={(event) => onKeywordChange((event.currentTarget as HTMLInputElement).value)}
			/>
		</label>
		<label class="field">
			{MUTES_SOURCE_LABEL}
			<input
				type="text"
				placeholder={MUTES_SOURCE_PLACEHOLDER}
				autocomplete="off"
				value={source}
				oninput={(event) => onSourceChange((event.currentTarget as HTMLInputElement).value)}
			/>
		</label>
		<button type="submit" class="pill" disabled={pendingMute || !keyword.trim()}>
			{MUTES_ADD_LABEL}
		</button>
	</form>

	{#if rules.length === 0}
		{#if showEmpty}
			<p class="desc">{MUTES_EMPTY_COPY}</p>
		{/if}
	{:else}
		<ul>
			{#each rules as rule (rule.id)}
				<li>
					<span class="rule">
						{rule.keyword}{#if rule.source}<span class="src"> ({rule.source})</span>{/if}
					</span>
					<button
						type="button"
						class="pill"
						disabled={pendingDelete}
						onclick={() => void onDelete(rule.id)}
					>
						{MUTES_DELETE_LABEL}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	section {
		padding: 1.1rem 0 0.2rem;
		border-top: 1px solid #2c3038;
		margin-top: 1.25rem;
	}

	h2 {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.desc {
		margin: 0.4rem 0;
		color: #b7b2a6;
		font-size: 0.875rem;
	}

	form {
		max-width: 22rem;
	}

	ul {
		list-style: none;
		margin: 0.75rem 0 0;
		padding: 0;
	}

	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		border-top: 1px solid #2c3038;
		padding: 0.45rem 0;
		font-size: 0.875rem;
	}

	.rule {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.src {
		color: #9c978c;
	}
</style>
