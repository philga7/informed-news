<script lang="ts">
	import { onMount } from 'svelte';
	import { ADMIN_AGENTS_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import FeedsBox from './FeedsBox.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import {
		UNAVAILABLE,
		agentsSummary,
		lastWroteText,
		readAgents,
		setAgentEnabled,
		type AdminAgent,
	} from './adminAgentsClient';

	/**
	 * The admin Agents page (NEWS-465, the AdminAgents and PhoneAdmin drawings): every agent with
	 * its token state, when it last wrote, and Turn off / Turn on (the same token works again; no
	 * secret is shown). Making and rotating a token stay in the CLI. Integrations is an empty slot.
	 * A row is a table row on a wide screen and a card below 640px.
	 */

	let agents = $state<AdminAgent[] | null>(null);
	let failed = $state(false);
	/** A 401 from any call: the session has ended. */
	let signedOut = $state(false);
	const signIn = signInHref(ADMIN_AGENTS_HREF);
	let tableError = $state<string | null>(null);
	/** Agents with a change out: their buttons ignore taps until the answer is back. */
	let busy = $state<string[]>([]);

	async function load(): Promise<void> {
		const read = await readAgents();
		if (read.kind === 'signed-out') signedOut = true;
		else if (read.kind === 'ready') agents = read.agents;
		// A failed re-read keeps the table on screen, with the error above it (as Categories does).
		else if (agents === null) failed = true;
		else tableError = UNAVAILABLE;
	}

	onMount(() => {
		void load();
	});

	async function toggle(agent: AdminAgent): Promise<void> {
		if (busy.includes(agent.name)) return;
		busy = [...busy, agent.name];
		tableError = null;
		const result = await setAgentEnabled(agent.name, !agent.enabled);
		busy = busy.filter((name) => name !== agent.name);
		if (result.kind === 'signed-out') {
			signedOut = true;
		} else if (result.kind === 'refused') {
			tableError = result.message;
		} else if (result.agent !== null) {
			const next = result.agent;
			agents = (agents ?? []).map((row) => (row.id === next.id ? next : row));
		} else {
			// The change went through but the row did not come back: read the list again, unless
			// another change is out (the read could overwrite its newer row).
			if (busy.length === 0) await load();
		}
	}
</script>

