<script lang="ts">
	import { onMount } from 'svelte';
	import { ENTRY_LABELS, entryLabelChip } from '$lib/dashboard/entryLabels';
	import ExampleStoryCard from './ExampleStoryCard.svelte';
	import { INVITE_ADDRESS } from './addresses';
	import { loadFeaturedStory, type FeaturedStory } from './featuredStory';

	/**
	 * The signed-out `/` (NEWS-457; the Main and PhoneLanding drawings). The copy is static, so the
	 * page loads with the API down. Its one API read is the featured story for the example card
	 * (NEWS-487, `GET /api/public/featured`): the card stays hidden until that answers, and is not
	 * shown at all on a 204, a 429, any other error or the API being down; the hero then stands
	 * alone. Sign in goes to the existing sign-in page; there is no sign-up (invite only).
	 */
	let featured = $state<FeaturedStory | null>(null);

	onMount(() => {
		let alive = true;
		void loadFeaturedStory().then((story) => {
			if (alive) featured = story;
		});
		return () => {
			alive = false;
		};
	});
</script>

<div class="landing">
	<header class="top">
		<strong class="name">informed-news</strong>
		<a class="dim how" href="/how-it-works">How this works</a>
		<a class="btn primary" href="/shell/sign-in">Sign in</a>
	</header>

	<div class="lead">
		<section class="hero" aria-label="Welcome">
			<div class="kicker">INVITE ONLY · EARLY TEST</div>
			<h1>Follow a few stories. See what changed since you last looked.</h1>
			<p class="lede">
				A living intelligence dossier for analysts, researchers and specialist writers. Each entry says what it rests on: a
				ruling, an official record, two outlets, one outlet, or a claim with nothing behind it. Sources are one tap away.
			</p>
			<div class="actions">
				<a class="btn primary" href="/shell/sign-in">Sign in</a>
				<a class="btn" href="/how-it-works#labels">How labels are set</a>
			</div>
			<p class="invite">
				Accounts are by invitation. No account? Ask for one at <span class="addr">{INVITE_ADDRESS}</span>
			</p>
		</section>
		{#if featured !== null}
			<ExampleStoryCard story={featured} />
		{/if}
	</div>

	<section class="steps" aria-label="How it works">
		<div class="box">
			<h2 class="h2">1 · Follow</h2>
			<p>Follow stories from a curated catalog. Each one updates in place as new evidence lands.</p>
		</div>
		<div class="box">
			<h2 class="h2">2 · Come back</h2>
			<p>Home shows which of your stories moved, with a count of new entries and a two-line summary of where each stands.</p>
		</div>
		<div class="box">
			<h2 class="h2">3 · Catch up and check</h2>
			<p>Read only what's new since your last visit. Every entry carries a label and its sources.</p>
		</div>
	</section>

	<section class="box labels" aria-label="The labels">
		<div class="h2 split">
			<h2 class="h2 bare">The eight labels</h2>
			<a class="more" href="/how-it-works#labels">What each one means ›</a>
		</div>
		<div class="chips">
			{#each ENTRY_LABELS as label (label)}
				{@const chip = entryLabelChip(label)}
				<span class="chip" data-tone={chip.tone}>{chip.text}</span>
			{/each}
		</div>
	</section>
</div>

<style>
	.landing {
		min-height: 100vh;
		box-sizing: border-box;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.5;
		padding: 1rem 1.5rem 2rem;
		display: flex;
		flex-direction: column;
		gap: 1.75rem;
		width: 100%;
		max-width: 1168px;
		margin: 0 auto;
	}

	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem 1.25rem;
		font-family: var(--font-mono);
		font-size: 13px;
		border-bottom: 1px solid #242428;
		padding-bottom: 0.6rem;
	}

	.name {
		margin-right: auto;
	}

	a {
		color: #ededed;
		text-decoration: none;
	}

	a:hover {
		color: #8fb3ff;
	}

	.dim {
		color: #8b8b93;
	}

	.how {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}

	.btn {
		font-family: var(--font-mono);
		font-size: 13px;
		min-height: 44px;
		padding: 0 14px;
		border-radius: 6px;
		border: 1px solid #3f3f46;
		background: transparent;
		color: #ededed;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
	}

	.btn.primary {
		background: #8fb3ff;
		border-color: #8fb3ff;
		color: #0a0a0b;
		font-weight: 600;
	}

	.btn.primary:hover {
		color: #0a0a0b;
		filter: brightness(1.08);
	}

	.lead {
		display: flex;
		flex-wrap: wrap;
		gap: 32px;
		align-items: flex-start;
	}

	.hero {
		flex: 1 1 380px;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding-top: 1.1rem;
		min-width: 0;
		border: 0;
	}

	.kicker {
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0.09em;
		color: #8b8b93;
	}

	h1 {
		margin: 0;
		font-size: 38px;
		line-height: 1.12;
		font-weight: 600;
		letter-spacing: -0.01em;
		max-width: 20em;
		overflow-wrap: anywhere;
	}

	.lede {
		margin: 0;
		color: #c4c4ca;
		font-size: 17px;
		max-width: 30em;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}

	.invite {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 12px;
		color: #8b8b93;
	}

	.addr {
		color: #ededed;
		overflow-wrap: anywhere;
	}

	.steps {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
		gap: 14px;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 12px 14px;
		min-width: 0;
	}

	.box p {
		margin: 0;
		font-size: 14px;
		color: #c4c4ca;
	}

	.h2 {
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
		margin: 0 0 8px;
		font-weight: 500;
	}

	.h2.split {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 8px;
		margin: 0 0 8px;
	}

	.h2.bare {
		margin: 0;
	}

	.more {
		color: #8fb3ff;
		letter-spacing: 0;
		text-transform: none;
		display: inline-flex;
		align-items: center;
		min-height: 32px;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		font-family: var(--font-mono);
	}

	.chip {
		font-family: var(--font-mono);
		font-size: 10px;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		max-width: 100%;
		overflow-wrap: anywhere;
	}

	.chip[data-tone='green'] {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.chip[data-tone='neutral'] {
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.chip[data-tone='amber'] {
		color: #e5a53d;
		border-color: #6b5228;
	}

	@media (max-width: 39.99rem) {
		.landing {
			padding: 0.75rem 1rem 1.5rem;
			gap: 1.1rem;
		}

		.lead {
			gap: 1.1rem;
		}

		h1 {
			font-size: 28px;
			line-height: 1.15;
		}

		.lede {
			font-size: 15px;
		}

		.actions {
			flex-direction: column;
			align-items: stretch;
		}

		.top .name {
			margin-right: auto;
		}

		.how {
			display: none;
		}
	}
</style>
