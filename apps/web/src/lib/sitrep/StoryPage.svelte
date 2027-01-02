<script lang="ts">
	import { tick } from 'svelte';
	import Chip from './Chip.svelte';
	import EntryRow from './EntryRow.svelte';
	import LeadConnections from './LeadConnections.svelte';
	import LeadMap from './LeadMap.svelte';
	import LeadNumber from './LeadNumber.svelte';
	import LeadSteps from './LeadSteps.svelte';
	import Row from './Row.svelte';
	import { count, daySpan, easternDay, easternTime, isLate, labelTone, shortDay } from './format';
	import type { DrawnMap, Label, Story, StoryCard } from './types';

	type Props = { story: Story; map: DrawnMap | null; others: StoryCard[]; now: string };
	let { story, map, others, now }: Props = $props();

	const PAGE = 20;
	const HINTS = { map: 'a place', connections: 'a name', steps: 'a step', number: 'a date' };

	let logOpen = $state(false);
	let opened = $state<Record<string, boolean>>({});
	/** What the log is narrowed to: a part of the visual, or the entries behind a point. */
	let part = $state<string | null>(null);
	let behind = $state<string[] | null>(null);
	let label = $state<Label | null>(null);
	let shown = $state(PAGE);

	const latest = $derived(story.entries[0]);
	const today = $derived(easternDay(now));
	const year = $derived((latest?.day ?? today).slice(0, 4));
	const next = $derived(story.dates.filter((date) => (date.until ?? date.day) >= today).sort((a, b) => a.day.localeCompare(b.day)));
	const late = $derived(isLate(story.nextCheckAt, new Date(now)));
	const names = $derived.by(() => {
		const lead = story.lead;
		if (lead.kind === 'map') return new Map(lead.places.map((place) => [place.key, place.name]));
		if (lead.kind === 'connections') return new Map(lead.nodes.map((node) => [node.key, node.name]));
		if (lead.kind === 'number') return new Map(lead.levels.flatMap((level) => (level.key && level.date ? [[level.key, level.date]] : [])));
		return new Map([...lead.starts, ...lead.steps, ...(lead.beside ? [lead.beside] : [])].map((step) => [step.key, step.name]));
	});
	const labels = $derived([...new Set(story.entries.map((entry) => entry.label))]);
	const found = $derived(
		story.entries.filter(
			(entry) =>
				(!label || entry.label === label) &&
				(!part || entry.parts.includes(part)) &&
				(!behind || behind.includes(entry.id)),
		),
	);
	const narrowed = $derived(part ? ` for ${names.get(part) ?? 'the part you chose'}` : behind ? ' behind that point' : '');

	async function toLog(target = 'log') {
		logOpen = true;
		shown = PAGE;
		await tick();
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		const row = document.getElementById(target);
		// The keyboard goes where the page goes.
		row?.querySelector('summary')?.focus({ preventScroll: true });
		row?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
	}
	function pick(key: string) {
		const same = part === key;
		part = same ? null : key;
		behind = null;
		label = null;
		if (!same) toLog();
	}
	function showBehind(ids: string[]) {
		behind = ids;
		part = null;
		label = null;
		toLog();
	}
	function openLatest() {
		if (!latest) return;
		part = null;
		behind = null;
		label = null;
		opened[latest.id] = true;
		toLog(`entry-${latest.id}`);
	}
	function narrow(to: Label | null) {
		label = to;
		if (!to) {
			part = null;
			behind = null;
		}
		shown = PAGE;
	}
</script>

