<script lang="ts">
	/**
	 * The top of an open story's NOW box (NEWS-523, drawing "A"): where the story stands in a line
	 * or two, when it was last checked, and "How we know", which opens in place. The server works
	 * out the line's label from the entries it rests on. A check an hour past due reads as late, by
	 * the Checks page's rule. The page keeps time itself, so one left open does not look current; it does
	 * not read the story again, so there it says to reload and never that the check is late.
	 */
	import EntryLabelChip from './EntryLabelChip.svelte';
	import { entryLabelChip, entryLabelRestsOn, type EntryLabel } from './entryLabels';
	import type { BriefEntry, StoryCheck } from './storyRail';

	interface Props {
		check: StoryCheck;
		storyId: string;
		/** "Dec 28", as the timeline dates that entry. */
		entryDay: (entry: BriefEntry) => string;
		/** "Dec 28", in the reader's zone. */
		monthDay: (iso: string) => string;
		/** "Wed 9:20 PM ET". */
		weekdayClock: (iso: string) => string;
		/** "Wed Dec 30, 9:20 PM ET". */
		dateClock: (iso: string) => string;
		/** An entry's link was clicked. */
		onCite?: (event: MouseEvent, entryId: string) => void;
	}

	let { check, storyId, entryDay, monthDay, weekdayClock, dateClock, onCite }: Props = $props();

	const LATE_AFTER_MS = 60 * 60 * 1000;
	/** Past this a weekday alone could be another week's. */
	const WEEKDAY_MS = 6 * 24 * 60 * 60 * 1000;
	const SITES_SHOWN = 5;

	const uid = $props.id();
	let open = $state(false);
	const loadedAt = Date.now();
	let now = $state(loadedAt);

	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 60_000);
		return () => clearInterval(timer);
	});

	const checked = $derived(check.lastCheckedAt);
	const overdue = $derived(check.nextCheckAt === null ? -1 : now - Date.parse(check.nextCheckAt));
	const late = $derived(overdue >= LATE_AFTER_MS);
	/** It came due while the page was open, so a newer check may be waiting on the site. */
	const outdated = $derived(late && check.nextCheckAt !== null && loadedAt - Date.parse(check.nextCheckAt) < LATE_AFTER_MS);
	const counted = $derived(check.labels.reduce((sum, { count }) => sum + count, 0));

	const when = (iso: string): string => (Math.abs(now - Date.parse(iso)) < WEEKDAY_MS ? weekdayClock(iso) : dateClock(iso));

	const checkedText = $derived.by(() => {
		if (checked === null) return 'No checks recorded for this story';
		if (late) return `${outdated ? 'Last checked' : 'Check late · last checked'} ${dateClock(checked)}`;
		return `Checked ${when(checked)}${check.recorded?.entriesAdded === 0 ? ', nothing new' : ''}`;
	});
	const nextText = $derived(
		check.nextCheckAt === null ? null : `${late ? 'was due' : overdue >= 0 ? 'due' : 'next'} ${when(check.nextCheckAt)}${outdated ? ', reload for the latest' : ''}`,
	);

	/** "OFFICIAL" as a sentence starts it: "Official". */
	function labelWord(label: EntryLabel): string {
		const { text } = entryLabelChip(label);
		return text.charAt(0) + text.slice(1).toLowerCase();
	}

	function lookedAt({ searches, entriesAdded }: { searches: number; entriesAdded: number }): string {
		const searched = searches === 0 ? 'Made no web search' : `Searched the web ${searches === 1 ? 'once' : `${searches} times`}`;
		const added = entriesAdded === 0 ? 'no entries' : `${entriesAdded} ${entriesAdded === 1 ? 'entry' : 'entries'}`;
		return `${searched} and added ${added}.`;
	}

	function siteList(sites: string[]): string {
		const shown = sites.slice(0, SITES_SHOWN);
		const rest = sites.length - shown.length;
		if (rest > 0) shown.push(`${rest} other ${rest === 1 ? 'site' : 'sites'}`);
		return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
	}
</script>

