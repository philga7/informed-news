<script lang="ts" module>
	/**
	 * The Breaking block of the dashboard home. Rows come in the order the API
	 * sends them. The server decides who sees what; nothing is filtered here.
	 */
	import { isEntryLabel, type EntryLabel } from './entryLabels';

	export type BreakingItem = {
		id: string;
		occurredAt: string;
		headline: string;
		label: EntryLabel;
		sourceName: string | null;
		via: string | null;
		url: string | null;
		storyId: string | null;
		entryId: string | null;
		private: boolean;
	};

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function textOrNull(value: unknown): boolean {
		return value === null || typeof value === 'string';
	}

	function isBreakingItem(value: unknown): value is BreakingItem {
		if (!isRecord(value)) return false;
		if (typeof value.id !== 'string' || typeof value.headline !== 'string') return false;
		if (typeof value.occurredAt !== 'string' || !Number.isFinite(Date.parse(value.occurredAt))) return false;
		if (!isEntryLabel(value.label) || typeof value.private !== 'boolean') return false;
		return (
			textOrNull(value.sourceName) &&
			textOrNull(value.via) &&
			textOrNull(value.url) &&
			textOrNull(value.storyId) &&
			textOrNull(value.entryId)
		);
	}

	export function isBreakingList(value: unknown): value is BreakingItem[] {
		return Array.isArray(value) && value.every(isBreakingItem);
	}
</script>

<script lang="ts">
	import { cfpTimeLabel, isHttpUrl } from './cfpFormat';
	import { entryLabelChip } from './entryLabels';
	import { operatorRemovalText } from './removal';

	let { breaking }: { breaking: BreakingItem[] } = $props();

	/** Worked out again for each list served, so a reload labels times against the current time. */
	const now = $derived.by(() => {
		void breaking;
		return new Date();
	});

	function storyHref(entry: BreakingItem): string | null {
		if (!entry.storyId) return null;
		const base = `/shell/story/${encodeURIComponent(entry.storyId)}`;
		return entry.entryId ? `${base}?entry=${encodeURIComponent(entry.entryId)}` : base;
	}
</script>

<div class="breaking">
	<div class="head">
		<h2>Breaking · last 24 h</h2>
		{#if breaking.length > 0}
			<p class="note">Telegram pings open the story at the new entry</p>
		{/if}
	</div>
	{#if breaking.length === 0}
		<p class="nothing">nothing yet</p>
	{:else}
		<ul>
			{#each breaking as entry (entry.id)}
				{@const href = storyHref(entry)}
				{@const chip = entryLabelChip(entry.label)}
				{@const linked = isHttpUrl(entry.url)}
				{@const mark = operatorRemovalText(entry)}
				<li>
					{#if mark !== null}
						<span class="removal-mark">{mark}</span>
					{/if}
					<span class="time">{cfpTimeLabel(entry.occurredAt, now, true)}</span>
					<span class="headline">
						{#if href}<a {href}>{entry.headline}</a>{:else}{entry.headline}{/if}
						{#if entry.private}<span class="private">Private</span>{/if}
					</span>
					<span class="meta">
						<span class="chip" class:long={chip.text.length > 16} data-tone={chip.tone}>{chip.text}</span>
						{#if entry.sourceName || entry.via || (linked && !entry.sourceName)}
							<span class="source" data-source
								>{#if entry.sourceName}{#if linked}<a href={entry.url}>{entry.sourceName}</a>{:else}{entry.sourceName}{/if}{/if}{#if entry.sourceName && entry.via}{' '}{/if}{#if entry.via}via {entry.via}{/if}{#if linked && !entry.sourceName}{entry.via ? ' ' : ''}<a href={entry.url} aria-label="Open source">↗</a>{/if}</span
							>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1rem;
	}

	.head .note {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b93;
	}

	/* The operator's mark on a removed original (NEWS-338), in the removal lines' muted style. */
	.removal-mark {
		display: block;
		flex-basis: 100%;
		grid-column: 1 / -1;
		margin: 0 0 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.55;
		color: #8b8b93;
		overflow-wrap: anywhere;
	}

	.breaking {
		background: #111114;
		border: 1px solid #232328;
		border-left: 3px solid #f0585d;
		border-radius: 8px;
		padding: 0.75rem 1rem;
		overflow-wrap: anywhere;
		min-width: 0;
	}

	h2 {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #62626a;
	}

	.nothing {
		margin: 0.6rem 0 0;
		color: #9a9aa2;
	}

	ul {
		list-style: none;
		margin: 0.6rem 0 0;
		padding: 0;
	}

	li {
		display: grid;
		grid-template-columns: 5.5rem minmax(0, 1fr);
		grid-template-areas:
			'time headline'
			'time meta';
		align-items: center;
		gap: 0.15rem 0.75rem;
		padding: 0.5rem 0;
		border-top: 1px solid #232328;
	}

	li:first-child {
		border-top: 0;
		padding-top: 0;
	}

	li:last-child {
		padding-bottom: 0;
	}

	.time {
		grid-area: time;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8fb0ff;
		min-width: 0;
		overflow-wrap: normal;
	}

	.headline {
		grid-area: headline;
		font-family: var(--font-sans);
		color: #ececee;
		min-width: 0;
	}

	.headline a {
		color: inherit;
		text-decoration: none;
	}

	.headline a:hover {
		text-decoration: underline;
	}

	a:focus-visible {
		outline: 2px solid #8fb0ff;
		outline-offset: 2px;
	}

	.private {
		margin-left: 0.4em;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #9a9aa2;
	}

	.meta {
		grid-area: meta;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.6rem;
		min-width: 0;
	}

	.chip {
		font-family: var(--font-mono);
		font-size: 0.68rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		border: 1px solid #47474c;
		border-radius: 4px;
		padding: 0 0.35rem;
		color: #9a9aa2;
		white-space: nowrap;
	}

	.chip[data-tone='green'] {
		color: #3ecf8e;
		border-color: #235d44;
	}

	.chip[data-tone='amber'] {
		color: #f2a93b;
		border-color: #6b4d23;
	}

	.source,
	.source a {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #62626a;
		text-decoration: none;
	}

	@media (max-width: 639px) {
		.chip.long {
			white-space: normal;
		}
	}

	@media (min-width: 640px) {
		li {
			grid-template-columns: 6rem minmax(0, 1fr) fit-content(40%);
			grid-template-areas: 'time headline meta';
		}

		.meta {
			overflow-wrap: anywhere;
			justify-content: flex-end;
			text-align: right;
		}
	}
</style>