<header class="title">
	<div>
		<h1>{story.title}</h1>
		<Chip text={story.status} color={story.status === 'active' ? 'var(--green)' : story.status === 'developing' ? 'var(--amber)' : 'var(--text-soft)'} />
	</div>
	<span class="meta">
		Checked {easternTime(story.checkedAt)}{#if late && story.nextCheckAt}<span class="late">{' · '}Late, next check was due {easternTime(story.nextCheckAt)}</span>{/if}
	</span>
</header>

<div class="top">
	{#if latest}
		<section aria-label="Latest">
			<div class="meta latest">
				<span>Latest, {daySpan(latest.day, latest.until, year)}</span>
				<Chip text={latest.label} color={labelTone(latest.label)} />
				{#if latest.sources[0]}<span>{latest.sources[0].name}</span>{/if}
			</div>
			<h2 class={{ long: latest.headline.length > 75 }}>{latest.headline}</h2>
			<button class="plain" onclick={openLatest}>Open this entry</button>
		</section>
	{/if}
	<section class="visual" aria-label="Overview">
		{#if story.lead.kind === 'map' && map}
			<LeadMap lead={story.lead} {map} picked={part} {pick} />
		{:else if story.lead.kind === 'connections'}
			<LeadConnections lead={story.lead} picked={part} {pick} />
		{:else if story.lead.kind === 'steps'}
			<LeadSteps lead={story.lead} picked={part} {pick} />
		{:else if story.lead.kind === 'number'}
			<LeadNumber lead={story.lead} picked={part} {pick} />
		{/if}
		<p class="meta hint">Tap {HINTS[story.lead.kind]} for its entries</p>
	</section>
</div>

<div class="rows">
	{#if story.standing.points.length}
		<Row title="Where it stands" tease={story.standing.points[0]?.text}>
			<ul class="points">
				{#each story.standing.points as point, i (i)}
					<li>
						<p>{point.text}</p>
						<div>
							{#if point.label}<Chip text={point.label} color={labelTone(point.label)} />{/if}
							{#if point.entries.length}
								<button class="link" onclick={() => showBehind(point.entries)}>{count(point.entries.length, 'entry', 'entries')} behind this</button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if story.standing.byAi}<p class="meta">Written by AI from the entries, {easternTime(story.standing.byAi)}</p>{/if}
		</Row>
	{/if}

	<Row id="log" title="Log" tease={story.entries[1]?.headline ?? latest?.headline} count={story.entries.length} bind:open={logOpen}>
		<div class="filters">
			<button aria-pressed={!label && !part && !behind} onclick={() => narrow(null)}>All</button>
			{#each labels as name (name)}
				<button aria-pressed={label === name} onclick={() => narrow(name)}>{name}</button>
			{/each}
		</div>
		<p class="meta" role="status">
			{count(found.length, 'entry', 'entries')}{narrowed}{narrowed ? '. All shows the rest.' : ', newest first.'}
		</p>
		<div class="log">
			{#each found.slice(0, shown) as entry (entry.id)}
				<EntryRow
					{entry}
					{year}
					places={entry.parts.flatMap((key) => names.get(key) ?? []).join(', ')}
					bind:open={() => opened[entry.id] ?? false, (open) => (opened[entry.id] = open)}
				/>
			{/each}
		</div>
		{#if found.length > shown}
			<button class="plain" onclick={() => (shown += PAGE)}>Show {Math.min(PAGE, found.length - shown)} more</button>
		{/if}
	</Row>

	{#if story.figures.length}
		<Row title="Key figures" tease={story.figures.slice(0, 2).map((figure) => `${figure.name}: ${figure.value}`).join('. ')} count={story.figures.length}>
			<dl class="figures">
				{#each story.figures as figure, i (i)}
					<div>
						<dt>{figure.name}</dt>
						<dd class={{ words: figure.value.length > 16 }}>{figure.value}</dd>
						<dd class="meta">{#if figure.url}<a href={figure.url} target="_blank" rel="noreferrer">{figure.source}</a>{:else}{figure.source}{/if}, as of {shortDay(figure.asOf, year)}</dd>
					</div>
				{/each}
			</dl>
		</Row>
	{/if}

	{#if next.length}
		<Row title="What’s next" tease={next[0] && `${daySpan(next[0].day, next[0].until, today.slice(0, 4))}: ${next[0].text}`} count={next.length}>
			<ul class="list">
				{#each next as date, i (i)}
					<li><span class="meta">{daySpan(date.day, date.until, today.slice(0, 4))}</span><span>{date.text}</span></li>
				{/each}
			</ul>
		</Row>
	{/if}

	{#if story.records.length}
		<Row title="Official records" tease={story.records.map((record) => record.title).join(', ')} count={story.records.length}>
			<ul class="list">
				{#each story.records as record, i (i)}
					<li>
						<a href={record.url} target="_blank" rel="noreferrer">{record.title}</a>
						<span class="meta">{record.issuer}{record.day ? `, ${shortDay(record.day, year)}` : ''}</span>
					</li>
				{/each}
			</ul>
		</Row>
	{/if}

	{#if others.length}
		<Row title="Other sitreps" tease={others.map((other) => other.title).join(', ')} count={others.length}>
			<ul class="list others">
				{#each others as other (other.slug)}
					<li><a href="/stories/{other.slug}">{other.title}</a><span class="meta">{shortDay(other.latest.day, year)}</span></li>
				{/each}
			</ul>
		</Row>
	{/if}
</div>

<style>
	.meta {
		font: 12px/18px var(--mono);
		color: var(--text-quiet);
	}
	.late {
		color: var(--amber);
	}
	.title,
	.title div,
	.latest {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
	}
	.title {
		justify-content: space-between;
		gap: 6px 16px;
	}
	.title div {
		gap: 6px 12px;
	}
	h1 {
		margin: 0;
		font-size: 24px;
		line-height: 30px;
		font-weight: 600;
	}
	.top {
		display: flex;
		flex-wrap: wrap-reverse;
		align-items: center;
		gap: 20px 32px;
		margin-top: 20px;
	}
	.top section {
		flex: 1 1 320px;
		min-width: 0;
	}
	.top .visual {
		flex: 999 1 min(100%, 640px);
	}
	.latest {
		gap: 8px;
	}
	.top h2 {
		margin: 8px 0 0;
		font-size: 38px;
		line-height: 42px;
		font-weight: 600;
		letter-spacing: -0.01em;
		text-wrap: balance;
		overflow-wrap: break-word;
	}
	.top h2.long {
		font-size: 24px;
		line-height: 30px;
	}
	.hint {
		margin: 8px 0 0;
		text-align: right;
	}
	/* The space every lead visual but the map shares. */
	.visual :global(.lead) {
		position: relative;
		width: 100%;
		min-height: 360px;
		aspect-ratio: 760 / 430;
		overflow: hidden;
	}
	.visual :global(.lead > svg) {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.visual :global(.tone-green) {
		--tone: var(--green);
	}
	.visual :global(.tone-amber) {
		--tone: var(--amber);
	}
	.visual :global(.tone-red) {
		--tone: var(--red);
	}
	.visual :global(.tone-blue) {
		--tone: var(--accent);
	}
	.visual :global(.tone-plain) {
		--tone: var(--text-quiet);
	}
	.rows {
		margin-top: 32px;
		border-bottom: 1px solid var(--line);
	}
	.plain,
	.filters button {
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		background: transparent;
		color: var(--text);
		font: 12px/18px var(--mono);
		cursor: pointer;
	}
	.plain {
		margin-top: 16px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.filters button[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--panel-open);
	}
	.log {
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--panel);
	}
	.link {
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--accent);
		font: 12px/18px var(--mono);
		text-decoration: underline;
		cursor: pointer;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.points p {
		margin: 0;
		max-width: 70ch;
		color: var(--text-soft);
	}
	.points div {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
	}
	.figures {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
		gap: 20px 24px;
		margin: 0;
	}
	.figures > div {
		display: flex;
		flex-direction: column;
	}
	dt {
		order: 1;
		font-size: 13px;
		line-height: 19px;
		color: var(--text-soft);
	}
	dd {
		margin: 0;
		font-size: 24px;
		line-height: 30px;
		font-weight: 600;
	}
	dd.words {
		font-size: 19px;
		line-height: 25px;
	}
	dd.meta {
		order: 2;
		font: 12px/18px var(--mono);
	}
	.list li {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 16px;
		padding: 10px 0;
		color: var(--text-soft);
	}
	.list li + li {
		border-top: 1px solid var(--line);
	}
	.list li > :last-child {
		flex: 1 1 200px;
	}
	.list .meta:first-child {
		flex: 0 0 84px;
		line-height: 22px;
		color: var(--text);
	}
	.list a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.list .meta:last-child {
		align-self: center;
	}
	.others li {
		justify-content: space-between;
		padding: 0;
	}
	.others .meta:last-child {
		flex: none;
	}
	.others a {
		flex: 1 1 200px;
		color: var(--text);
		text-decoration: none;
	}
</style>
