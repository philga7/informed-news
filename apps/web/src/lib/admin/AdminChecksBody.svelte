<script lang="ts">
	import { onMount } from 'svelte';
	import { ADMIN_CHECKS_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import MissingLinksBox from './MissingLinksBox.svelte';
	import { readMissingLinks, waitBriefly, type MissingLinkGroup } from './missingLinks';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import {
		UNAVAILABLE,
		agoText,
		checkNow,
		readChecks,
		skipCheck,
		whenText,
		type CheckChange,
		type CheckState,
		type ScheduledCheck,
	} from './adminChecksClient';

	/**
	 * The admin Checks page (NEWS-401, the AdminChecks and PhoneAdmin drawings): every story with a
	 * next check, as `npm run checks -- list` shows them, with Check now and Skip. A row is a table
	 * row on a wide screen and a card below 640px. Neither action changes who wrote the story.
	 */

	let checks = $state<ScheduledCheck[] | null>(null);
	/** NEWS-547: agents' new entries with no source link; a failed read keeps the last ones. */
	let missing = $state<MissingLinkGroup[]>([]);
	let failed = $state(false);
	let signedOut = $state(false);
	const signIn = signInHref(ADMIN_CHECKS_HREF);
	let loadSeq = 0;
	let now = $state(new Date());
	let busy = $state<string[]>([]);
	let done = $state<string | null>(null);
	let error = $state<string | null>(null);

	const ORDER: readonly CheckState[] = ['missed', 'late', 'due', 'upcoming'];
	const NAME: Record<CheckState, string> = { missed: 'Missed', late: 'Late', due: 'Due', upcoming: 'Upcoming' };

	const counts = $derived(
		ORDER.map((state) => ({ state, n: (checks ?? []).filter((check) => check.state === state).length })),
	);

	async function load(): Promise<void> {
		const mine = ++loadSeq;
		const linksRead = readMissingLinks().then((groups) => {
			if (groups !== null && mine === loadSeq) missing = groups;
		});
		const [read] = await Promise.all([readChecks(), checks === null ? waitBriefly(linksRead) : undefined]);
		if (mine !== loadSeq) return;
		now = new Date();
		if (read.kind === 'signed-out') {
			signedOut = true;
		} else if (read.kind === 'ready') {
			checks = read.checks;
			failed = false;
		} else if (checks === null) {
			failed = true;
		} else {
			// A change went through but the list could not be read again: say so, it may be stale.
			error = UNAVAILABLE;
		}
	}

	onMount(() => {
		void load();
	});

	async function change(check: ScheduledCheck, run: () => Promise<CheckChange>, words: string): Promise<void> {
		if (busy.includes(check.id)) return;
		busy = [...busy, check.id];
		error = null;
		done = null;
		const result = await run();
		busy = busy.filter((id) => id !== check.id);
		if (result.kind === 'signed-out') {
			signedOut = true;
		} else if (result.kind === 'refused') {
			error = result.message;
		} else {
			done = `✓ ${check.title}: ${words}`;
			await load();
		}
	}

	const checkNowFor = (check: ScheduledCheck): Promise<void> =>
		change(
			check,
			() => checkNow(check.id),
			check.agentName === null
				? 'next check set to now. It has no agent, so no agent will check it.'
				: `next check set to now. ${check.agentName} sees it on its next due read. Who wrote the story is unchanged.`,
		);

	const skip = (check: ScheduledCheck): Promise<void> =>
		change(
			check,
			() => skipCheck(check.id),
			'next check cleared. It is not checked until an agent sets one. Who wrote the story is unchanged.',
		);

	const ago = (check: ScheduledCheck): string => (check.state === 'upcoming' ? '' : agoText(check.nextCheckAt, now));
</script>

<div class="head">
	<h1 class="page">Checks</h1>
	<span class="count">same data as <span class="cmd">npm run checks -- list</span></span>
</div>

{#if signedOut}
	<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
{:else if failed}
	<p class="note">{UNAVAILABLE}</p>
{:else if checks === null}
	<LoadingStatus />
{:else}
	<MissingLinksBox groups={missing} {now} />
	<div class="counts">
		{#each counts as { state, n } (state)}
			<span class="count-chip {state}">{NAME[state]} {n}</span>
		{/each}
		<span class="legend">late = 1 h past due · missed = 24 h past due</span>
	</div>
	{#if error !== null}<p class="error" role="alert">{error}</p>{/if}
	{#if done !== null}<p class="done" role="status">{done}</p>{/if}
	{#if checks.length === 0}
		<p class="note">No stories have a next check.</p>
	{:else}
		<section class="box table-box" aria-label="Checks">
			<div class="scroll">
				<div class="table" role="table" aria-label="Checks">
					<div class="tr th" role="row">
						<span role="columnheader" class="c-state">State</span>
						<span role="columnheader" class="c-story">Story</span>
						<span role="columnheader" class="c-agent">Agent</span>
						<span role="columnheader" class="c-next">Next check</span>
						<span role="columnheader" class="c-last">Last check</span>
						<span role="columnheader" class="c-actions">Actions</span>
					</div>
					{#each checks as check (check.id)}
						<div class="tr" class:soon={check.state === 'upcoming'} role="row" data-check={check.id}>
							<span role="cell" class="c-state"><span class="chip {check.state}">{check.state.toUpperCase()}</span></span>
							<span role="cell" class="c-story">{check.title}</span>
							<span role="cell" class="c-agent">{check.agentName ?? 'no agent'}</span>
							<span role="cell" class="c-next"
								><span class="phone-lbl">next</span>{whenText(check.nextCheckAt, now)}{#if ago(check) !== ''}{' '}<span
										class="ago {check.state}">({ago(check)})</span
									>{/if}</span
							>
							<span role="cell" class="c-last"><span class="phone-lbl">last</span>{whenText(check.lastCheckedAt, now)}</span>
							<span role="cell" class="c-actions">
								<button
									type="button"
									class="btn"
									aria-disabled={busy.includes(check.id) ? 'true' : undefined}
									onclick={() => void checkNowFor(check)}>Check now</button
								>
								<button
									type="button"
									class="btn"
									aria-disabled={busy.includes(check.id) ? 'true' : undefined}
									onclick={() => void skip(check)}>Skip</button
								>
							</span>
						</div>
					{/each}
				</div>
			</div>
		</section>
	{/if}
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.5rem 1rem;
		margin: 0 0 0.9rem;
	}

	.head :global(h1.page) {
		margin: 0;
		font-size: 1.375rem;
	}

	.count,
	.legend,
	.phone-lbl {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	.cmd {
		color: #ededed;
	}

	.counts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0 0 0.875rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.count-chip {
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		padding: 0 12px;
		box-sizing: border-box;
		border: 1px solid #3f3f46;
		border-radius: 6px;
	}

	.legend {
		align-self: center;
		margin-left: auto;
	}

	.count-chip.missed {
		border-color: #f87171;
		color: #f87171;
	}

	.count-chip.late {
		border-color: #e5a53d;
		color: #e5a53d;
	}

	.count-chip.due {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		margin: 0 0 0.875rem;
		min-width: 0;
	}

	/* The shell frame draws a top rule on every section; these are boxes. */
	section.box {
		padding: 0;
		border-top: 1px solid #242428;
	}

	.note {
		margin: 0.75rem 0;
		color: #a1a1aa;
	}

	.error {
		margin: 0.5rem 0;
		color: #f87171;
		font-size: 0.875rem;
	}

	.done {
		margin: 0 0 0.875rem;
		padding: 0.625rem 0.75rem;
		border: 1px solid #2b6b50;
		background: #0d1712;
		border-radius: 8px;
		font-size: 0.8125rem;
		overflow-wrap: anywhere;
	}

	.scroll {
		overflow-x: auto;
	}

	.table {
		min-width: 820px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.tr {
		display: grid;
		grid-template-columns: 5.5rem minmax(0, 2fr) 7rem minmax(0, 1.6fr) 6.5rem 12rem;
		align-items: center;
		gap: 0 0.5rem;
		padding: 0.625rem 0.875rem;
		border-top: 1px solid #1d1d21;
	}

	.tr.th {
		border-top: 0;
		color: #8b8b93;
		font-weight: 500;
	}

	.tr.soon {
		color: #a6a6ad;
	}

	.c-story {
		font-family: var(--font-sans);
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	.c-actions {
		display: flex;
		justify-content: flex-end;
		gap: 6px;
	}

	.ago.missed {
		color: #f87171;
	}

	.ago.late {
		color: #e5a53d;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 36px;
		padding: 0 12px;
		box-sizing: border-box;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #ededed;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		cursor: pointer;
		white-space: nowrap;
	}

	.btn[aria-disabled='true'] {
		opacity: 0.55;
		cursor: default;
	}

	.chip {
		font-size: 0.625rem;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		white-space: nowrap;
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.chip.missed {
		color: #f87171;
		border-color: #6b2e2e;
	}

	.chip.late {
		color: #e5a53d;
		border-color: #6b5228;
	}

	.chip.due {
		color: #8fb3ff;
		border-color: #3a4a6b;
	}

	.phone-lbl {
		display: none;
	}

	/* PhoneAdmin: one card per check: state, title, then the times, then two 44px buttons. */
	@media (max-width: 39.99rem) {
		.legend {
			margin-left: 0;
			flex-basis: 100%;
		}

		.count-chip {
			min-height: 44px;
		}

		.box {
			background: transparent;
			border: 0;
		}

		section.box {
			border-top: 0;
		}

		.table {
			min-width: 0;
		}

		.tr.th,
		.c-agent {
			display: none;
		}

		.tr {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'state'
				'story'
				'next'
				'last'
				'actions';
			gap: 0.375rem;
			margin: 0 0 0.75rem;
			padding: 0.75rem 0.875rem;
			background: #111113;
			border: 1px solid #242428;
			border-radius: 10px;
		}

		.c-state {
			grid-area: state;
		}

		.c-story {
			grid-area: story;
		}

		.c-next {
			grid-area: next;
		}

		.c-last {
			grid-area: last;
		}

		.c-next,
		.c-last {
			font-size: 0.6875rem;
		}

		.phone-lbl {
			display: inline;
			margin-right: 0.5em;
			font-size: inherit;
		}

		.c-actions {
			grid-area: actions;
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0.5rem;
		}

		.btn {
			min-height: 44px;
		}
	}
</style>
