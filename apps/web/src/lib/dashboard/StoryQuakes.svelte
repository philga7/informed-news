<script lang="ts">
	/**
	 * The Earthquakes card's body (NEWS-556): what USGS lists in the story's area, newest first, at most
	 * five until "Show all". The foot says when the list last matched USGS's, so a quiet month and a
	 * stopped feed never look the same.
	 */
	import { onMount } from 'svelte';
	import { MODULE_ROWS_SHOWN, formatQuakeTime, quakesChecked, type QuakesModule } from './storyRail';

	interface Props {
		module: QuakesModule;
		now?: Date;
	}

	let { module, now = new Date() }: Props = $props();

	/** How long the page has been open, so past midnight the check's time gets its date. */
	let open = $state(0);
	onMount(() => {
		const start = Date.now();
		const tick = () => (open = Date.now() - start);
		const timer = setInterval(tick, 60_000);
		document.addEventListener('visibilitychange', tick);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', tick);
		};
	});

	let showAll = $state(false);
	const shown = $derived(showAll ? module.rows : module.rows.slice(0, MODULE_ROWS_SHOWN));
	const checked = $derived(quakesChecked(module.checkedAt, now, new Date(now.getTime() + open)));
	const size = $derived(module.minMagnitude.toFixed(1));
</script>

{#if module.rows.length === 0}
	<p class="none">None of magnitude {size} or more in the last {module.days} days</p>
{:else}
	<ul>
		{#each shown as row, index (index)}
			<li>
				<span class="magnitude"><span class="sr">{'Magnitude '}</span>{row.magnitude.toFixed(1)}</span>
				<span class="body">
					<span class="place">{row.place}</span>
					<span class="sub">
						{formatQuakeTime(row.at, now)}{#if row.type !== undefined}{' · '}{row.type}{/if}{#if !row.reviewed}{' · '}not yet reviewed{/if}
					</span>
				</span>
				<a href={row.url} target="_blank" rel="noopener noreferrer"><span>USGS <span aria-hidden="true">↗</span></span></a>
			</li>
		{/each}
	</ul>
	{#if module.rows.length > MODULE_ROWS_SHOWN}
		<button type="button" data-tl-control aria-expanded={showAll} onclick={() => (showAll = !showAll)}>
			{showAll ? 'Show fewer' : `Show all ${module.rows.length}`}
		</button>
	{/if}
{/if}
<p class="foot">
	{#if module.rows.length > 0}<span>Magnitude {size} and up, last {module.days} days{#if module.total > module.rows.length}{' '}(the newest {module.rows.length} of {module.total}){/if}</span>{/if}
	<span class:late={checked.late}>{checked.text}</span>
</p>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: grid;
		grid-template-columns: 2.2rem minmax(0, 1fr) auto;
		gap: 0.5rem;
		align-items: start;
		border-top: 1px solid #1d1d21;
		padding: 0.5rem 0;
	}

	li:first-child {
		border-top: 0;
		padding-top: 0;
	}

	.magnitude {
		font-family: var(--font-mono);
		font-weight: 600;
		color: var(--tl-text, #ececee);
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.place {
		color: var(--tl-text, #ececee);
	}

	.sub,
	.foot,
	a,
	button {
		font-family: var(--font-mono);
		font-size: 0.72rem;
	}

	.sub,
	.foot {
		color: var(--tl-body, #9a9aa2);
	}

	a,
	button {
		color: var(--tl-blue, #8fb0ff);
		white-space: nowrap;
	}

	button {
		margin-top: 0.4rem;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: pointer;
	}

	.none {
		margin: 0;
		color: var(--tl-text, #ececee);
	}

	.foot {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		margin: 0.5rem 0 0;
	}

	.late {
		color: #e5a53d;
	}

	/* NEWS-344: 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		a,
		button {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