<div class="bar" class:late>
	{#if check.line !== null}
		<p class="line">{#if late && checked !== null}As of {monthDay(checked)}:{' '}{/if}{check.line.text}</p>
	{/if}
	<div class="row">
		<div class="facts">
			{#if check.line !== null}<EntryLabelChip label={check.line.label} />{/if}
			<p class="when">
				<span>{checkedText}</span>{#if nextText !== null}<span class="dot">{' · '}</span><span>{nextText}</span>{/if}
			</p>
		</div>
		<button type="button" aria-expanded={open} aria-controls="{uid}-how" onclick={() => (open = !open)}>
			How we know <span aria-hidden="true">{open ? '▴' : '▾'}</span>
		</button>
	</div>
	<section id="{uid}-how" aria-label="How we know" class:split={check.line !== null} hidden={!open}>
		{#if check.line !== null}
			<div>
				<h3>What the line above rests on</h3>
				<ul>
					{#each check.line.entries as entry (entry.id)}
						<li>
							<p class="headline">{entry.headline}</p>
							<p class="rests">
								<EntryLabelChip label={entry.label} />
								{#if entry.outlets.length > 0}<span>{entry.outlets.join(', ')}</span>{/if}
								<a
									href="/shell/story/{encodeURIComponent(storyId)}?entry={encodeURIComponent(entry.id)}"
									data-sveltekit-noscroll
									aria-label="Entry from {entryDay(entry)}: {entry.headline}"
									onclick={(event) => onCite?.(event, entry.id)}>{entryDay(entry)} ↓</a
								>
							</p>
						</li>
					{/each}
				</ul>
				<p class="means">
					<strong>{labelWord(check.line.label)}</strong> rests on {entryLabelRestsOn(check.line.label)} The line takes the weakest label among its
					entries.
				</p>
			</div>
		{/if}
		<div class="side">
			<div>
				<h3>The last check</h3>
				{#if checked === null}
					<p>No check of this story is recorded.</p>
				{:else if check.recorded === null}
					<p>{dateClock(checked)}. What it looked at was not recorded.</p>
				{:else}
					<p>{dateClock(checked)}. {lookedAt(check.recorded)}</p>
					{#if check.recorded.sites.length > 0}
						<p>Results came from {siteList(check.recorded.sites)}.</p>
					{/if}
				{/if}
			</div>
			<div>
				{#if counted > 0}
					<h3>{counted === 1 ? 'Label on the newest entry' : `Labels on the ${counted} newest entries`}</h3>
					<p class="labels">
						{#each check.labels as { label, count } (label)}
							<span><EntryLabelChip {label} /> {count}</span>{' '}
						{/each}
					</p>
				{/if}
				<a href="/how-it-works#labels">How labels are set ›</a>
			</div>
		</div>
	</section>
</div>

<style>
	h3,
	p,
	ul {
		margin: 0;
	}

	.line {
		font-family: var(--font-sans);
		font-size: 1.1875rem;
		font-weight: 600;
		line-height: 1.4;
		color: #f3efe6;
		overflow-wrap: anywhere;
	}

	.late .line {
		color: #b4b4bb;
	}

	.row,
	.facts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
	}

	.row {
		justify-content: space-between;
	}

	.line + .row {
		margin-top: 0.75rem;
	}

	.when {
		font-family: var(--font-mono);
		font-size: 0.8125rem;
		line-height: 1.6;
		color: #b7b2a6;
	}

	.late .when {
		color: #e5a53d;
	}

	button {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 32px;
		padding: 0 0.75rem;
		font-family: var(--font-mono);
		font-size: 0.8125rem;
		color: #ececee;
		white-space: nowrap;
		background: #17171b;
		border: 1px solid #3a3a42;
		border-radius: 6px;
		cursor: pointer;
	}

	section {
		margin-top: 0.85rem;
		padding: 1rem 1.1rem;
		background: #0c0c0e;
		border: 1px solid #2c2c33;
		border-radius: 8px;
	}

	section.split {
		display: grid;
		grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
		gap: 1.25rem 2.25rem;
	}

	section[hidden] {
		display: none;
	}

	.side {
		display: grid;
		align-content: start;
		gap: 1.25rem;
	}

	h3 {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9a9aa2;
	}

	ul {
		display: grid;
		gap: 0.85rem;
		margin: 0.75rem 0;
		padding: 0;
		list-style: none;
	}

	section p {
		font-family: var(--font-sans);
		font-size: 0.875rem;
		line-height: 1.5;
		color: #c4c4ca;
		overflow-wrap: anywhere;
	}

	.side p {
		margin-top: 0.5rem;
	}

	section .headline {
		color: #ececee;
	}

	.rests,
	.labels {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.75rem;
	}

	section .rests {
		margin-top: 0.3rem;
		font-size: 0.8125rem;
		color: #9a9aa2;
	}

	.labels {
		margin-bottom: 0.6rem;
	}

	section .means {
		font-size: 0.8125rem;
		color: #b4b4bb;
	}

	.means strong {
		font-weight: 600;
		color: #ececee;
	}

	a {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8fb3ff;
		text-decoration: none;
	}

	a:hover {
		text-decoration: underline;
	}

	a:focus-visible,
	button:focus-visible {
		outline: 2px solid #8fb0ff;
		outline-offset: 2px;
	}

	/* A phone: the two times on lines of their own, a full-width 44px button, one column. */
	@media (max-width: 39.99rem) {
		.line {
			font-size: 1.0625rem;
		}

		.when span {
			display: block;
		}

		.when .dot {
			display: none;
		}

		button {
			justify-content: space-between;
			width: 100%;
			min-height: 44px;
		}

		section {
			padding: 0.85rem 0.9rem;
		}

		section.split {
			grid-template-columns: minmax(0, 1fr);
		}

		a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
