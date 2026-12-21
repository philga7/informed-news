<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { ADMIN_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import {
		UNAVAILABLE,
		accountsSummary,
		createUser,
		disableUser,
		enableUser,
		followsText,
		readUsers,
		resetPassword,
		shortDate,
		type AdminUser,
		type UserChange,
	} from './adminAccountsClient';

	/**
	 * The admin Accounts page (NEWS-463, the AdminAccounts and PhoneAdmin drawings): invite a
	 * reader (the generated password is shown once, with Copy), then every account with Reset
	 * password, Disable (after a confirmation) and Re-enable. A row is a table row on a wide
	 * screen and a card below 640px. The operator's own account has no actions.
	 */

	let users = $state<AdminUser[] | null>(null);
	let failed = $state(false);
	/** A 401 from any call: the session has ended. */
	let signedOut = $state(false);
	const signIn = signInHref(ADMIN_HREF);
	/** The Disable button that opened the question: focus goes back to it on Cancel or Escape. */
	let disableTrigger: HTMLElement | null = null;
	/** Numbers each list read, so an older answer never replaces a newer one. */
	let loadSeq = 0;

	let email = $state('');
	let name = $state('');
	let creating = $state(false);
	/** The one password on show: from the last create or reset. Never stored; replaced by the next. */
	let issued = $state<{ email: string; password: string; created: boolean } | null>(null);
	let copied = $state(false);
	/** A refusal or failure, beside the form or at the top of the table. */
	let formError = $state<string | null>(null);
	let tableError = $state<string | null>(null);
	/** Accounts with a change out: their buttons ignore taps until the answer is back. */
	let busy = $state<string[]>([]);
	let confirming = $state<AdminUser | null>(null);
	let cancelButton: HTMLButtonElement | null = $state(null);
	let issuedBox: HTMLElement | null = $state(null);

	const label = (user: AdminUser): string => (user.displayName.trim() === '' ? user.email : user.displayName);

	async function load(): Promise<void> {
		const mine = ++loadSeq;
		const read = await readUsers();
		if (mine !== loadSeq) return;
		if (read.kind === 'signed-out') {
			signedOut = true;
		} else if (read.kind === 'ready') {
			users = read.users;
			failed = false;
		} else if (users === null) {
			failed = true;
		} else {
			// A change went through but the list could not be read again: say so, it may be stale.
			tableError = UNAVAILABLE;
		}
	}

	onMount(() => {
		void load();
	});

	async function create(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (creating) return;
		creating = true;
		formError = null;
		issued = null;
		const sent = email.trim();
		const result = await createUser(sent, name.trim());
		creating = false;
		if (result.kind === 'signed-out') {
			signedOut = true;
			return;
		}
		if (result.kind === 'refused') {
			formError = result.message;
			return;
		}
		email = '';
		name = '';
		if (result.password !== null) await showIssued({ email: result.user?.email ?? sent, password: result.password, created: true });
		await load();
	}

	async function change(user: AdminUser, run: () => Promise<UserChange>): Promise<UserChange | null> {
		if (busy.includes(user.id)) return null;
		busy = [...busy, user.id];
		tableError = null;
		const result = await run();
		busy = busy.filter((id) => id !== user.id);
		if (result.kind === 'signed-out') signedOut = true;
		else if (result.kind === 'refused') tableError = result.message;
		return result;
	}

	async function showIssued(next: { email: string; password: string; created: boolean }): Promise<void> {
		issued = next;
		copied = false;
		await tick();
		// On a phone the box is above the card that was tapped: bring it into view.
		issuedBox?.scrollIntoView?.({ block: 'nearest' });
	}

	async function reset(user: AdminUser): Promise<void> {
		// A tap on a row with a change out does nothing, and leaves the password on show.
		if (busy.includes(user.id)) return;
		// Only the password for the action just taken is ever on screen.
		issued = null;
		const result = await change(user, () => resetPassword(user.id));
		if (result?.kind === 'done' && result.password !== null) {
			await showIssued({ email: user.email, password: result.password, created: false });
		}
	}

	async function askDisable(user: AdminUser, trigger: HTMLElement | null): Promise<void> {
		// The same as the other row buttons: a tap on a row with a change out does nothing.
		if (busy.includes(user.id)) return;
		disableTrigger = trigger;
		confirming = user;
		tableError = null;
		await tick();
		cancelButton?.focus();
	}

	async function closeConfirm(): Promise<void> {
		confirming = null;
		const trigger = disableTrigger;
		disableTrigger = null;
		await tick();
		if (trigger?.isConnected) trigger.focus();
	}

	async function disable(): Promise<void> {
		const user = confirming;
		if (user === null) return;
		const result = await change(user, () => disableUser(user.id));
		if (result === null || result.kind !== 'done') return;
		// Only the password for the action just taken stays on screen, and this one had none.
		issued = null;
		// Only close the question this answer was for: another may be open by now.
		const mine = confirming?.id === user.id;
		if (mine) confirming = null;
		disableTrigger = mine ? null : disableTrigger;
		await load();
		if (mine) {
			await tick();
			document.querySelector<HTMLElement>(`[data-account="${CSS.escape(user.email)}"] [data-enable]`)?.focus();
		}
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && confirming !== null) void closeConfirm();
	}

	async function enable(user: AdminUser): Promise<void> {
		const result = await change(user, () => enableUser(user.id));
		if (result?.kind !== 'done') return;
		issued = null;
		await load();
		// The focused Re-enable button is gone: focus goes to the row's new Disable (NEWS-485), unless
		// the operator has moved on (typing in the Invite form) while the change and the read ran.
		await tick();
		const row = document.querySelector<HTMLElement>(`[data-account="${CSS.escape(user.email)}"]`);
		const active = document.activeElement;
		if (active === null || active === document.body || row?.contains(active)) {
			row?.querySelector<HTMLElement>('[data-disable]')?.focus();
		}
	}

	async function copy(): Promise<void> {
		if (issued === null) return;
		try {
			await navigator.clipboard.writeText(issued.password);
			copied = true;
		} catch {
			// No clipboard: the password is on screen to select by hand.
			copied = false;
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="head">
	<h1 class="page">Accounts</h1>
	{#if users !== null}<span class="count">{accountsSummary(users)}</span>{/if}
</div>

<section class="box invite" aria-labelledby="invite-h">
	<h2 class="h2" id="invite-h">Invite a reader</h2>
	<form class="invite-form" onsubmit={(event) => void create(event)}>
		<label class="lbl"
			>Email<input type="email" required placeholder="name@example.com" autocomplete="off" bind:value={email} /></label
		>
		<label class="lbl"
			>Name<input type="text" required placeholder="Shown to you only" autocomplete="off" bind:value={name} /></label
		>
		<button type="submit" class="btn primary" aria-disabled={creating ? 'true' : undefined}>Create account</button>
	</form>
	{#if formError !== null}<p class="error" role="alert">{formError}</p>{/if}
	{#if issued !== null}
		<div class="issued" data-issued role="status" bind:this={issuedBox}>
			<span class="ok">{issued.created ? '✓ Created' : '✓ New password for'} {issued.email}</span>
			<span class="pw-line">Temporary password, shown once: <b class="pw" data-issued-password>{issued.password}</b></span>
			<button type="button" class="btn" onclick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
			<span class="hint"
				>Send it yourself (Signal, email). They can change it under Settings. The site keeps only its hash.</span
			>
		</div>
	{/if}
</section>

{#if signedOut}
	<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
{:else if failed}
	<p class="note">{UNAVAILABLE}</p>
{:else if users === null}
	<LoadingStatus />
{:else}
	{#if tableError !== null}<p class="error" role="alert">{tableError}</p>{/if}
	<section class="box table-box" aria-label="Accounts">
		<div class="scroll">
			<div class="table" role="table" aria-label="Accounts">
				<div class="tr th" role="row">
					<span role="columnheader" class="c-acct">Account</span>
					<span role="columnheader" class="c-status">Status</span>
					<span role="columnheader" class="c-created">Created</span>
					<span role="columnheader" class="c-follows">Follows</span>
					<span role="columnheader" class="c-actions">Actions</span>
				</div>
				{#each users as user (user.id)}
					<div class="tr" class:off={user.disabledAt !== null} role="row" data-account={user.email}>
						<span role="cell" class="c-acct"
							><span class="who">{label(user)}</span><span class="sub"
								>{user.email}{user.admin ? ' · admin' : ''}</span
							></span
						>
						<span role="cell" class="c-status"
							>{#if user.disabledAt === null}<span class="chip g">ACTIVE</span>{:else}<span class="chip n"
									>DISABLED {shortDate(user.disabledAt)}</span
								>{/if}</span
						>
						<span role="cell" class="c-created"><span class="phone-lbl">created</span>{shortDate(user.createdAt)}</span>
						<span role="cell" class="c-follows">{followsText(user)}</span>
						<span role="cell" class="c-actions">
							{#if user.admin}
								<span class="mine">your account</span>
							{:else if user.disabledAt !== null}
								<button
									type="button"
									class="btn"
									data-enable
									aria-disabled={busy.includes(user.id) ? 'true' : undefined}
									onclick={() => void enable(user)}>Re-enable</button
								>
							{:else}
								<button
									type="button"
									class="btn"
									aria-disabled={busy.includes(user.id) ? 'true' : undefined}
									onclick={() => void reset(user)}>Reset password</button
								>
								<button
									type="button"
									class="btn"
									data-disable
									aria-disabled={busy.includes(user.id) ? 'true' : undefined}
									onclick={(event) => void askDisable(user, event.currentTarget)}>Disable</button
								>
							{/if}
						</span>
					</div>
				{/each}
			</div>
		</div>
	</section>
{/if}

{#if confirming !== null}
	{@const target = confirming}
	<section class="box confirm" role="group" aria-labelledby="confirm-h" aria-describedby="confirm-p" data-disable-confirm>
		<strong id="confirm-h">Disable {label(target)}?</strong>
		<span class="confirm-text" id="confirm-p"
			>They're signed out on their next action and can't sign in again. Their follows and read places stay. Their private
			stories stay, and you can still see them.</span
		>
		<button type="button" class="btn" bind:this={cancelButton} onclick={() => void closeConfirm()}>Cancel</button>
		<button
			type="button"
			class="btn warn"
			aria-disabled={busy.includes(target.id) ? 'true' : undefined}
			onclick={() => void disable()}>Disable {label(target)}</button
		>
	</section>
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
	.hint,
	.sub,
	.mine,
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

	.invite-form {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
		align-items: flex-end;
	}

	.lbl {
		flex: 1 1 220px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	.lbl input {
		display: block;
		width: 100%;
		box-sizing: border-box;
		min-height: 40px;
		margin-top: 4px;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		color: #ededed;
		padding: 0 10px;
		font: inherit;
		font-size: 0.875rem;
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

	.btn.primary {
		min-height: 40px;
		background: #8fb3ff;
		border-color: #8fb3ff;
		color: #0a0a0b;
		font-weight: 600;
	}

	.btn.warn {
		border-color: #e5a53d;
		color: #e5a53d;
	}

	.error {
		margin: 0.5rem 0 0;
		color: #f87171;
		font-size: 0.875rem;
	}

	.note {
		margin: 0.75rem 0;
		color: #a1a1aa;
	}

	.issued {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.875rem;
		margin-top: 0.625rem;
		padding: 0.625rem 0.75rem;
		border: 1px solid #2b6b50;
		background: #0d1712;
		border-radius: 8px;
		min-width: 0;
	}

	.ok {
		color: #3fcf8e;
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}

	.pw-line {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.pw {
		background: #16161a;
		border: 1px solid #2e2e33;
		border-radius: 4px;
		padding: 2px 6px;
		letter-spacing: 0.04em;
		user-select: all;
	}

	.hint {
		flex-basis: 100%;
		font-size: 0.6875rem;
	}

	.table-box {
		padding: 0;
	}

	section.table-box {
		padding: 0;
	}

	.scroll {
		overflow-x: auto;
	}

	.table {
		min-width: 720px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.tr {
		display: grid;
		grid-template-columns: minmax(0, 2fr) 9rem 4.5rem minmax(0, 1.4fr) 14.5rem;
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

	.who {
		display: block;
		font-family: var(--font-sans);
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	.sub {
		display: block;
		overflow-wrap: anywhere;
	}

	.c-actions {
		display: flex;
		justify-content: flex-end;
		gap: 6px;
	}

	.c-actions .btn {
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

	.confirm {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
		align-items: center;
		border-color: #6b5228;
	}

	.confirm-text {
		flex: 1 1 300px;
		color: #c4c4ca;
		font-size: 0.8125rem;
	}

	/* PhoneAdmin: one card per account, the actions in a two-up grid of 44px buttons. */
	@media (max-width: 39.99rem) {
		.invite-form {
			flex-direction: column;
			align-items: stretch;
		}

		.lbl {
			flex: none;
		}

		.lbl input {
			min-height: 44px;
		}

		.btn {
			min-height: 44px;
		}

		.btn.primary {
			min-height: 44px;
		}

		.confirm .btn {
			flex: 1 1 8rem;
		}

		.table-box {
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
			grid-template-columns: auto minmax(0, 1fr) auto;
			grid-template-areas:
				'acct acct status'
				'created follows follows'
				'actions actions actions';
			gap: 0.5rem 0.375rem;
			margin: 0 0 0.75rem;
			padding: 0.75rem 0.875rem;
			background: #111113;
			border: 1px solid #242428;
			border-radius: 10px;
		}

		.c-acct {
			grid-area: acct;
		}

		.c-status {
			grid-area: status;
			align-self: start;
		}

		.c-created,
		.c-follows {
			font-size: 0.6875rem;
			color: #8b8b93;
		}

		.c-created {
			grid-area: created;
		}

		/* created, then follows after a dot, on one line. */
		.c-follows {
			grid-area: follows;
		}

		.c-follows::before {
			content: '· ';
		}

		.phone-lbl {
			display: inline;
			margin-right: 0.25em;
			font-size: inherit;
		}

		.c-actions {
			grid-area: actions;
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0.5rem;
		}

		.c-actions .btn {
			min-height: 44px;
		}

		.mine {
			padding: 0.25rem 0;
		}
	}
</style>
