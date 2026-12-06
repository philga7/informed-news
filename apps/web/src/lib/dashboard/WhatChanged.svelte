<script lang="ts" module>
	import { newEntries } from './timelineClear';

	export type DigestEntry = { id: string; occurredAt: string; headline: string; changes: string[] };

	export type Digest = { count: number; lines: string[] };

	/**
	 * The entries marked NEW, newest first: every change bullet in stored order, or
	 * the headline for an entry with none. Null with no account, no stored read
	 * place, or nothing new.
	 */
	export function whatChanged(
		entries: readonly DigestEntry[],
		readUpTo: string | null,
		hasAccount: boolean,
	): Digest | null {
		if (!hasAccount || readUpTo === null) return null;
		const fresh = new Set(newEntries(entries, readUpTo).map((item) => item.id));
		const picked = entries.filter((item) => fresh.has(item.id));
		if (picked.length === 0) return null;
		const lines = picked.flatMap((item) => (item.changes.length > 0 ? item.changes : [item.headline]));
		return { count: picked.length, lines };
	}

	/** "1 entry", "0 entries", "34 entries". The facts line uses it too (NEWS-309). */
	export function entryCount(count: number): string {
		return `${count} ${count === 1 ? 'entry' : 'entries'}`;
	}

	/** "Unchanged: <note>", without doubling a note that already starts with the word. */
	export function unchangedLine(note: string | null): string | null {
		if (note === null || note.trim() === '') return null;
		const text = note.trim();
		return /^unchanged\b/i.test(text) ? text : `Unchanged: ${text}`;
	}
</script>

<script lang="ts">
	interface Props {
		digest: Digest;
		/** Already formatted by the page, or null when no last-opened time is known. */
		since: string | null;
		unchangedNote: string | null;
	}

	let { digest, since, unchangedNote }: Props = $props();

	const count = $derived(entryCount(digest.count));
	const range = $derived(since === null ? count : `${since} → now · ${count}`);
	const unchanged = $derived(unchangedLine(unchangedNote));
</script>

<section class="digest" aria-labelledby="what-changed-heading">
	<div class="head">
		<h3 id="what-changed-heading">What changed since you last opened this story</h3>
		<p class="range">{range}</p>
	</div>
	<ul>
		{#each digest.lines as line, index (index)}
			<li><span class="mark plus" aria-hidden="true">+</span><span class="text">{line}</span></li>
		{/each}
		{#if unchanged !== null}
			<li class="unchanged"><span class="mark" aria-hidden="true">=</span><span class="text">{unchanged}</span></li>
		{/if}
	</ul>
</section>

<style>
	.digest {
		margin: 0 0 0.6rem;
		padding: 1rem 1.1rem;
		background: var(--tl-card);
		border: 1px solid color-mix(in srgb, var(--tl-blue) 40%, transparent);
		border-radius: 8px;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1rem;
		margin: 0 0 0.7rem;
	}

	h3 {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--tl-blue);
	}

	.range {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: var(--tl-muted);
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
		font-family: var(--font-sans);
		font-size: 0.92rem;
		line-height: 1.5;
	}

	li {
		display: grid;
		grid-template-columns: 1.1rem minmax(0, 1fr);
		margin: 0.55rem 0;
		color: var(--tl-text);
	}

	.plus {
		color: var(--tl-blue);
	}

	.unchanged {
		margin-top: 0.7rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--tl-line);
		color: var(--tl-body);
	}

	.unchanged .mark {
		color: var(--tl-muted);
	}

	.text {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* Phone: the digest takes the full width of the column and the range wraps under the heading. */
	@media (max-width: 640px) {
		.digest {
			padding: 0.85rem 0.7rem;
		}
	}
</style>