<div class="head">
	<h1 class="page">Agents</h1>
	{#if agents !== null}<span class="count">{agentsSummary(agents)}</span>{/if}
</div>

{#if signedOut}
	<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
{:else if failed}
	<p class="note">{UNAVAILABLE}</p>
{:else if agents === null}
	<LoadingStatus />
{:else}
	{#if tableError !== null}<p class="error" role="alert">{tableError}</p>{/if}
	<section class="box table-box">
		<div class="scroll">
			<div class="table" role="table" aria-label="Agents">
				<div class="tr th" role="row">
					<span role="columnheader" class="c-agent">Agent</span>
					<span role="columnheader" class="c-token">Token</span>
					<span role="columnheader" class="c-wrote">Last wrote</span>
					<span role="columnheader" class="c-actions"><span class="sr">Actions</span></span>
				</div>
				{#each agents as agent (agent.id)}
					<div class="tr" class:off={!agent.enabled} role="row" data-agent={agent.name}>
						<span role="cell" class="c-agent">{agent.name}</span>
						<span role="cell" class="c-token"
							>{#if agent.enabled}<span class="chip g">ON</span>{:else}<span class="chip n">OFF</span>{/if}</span
						>
						<span role="cell" class="c-wrote"
							><span class="phone-lbl">last wrote</span>{lastWroteText(agent.lastWroteAt)}</span
						>
						<span role="cell" class="c-actions">
							<button
								type="button"
								class="btn"
								data-toggle
								aria-label={`${agent.enabled ? 'Turn off' : 'Turn on'} ${agent.name}`}
								aria-disabled={busy.includes(agent.name) ? 'true' : undefined}
								onclick={() => void toggle(agent)}>{agent.enabled ? 'Turn off' : 'Turn on'}</button
							>
						</span>
					</div>
				{/each}
			</div>
			{#if agents.length === 0}
				<p class="empty">No agents yet.</p>
			{/if}
		</div>
		<p class="cli">
			Making a token and rotating one stay in the CLI (<span class="cmd">npm run agents -- add | rotate</span>), because
			the secret is shown once and should never pass through a browser.
		</p>
	</section>
{/if}

{#if !signedOut}<FeedsBox settled={agents !== null || failed} />{/if}

<section class="box integrations" id="integrations" aria-labelledby="integrations-h" data-integrations-slot>
	<h2 class="h2" id="integrations-h">Integrations · slot</h2>
	<div class="slot"><span class="slot-name">+ next sidecar</span><span>one card per sidecar</span></div>
</section>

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
	.phone-lbl {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0.875rem;
		margin: 0 0 0.875rem;
		min-width: 0;
	}

	/* The shell frame draws a top rule on every section; these are boxes. */
	section.box {
		padding: 0.75rem 0.875rem;
		border-top: 1px solid #242428;
	}

	.h2 {
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
		margin: 0 0 0.5rem;
		font-weight: 500;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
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
	}

	.btn[aria-disabled='true'] {
		opacity: 0.55;
		cursor: default;
	}

	.error {
		margin: 0.5rem 0;
		color: #f87171;
		font-size: 0.875rem;
	}

	.note {
		margin: 0.75rem 0;
		color: #a1a1aa;
	}

	.empty {
		margin: 0;
		padding: 0.625rem 0.875rem;
		border-top: 1px solid #1d1d21;
		color: #8b8b93;
	}

	.table-box,
	section.table-box {
		padding: 0;
	}

	.scroll {
		overflow-x: auto;
	}

	.table {
		min-width: 560px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.tr {
		display: grid;
		grid-template-columns: minmax(0, 2fr) 6rem minmax(0, 1.4fr) 7rem;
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

	.tr.off {
		color: #8b8b93;
	}

	.c-agent {
		overflow-wrap: anywhere;
	}

	.c-actions {
		display: flex;
		justify-content: flex-end;
	}

	.c-actions .btn {
		white-space: nowrap;
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.chip {
		font-size: 0.625rem;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		white-space: nowrap;
	}

	.chip.g {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.chip.n {
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.phone-lbl {
		display: none;
	}

	.cli {
		margin: 0;
		padding: 0.625rem 0.875rem;
		border-top: 1px solid #1d1d21;
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		color: #8b8b93;
	}

	.cmd {
		color: #ededed;
	}

	.slot {
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-width: 22rem;
		padding: 0.875rem;
		border: 1px dashed #3f3f46;
		border-radius: 10px;
		color: #8b8b93;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.slot-name {
		color: #ededed;
	}

	/* PhoneAdmin: one card per row, the action a 44px button. Integrations is wide screens only. */
	@media (max-width: 39.99rem) {
		.integrations {
			display: none;
		}

		.btn {
			min-height: 44px;
		}

		.table-box,
		section.table-box {
			background: transparent;
			border: 0;
		}

		.table {
			min-width: 0;
		}

		.tr.th {
			display: none;
		}

		.tr {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas:
				'agent token'
				'wrote wrote'
				'actions actions';
			gap: 0.5rem 0.375rem;
			margin: 0 0 0.75rem;
			padding: 0.75rem 0.875rem;
			background: #111113;
			border: 1px solid #242428;
			border-radius: 10px;
		}

		.c-agent {
			grid-area: agent;
			font-family: var(--font-sans);
			font-size: 0.875rem;
		}

		.c-token {
			grid-area: token;
			align-self: start;
		}

		.c-wrote {
			grid-area: wrote;
			font-size: 0.6875rem;
			color: #8b8b93;
		}

		.phone-lbl {
			display: inline;
			margin-right: 0.25em;
			font-size: inherit;
		}

		.c-actions {
			grid-area: actions;
			display: grid;
			justify-content: stretch;
		}

		.cli {
			border: 1px solid #242428;
			border-radius: 10px;
			background: #111113;
		}
	}
</style>
