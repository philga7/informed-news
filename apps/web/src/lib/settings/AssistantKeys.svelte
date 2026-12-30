<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { mcpUrl } from '$lib/api/apiUrl';
	import {
		KEY_NAME_MAX,
		claudeCodeCommand,
		endKey,
		keyLine,
		makeKey,
		readKeys,
		type AssistantKey,
	} from './assistantKeysClient';

	/**
	 * The "AI assistants" box in Settings (NEWS-544, NEWS-545, their approved drawings): the address
	 * that connects Claude's own apps, an access key for other tools, and one list of both, with when
	 * each was last used and a way to turn it off. Nothing is drawn until the server has listed
	 * the keys, so an account without assistant access never sees the box. A new key is on screen
	 * until the page is left; the server can't show it again.
	 */
	let { emailSignIn, onSignedOut }: { emailSignIn: boolean; onSignedOut: () => void } = $props();

	let keys = $state<AssistantKey[] | null>(null);
	let name = $state('');
	let making = $state(false);
	let ending = $state(false);
	let error = $state<string | null>(null);
	let made = $state<{ id: string; name: string; secret: string } | null>(null);
	let copied = $state<'key' | 'command' | 'address' | null>(null);
	/** No clipboard: the whole command is shown, to select by hand. */
	let copyFailed = $state(false);
	let addressCopyFailed = $state(false);
	let confirming = $state<AssistantKey | null>(null);

	let heading = $state<HTMLElement>();
	let cancelButton = $state<HTMLButtonElement>();
	let endTrigger: HTMLElement | null = null;

	const command = $derived(made === null ? '' : claudeCodeCommand(mcpUrl(), made.secret));
	const commandShown = $derived(
		made === null || copyFailed ? command : claudeCodeCommand(mcpUrl(), `${made.secret.slice(0, 9)}…`),
	);

	async function make(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (making) return;
		const wanted = name.trim();
		if (wanted === '') {
			error = 'Give the key a name, such as the tool or computer it is for.';
			return;
		}
		making = true;
		error = null;
		const result = await makeKey(wanted);
		making = false;
		if (result.kind === 'signed-out') return onSignedOut();
		if (result.kind === 'refused') {
			error = result.message;
			return;
		}
		made = { id: result.key.id, name: result.key.name, secret: result.secret };
		copied = null;
		copyFailed = false;
		name = '';
		keys = [result.key, ...(keys ?? [])];
	}

	async function copy(what: 'key' | 'command' | 'address'): Promise<void> {
		const text = { key: made?.secret ?? '', command, address: mcpUrl() }[what];
		if (what === 'address') addressCopyFailed = false;
		try {
			await navigator.clipboard.writeText(text);
			copied = what;
		} catch {
			copied = null;
			if (what === 'address') addressCopyFailed = true;
			else copyFailed = true;
		}
	}

	async function ask(key: AssistantKey, trigger: HTMLElement): Promise<void> {
		if (ending) return;
		endTrigger = trigger;
		confirming = key;
		error = null;
		await tick();
		cancelButton?.focus();
	}

	async function closeConfirm(): Promise<void> {
		if (ending) return;
		confirming = null;
		await tick();
		if (endTrigger?.isConnected) endTrigger.focus();
	}

	async function end(): Promise<void> {
		const key = confirming;
		if (key === null || ending) return;
		ending = true;
		const result = await endKey(key);
		ending = false;
		if (result.kind === 'signed-out') return onSignedOut();
		if (result.kind === 'refused') {
			error = result.message;
			return;
		}
		confirming = null;
		keys = (keys ?? []).filter((other) => other.id !== key.id);
		if (made?.id === key.id) made = null;
		// The focused button is gone.
		await tick();
		heading?.focus();
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && confirming !== null) void closeConfirm();
	}

	onMount(() => {
		void readKeys().then((read) => (keys = read));
	});
</script>

<svelte:window onkeydown={onKeydown} />

