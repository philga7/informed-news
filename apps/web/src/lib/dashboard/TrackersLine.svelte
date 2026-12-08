<script lang="ts" module>
	export type TrackerStory = { id: string; title: string; newCount: number };
	export type TrackerWeather = { newCount: number };

	export type Trackers = {
		stories: TrackerStory[];
		weather: TrackerWeather | null;
	};

	type Pill = { key: string; label: string; count: number; href: string };

	/** Stories with news, then CFP, then Weather. CFP and Weather count as trackers (NEWS-340). */
	function pillsFor(trackers: Trackers, cfpNew: number): Pill[] {
		const pills: Pill[] = trackers.stories.map((story) => ({
			key: `story:${story.id}`,
			label: story.title,
			count: story.newCount,
			href: `/shell/story/${encodeURIComponent(story.id)}`,
		}));
		if (cfpNew > 0) pills.push({ key: 'cfp', label: 'CFP roundups', count: cfpNew, href: '#cfp' });
		if (trackers.weather !== null) {
			pills.push({ key: 'weather', label: 'Weather', count: trackers.weather.newCount, href: '#morning-weather' });
		}
		return pills;
	}

	function trackerSentence(count: number): string {
		if (count === 1) return '1 tracker has news';
		return `${count} trackers have news`;
	}
</script>

<script lang="ts">
	interface Props {
		trackers: Trackers;
		/** The CFP block's +N for this reader; 0 leaves CFP out. */
		cfpNew: number;
		/** False for the password-only sign-in, which has no read state. */
		showSwitch: boolean;
		onlyWithNews: boolean;
		onToggle: (on: boolean) => void;
	}

	let { trackers, cfpNew, showSwitch, onlyWithNews, onToggle }: Props = $props();

	const pills = $derived(pillsFor(trackers, cfpNew));
</script>

<div class="line">
	<div class="head">
		<h2 class="count">{trackerSentence(pills.length)}</h2>
		{#if pills.length > 0}
			<ul data-swipe="trackers">
				{#each pills as pill (pill.key)}
					<li><a href={pill.href}>{pill.label} <span class="plus">+{pill.count}</span></a></li>
				{/each}
			</ul>
		{/if}
	</div>
	{#if showSwitch}
		<button
			type="button"
			class="switch"
			role="switch"
			aria-checked={onlyWithNews ? 'true' : 'false'}
			onclick={() => onToggle(!onlyWithNews)}
		>
			<span class="track" aria-hidden="true"><span class="knob"></span></span>
			Only trackers with news
		</button>
	{/if}
</div>

<style>
	.line {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.5rem;
		padding: 1.1rem 0 0.9rem;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.4rem 1.1rem;
		width: 100%;
	}

	.count {
		margin: 0 0.4rem 0 0;
		font-family: var(--font-sans);
		font-size: 1.35rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: #ededed;
	}

	ul {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem 1.1rem;
		margin: 0;
		padding: 0;
		list-style: none;
		min-width: 0;
	}

	a {
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: #d4d4d8;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	a:hover {
		text-decoration: underline;
	}

	.plus {
		color: #8fb3ff;
	}

	.switch {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: #d4d4d8;
		background: transparent;
		border: 1px solid #242428;
		border-radius: 8px;
		padding: 0.35rem 0.7rem;
		cursor: pointer;
	}

	.track {
		position: relative;
		width: 1.9rem;
		height: 1rem;
		border-radius: 999px;
		background: #27272a;
		border: 1px solid #3f3f46;
	}

	.knob {
		position: absolute;
		top: 1px;
		left: 1px;
		width: 0.75rem;
		height: 0.75rem;
		border-radius: 50%;
		background: #71717a;
		transition: transform 120ms ease;
	}

	.switch[aria-checked='true'] .track {
		background: #1e3a2b;
		border-color: #3fcf8e;
	}

	.switch[aria-checked='true'] .knob {
		transform: translateX(0.9rem);
		background: #3fcf8e;
	}

	/* NEWS-344 (PhoneHome): the pills swipe sideways in their own strip; the page never does. */
	@media (max-width: 39.99rem) {
		.line {
			align-items: stretch;
			padding: 0.4rem 0 0.2rem;
		}

		.head {
			display: block;
		}

		.count {
			margin: 0 0 0.5rem;
			font-size: 1.3rem;
		}

		ul {
			flex-wrap: nowrap;
			gap: 0.5rem;
			overflow-x: auto;
			padding-bottom: 0.25rem;
			scrollbar-width: thin;
		}

		li {
			flex: none;
		}

		a {
			display: inline-flex;
			align-items: center;
			gap: 0.35rem;
			min-height: 44px;
			box-sizing: border-box;
			padding: 0 0.9rem;
			border: 1px solid #2e2e33;
			border-radius: 999px;
			white-space: nowrap;
			overflow-wrap: normal;
		}

		.switch {
			align-self: flex-start;
			min-height: 44px;
			border: 0;
			padding: 0;
		}
	}
</style>
