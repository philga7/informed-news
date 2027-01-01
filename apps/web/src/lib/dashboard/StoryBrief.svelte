<script lang="ts">
	/**
	 * The AI-written brief inside the story's NOW box (NEWS-482, drawing "In the NOW box"): points
	 * in two columns, each with the label the server worked out and links to the entries it rests
	 * on. It is one row until opened, at every width (NEWS-571). The links are `noscroll`: the timeline scrolls to
	 * the entry itself, and the router would then put the page back at the top.
	 */
	import EntryLabelChip from './EntryLabelChip.svelte';
	import { briefReportHref } from './reportLink';
	import type { BriefEntry, StoryBrief } from './storyRail';

	interface Props {
		brief: StoryBrief;
		storyId: string;
		/** "Dec 28", as the timeline dates that entry. */
		entryDay: (entry: BriefEntry) => string;
		/** When it was written: the day, and the time with its zone. */
		written: { day: string; clock: string };
		/** A cited entry's link was clicked. */
		onCite?: (event: MouseEvent, entryId: string) => void;
		/** It opened or closed, so the page's height changed. */
		onToggle?: () => void;
	}

	let { brief, storyId, entryDay, written, onCite, onToggle }: Props = $props();

	const uid = $props.id();
	let open = $state(false);

	function toggle(): void {
		open = !open;
		onToggle?.();
	}

	const entries = (count: number): string => `${count} ${count === 1 ? 'entry' : 'entries'}`;

	/** What a screen reader calls a point's links: numbered where two or more show the same day. */
	function linkNames(cited: BriefEntry[]): string[] {
		const days = cited.map(entryDay);
		return days.map((day, at) => {
			const total = days.filter((other) => other === day).length;
			const nth = days.slice(0, at + 1).filter((other) => other === day).length;
			return total > 1 ? `Entry from ${day}, ${nth} of ${total}` : `Entry from ${day}`;
		});
	}
</script>

<section class="brief" class:open aria-label="Brief">
	<h3>
		<button type="button" data-tl-control aria-expanded={open} aria-controls="{uid}-body" onclick={toggle}>
			<span><span class="word">Brief</span> <span class="meta">· {brief.points.length} points · {written.day}</span></span>
			<span class="mark" aria-hidden="true">{open ? '▴' : '▾'}</span>
		</button>
	</h3>
	<div class="content" id="{uid}-body">
		<ul>
			{#each brief.points as point, index (index)}
				{@const names = linkNames(point.entries)}
				<li>
					<p>{point.text}</p>
					<p class="rests">
						<EntryLabelChip label={point.label} />
						{#each point.entries as entry, at (entry.id)}
							<a
								href="/shell/story/{encodeURIComponent(storyId)}?entry={encodeURIComponent(entry.id)}"
								data-sveltekit-noscroll
								aria-label={names[at]}
								onclick={(event) => onCite?.(event, entry.id)}>{entryDay(entry)} ↓</a
							>
						{/each}
					</p>
				</li>
			{/each}
		</ul>
		<div class="foot">
			<p>
				Written by Claude from {entries(brief.entryCount)} · {written.day}, {written.clock}{#if brief.newerCount > 0}{' · '}<span class="newer">{brief.newerCount} newer {brief.newerCount === 1 ? 'entry' : 'entries'} since</span>{/if}
			</p>
			<a href={briefReportHref(storyId, brief.writtenAt)}>Report</a>
		</div>
	</div>
</section>

<style>
	h3,
	p,
	ul {
		margin: 0;
	}

	h3 {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		font-weight: 500;
		color: #8b8b93;
	}

	.word {
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	button {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		min-height: 36px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: 0.8rem;
		color: #ececee;
		text-align: left;
		cursor: pointer;
	}

	button:hover .word {
		color: #8fb0ff;
	}

	.meta,
	.mark {
		color: #8b8b93;
	}

	.brief:not(.open) .content {
		display: none;
	}

	ul {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1.1rem 2rem;
		margin-top: 0.9rem;
		padding: 0;
		list-style: none;
	}

	li p:first-child {
		font-family: var(--font-sans);
		font-size: 0.95rem;
		line-height: 1.5;
		color: #ececee;
		overflow-wrap: anywhere;
	}

	.rests {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.9rem;
		margin-top: 0.35rem;
	}

	a {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		text-decoration: none;
	}

	.rests a {
		color: #8fb3ff;
	}

	.rests a:hover,
	.foot a:hover {
		text-decoration: underline;
	}

	a:focus-visible,
	button:focus-visible {
		outline: 2px solid #8fb0ff;
		outline-offset: 2px;
	}

	.foot {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		margin-top: 0.9rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		line-height: 1.6;
		color: #8b8b93;
	}

	.foot a {
		color: #8b8b93;
	}

	.newer {
		color: #8fb0ff;
	}

	/* A phone: a 44px row, then one column. */
	@media (max-width: 39.99rem) {
		button {
			min-height: 44px;
		}

		ul {
			grid-template-columns: minmax(0, 1fr);
			margin-top: 0.4rem;
		}

		.rests {
			margin-top: 0;
			row-gap: 0;
		}

		a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}

		.foot {
			align-items: center;
			margin-top: 0.4rem;
		}
	}
</style>