{#if keys !== null}
	<div class="box" data-settings-box="assistants">
		<div class="box-head">
			<h2 class="page-h2" tabindex="-1" bind:this={heading}>AI assistants</h2>
			<span class="aside">read only</span>
		</div>
		<p class="intro">
			An AI assistant can read the site's shared stories, with their labels and links. It can't change anything, and it
			never sees private stories.
		</p>
		<h3>Claude on the web, computer and phone</h3>
		<p class="how">In Claude, add a custom connector with this address. Claude then sends you here to allow it.</p>
		<div class="address">
			<b data-assistant-address>{mcpUrl()}</b>
			<button type="button" class="btn" onclick={() => void copy('address')}
				>{copied === 'address' ? 'Copied' : 'Copy address'}</button
			>
			{#if addressCopyFailed}<span class="hint" role="status">Couldn't copy. Select the text instead.</span>{/if}
		</div>
		<h3>Claude Code and other tools</h3>
		<p class="how">Make an access key and give it to the tool.</p>
		{#if emailSignIn}
			<form class="make" onsubmit={(event) => void make(event)} novalidate>
				<label class="key-field"
					>Name<input
						type="text"
						placeholder="Claude Code on my laptop"
						autocomplete="off"
						maxlength={KEY_NAME_MAX}
						bind:value={name}
					/></label
				>
				<button type="submit" class="btn primary" aria-disabled={making ? 'true' : undefined}>Make a key</button>
			</form>
		{:else}
			<p class="nothing">Sign in with your email to make a key or turn one off.</p>
		{/if}
		{#if error !== null}<p class="error" role="alert">{error}</p>{/if}
		{#if made !== null}
			<div class="made" role="status">
				<span class="ok">✓ Key made: {made.name}</span>
				<div class="line">
					<span class="what">Your key, shown once<b data-new-key>{made.secret}</b></span>
					<button type="button" class="btn" onclick={() => void copy('key')}>{copied === 'key' ? 'Copied' : 'Copy key'}</button>
				</div>
				<div class="line">
					<span class="what">To add it to Claude Code, run this<b data-command class:short={commandShown !== command}>{commandShown}</b></span>
					<button type="button" class="btn" onclick={() => void copy('command')}
						>{copied === 'command' ? 'Copied' : 'Copy command'}</button
					>
				</div>
				{#if copyFailed}<span class="hint">Couldn't copy. Select the text instead.</span>{/if}
				<span class="hint">Copy it now. The site keeps only a fingerprint of it, so it can't show it again.</span>
			</div>
		{/if}
		{#if keys.length === 0}
			<p class="none">Nothing is connected yet.</p>
		{:else}
			<ul class="keys">
				{#each keys as key (key.id)}
					<li class="row" data-key={key.id}>
						<div class="row-text">
							<div class="row-label">{key.name}</div>
							<div class="row-note">{keyLine(key, new Date())}</div>
						</div>
						{#if emailSignIn}
							<button
								type="button"
								class="btn"
								aria-label="Turn off {key.name}"
								onclick={(event) => void ask(key, event.currentTarget)}>Turn off</button
							>
						{/if}
					</li>
				{/each}
			</ul>
			{#if confirming !== null}
				<div class="confirm" role="group" aria-labelledby="end-key-h" aria-describedby="end-key-p">
					<strong id="end-key-h">Turn off {confirming.name}?</strong>
					<span class="confirm-text" id="end-key-p"
						>It stops working right away. To connect again, {confirming.kind === 'key'
							? 'make a new key'
							: 'connect it in Claude again'}.</span
					>
					<button type="button" class="btn" bind:this={cancelButton} onclick={() => void closeConfirm()}>Cancel</button>
					<button type="button" class="btn warn" aria-disabled={ending ? 'true' : undefined} onclick={() => void end()}
						>Turn off</button
					>
				</div>
			{/if}
			<p class="foot">Changing your password turns off all of these.</p>
		{/if}
	</div>
{/if}

<style>
	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0.875rem;
		margin: 0 0 1rem;
		max-width: 55rem;
		min-width: 0;
	}

	.box-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.25rem 0.5rem;
	}

	.box-head .page-h2 {
		margin-bottom: 0.5rem;
	}

	.page-h2:focus {
		outline: none;
	}

	.aside,
	.foot,
	.hint,
	.what,
	.key-field {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		line-height: 1.5;
		color: #8b8b93;
	}

	.intro {
		margin: 0 0 0.75rem;
		font-size: 0.875rem;
		line-height: 1.5;
		color: #c4c4ca;
	}

	h3 {
		margin: 0 0 0.25rem;
		font-size: 0.9375rem;
		font-weight: 500;
	}

	.how {
		margin: 0 0 0.5rem;
		font-size: 0.875rem;
		line-height: 1.5;
		color: #c4c4ca;
	}

	.address {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem 0.625rem;
		margin-bottom: 1.125rem;
	}

	.address b {
		min-width: 0;
		font-family: var(--font-mono);
		font-size: 0.8125rem;
		font-weight: 400;
		line-height: 1.5;
		overflow-wrap: anywhere;
		user-select: all;
	}

	.make {
		display: flex;
		align-items: flex-end;
		gap: 0.625rem;
	}

	.key-field {
		flex: 1 1 auto;
		max-width: 22.5rem;
		min-width: 0;
	}

	.key-field input {
		display: block;
		width: 100%;
		box-sizing: border-box;
		min-height: 44px;
		margin-top: 0.25rem;
		padding: 0 0.625rem;
		font: inherit;
		font-size: 0.875rem;
		color: #ededed;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
	}

	.btn {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		min-height: 44px;
		padding: 0 0.875rem;
		white-space: nowrap;
		color: #ededed;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		cursor: pointer;
	}

	.btn.primary {
		font-weight: 600;
		color: #0a0a0b;
		background: #8fb3ff;
		border-color: #8fb3ff;
	}

	.btn.warn {
		color: #f0c674;
		border-color: #8f6a2a;
	}

	.btn[aria-disabled='true'] {
		opacity: 0.6;
		cursor: default;
	}

	.error {
		margin: 0.5rem 0 0;
		font-size: 0.875rem;
		color: #f87171;
	}

	.nothing {
		margin: 0.25rem 0;
		color: #a1a1aa;
	}

	.made {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin-top: 0.75rem;
		padding: 0.75rem;
		border: 1px solid #2b6b50;
		border-radius: 8px;
		min-width: 0;
	}

	.ok {
		font-family: var(--font-mono);
		font-size: 0.8125rem;
		color: #3fcf8e;
		overflow-wrap: anywhere;
	}

	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem 0.625rem;
	}

	.what {
		flex: 1 1 0;
		min-width: 0;
	}

	.what b {
		display: block;
		font-size: 0.8125rem;
		font-weight: 500;
		color: #ededed;
		overflow-wrap: anywhere;
		user-select: all;
	}

	/* The key is cut short here, so a command selected by hand would not work. */
	.what b.short {
		user-select: none;
	}

	.none {
		margin: 0.75rem 0 0;
		padding-top: 0.625rem;
		border-top: 1px solid #1d1d21;
		font-size: 0.875rem;
		color: #a1a1aa;
	}

	.keys {
		list-style: none;
		margin: 0.75rem 0 0;
		padding: 0;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.625rem 0;
		border-top: 1px solid #1d1d21;
	}

	.row-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.row-label {
		font-weight: 500;
	}

	.row-note {
		font-size: 0.8125rem;
		color: #8b8b93;
	}

	.confirm {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.625rem;
		margin: 0 0 0.625rem;
		padding: 0.75rem;
		border: 1px solid #6b5228;
		border-radius: 8px;
	}

	.confirm strong {
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	.confirm-text {
		flex: 1 1 16rem;
		font-size: 0.8125rem;
		color: #c4c4ca;
	}

	.foot {
		margin: 0;
		padding-top: 0.625rem;
		border-top: 1px solid #1d1d21;
	}

	@media (max-width: 39.99rem) {
		.make {
			flex-direction: column;
			align-items: stretch;
		}

		.key-field {
			max-width: none;
		}

		.what {
			flex-basis: 100%;
		}

		.address .btn,
		.line .btn {
			width: 100%;
		}
	}
</style>
