<script lang="ts">
	import LiveChip, { type LiveStatus } from './LiveChip.svelte';
	import SearchPalette from './SearchPalette.svelte';
	import { onMount, type Snippet } from 'svelte';
	import type { BriefStatus } from '$lib/brief/briefClient';
	import FetchStatus from '$lib/dashboard/FetchStatus.svelte';
	import { dateLine, headerParts, type HeaderUpdates } from './headerTimes';
	import { ADMIN_HREF, SETTINGS_HREF, SHELL_NAV, type ShellPage } from './shellNav';

	/**
	 * The header on every shell page (NEWS-340): name, main links, a status dot with the
	 * update times, Refresh, and the date line, as the Round 2 mockup draws it. The page
	 * that owns the refresh passes `status`, `running` and `onRefresh`; without a status
	 * the dot, times and Refresh are left out. `children` holds the refresh messages.
	 */
	interface Props {
		current?: ShellPage | null;
		status?: BriefStatus | null;
		updates?: HeaderUpdates | null;
		running?: boolean;
		onRefresh?: () => void;
		/** NEWS-445: Refresh spends the admin's budget, so only the admin sees it. */
		canRefresh?: boolean;
		/** NEWS-463: the operator's Admin link. Signed in as the admin only; everyone else has no link. */
		showAdmin?: boolean;
		/** Home's live-push chip (NEWS-384). Other pages pass nothing and keep the slot empty. */
		live?: LiveStatus | null;
		/** Signed in: the Search button and ⌘K / Ctrl-K (NEWS-387). Signed out has neither. */
		signedIn?: boolean;
		/**
		 * NEWS-403: a status row is on its way (the watch hasn't read yet, or the page's own read
		 * isn't ready). On a phone its folded times line gets its room now, so the header doesn't
		 * grow when it lands.
		 */
		reserveStatus?: boolean;
		/** NEWS-462: the page's read says the news service can't be reached; the header says so. */
		cantReach?: boolean;
		children?: Snippet;
	}

	let {
		current = null,
		status = null,
		updates = null,
		running = false,
		onRefresh = () => {},
		canRefresh = false,
		showAdmin = false,
		live = null,
		signedIn = false,
		reserveStatus = false,
		cantReach = false,
		children,
	}: Props = $props();

	/**
	 * NEWS-387: the Search button opens the search overlay, as does ⌘K on a Mac or Ctrl-K
	 * elsewhere, on any shell page. The handler acts on that chord only, even in a text field
	 * (it is not a typing key), and never on any other key. Closing puts focus back where it was, or on the button.
	 */
	let searchOpen = $state(false);
	let searchButton: HTMLButtonElement | null = $state(null);
	let returnFocus: HTMLElement | null = null;
	/** "⌘K" on a Mac, "Ctrl K" elsewhere; drawn after mount. */
	let shortcut = $state('');

	function openSearch(): void {
		if (searchOpen) return;
		const focused = document.activeElement;
		returnFocus = focused instanceof HTMLElement && focused !== document.body ? focused : searchButton;
		searchOpen = true;
	}

	function closeSearch(): void {
		if (!searchOpen) return;
		searchOpen = false;
		const target = returnFocus?.isConnected ? returnFocus : searchButton;
		returnFocus = null;
		target?.focus();
	}

	/** On a Mac only ⌘K: Ctrl-K there deletes to the end of the line in a text field. */
	let mac = $state(false);

	function onWindowKeydown(event: KeyboardEvent): void {
		if (!signedIn || event.defaultPrevented || event.altKey || event.shiftKey) return;
		const chord = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		// `code` too, so the chord works on a keyboard layout whose K key types another letter.
		if (!chord || (event.key.toLowerCase() !== 'k' && event.code !== 'KeyK')) return;
		event.preventDefault();
		openSearch();
	}

	$effect(() => {
		// Signing out (or a page that loses its status) closes the overlay.
		if (!signedIn && searchOpen) {
			searchOpen = false;
			returnFocus = null;
		}
	});

	/**
	 * The clock ticks on the minute boundary (not 60s after mount), so the date line never
	 * runs behind, and reads again when a tab left hidden becomes visible (NEWS-366).
	 */
	let now = $state(new Date());
	/**
	 * The server runs in UTC, so it draws no clock text (a UTC time would flash until the page
	 * loads). The date line and the update times fill in after mount, in the viewer's zone (NEWS-372).
	 */
	let mounted = $state(false);
	onMount(() => {
		now = new Date();
		mounted = true;
		mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
		shortcut = mac ? '⌘K' : 'Ctrl K';
		let timer: ReturnType<typeof setTimeout> | null = null;
		const tick = (): void => {
			now = new Date();
			timer = setTimeout(tick, 60_000 - (Date.now() % 60_000));
		};
		const onVisible = (): void => {
			if (document.visibilityState !== 'visible') return;
			if (timer !== null) clearTimeout(timer);
			tick();
		};
		timer = setTimeout(tick, 60_000 - (Date.now() % 60_000));
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			if (timer !== null) clearTimeout(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});
	const parts = $derived(
		mounted
			? headerParts(
					{
						storiesAt: updates?.storiesAt ?? null,
						cfpAt: updates?.cfpAt ?? null,
						alertsAt: updates?.alertsAt ?? null,
						nextAt: status?.nextAt ?? null,
					},
					now,
				)
			: [],
	);
	const dot = $derived(
		running || status?.running
			? 'running'
			: status?.lastFetchOk === true
				? 'ok'
				: status?.lastFetchOk === false
					? 'failed'
					: 'none',
	);
	/**
	 * NEWS-344: on a phone the times fold to one short line that opens for the rest
	 * (PhoneHome). "Updated <stories> · next <run>"; the line opens to CFP, weather
	 * alerts and the date. Wide screens show everything and no toggle.
	 */
	let timesOpen = $state(false);
	const SHORT_LABELS: Record<string, string> = { 'Stories updated': 'Updated', next: 'next' };
	const shortLine = $derived(
		parts
			.filter((part) => part.label in SHORT_LABELS)
			.map((part) => `${SHORT_LABELS[part.label]} ${part.text}`)
			.join(' · ') || 'Update times',
	);

	const dotLabel = $derived(
		{ running: 'Refreshing', ok: 'Last run succeeded', failed: 'Last run failed', none: 'No run yet' }[dot],
	);
</script>

<svelte:window onkeydown={onWindowKeydown} />

<header class="shell-header" data-times-open={timesOpen ? 'true' : 'false'}>
	<div class="top">
		<!-- Bare on purpose: CI's container check looks for exactly <h1>Informed News</h1>. -->
		<h1>Informed News</h1>
		<p class="brand"><a href="/">informed-news</a></p>
		<nav aria-label="Main">
			{#each SHELL_NAV as link (link.page)}
				<a href={link.href} aria-current={current === link.page ? 'page' : undefined}>{link.label}</a>
			{/each}
		</nav>
		<!-- NEWS-382 left this slot; NEWS-387 fills it with the Search button when signed in. -->
		{#if signedIn}
			<span class="slot slot-search filled" data-header-slot="search">
				<button
					type="button"
					class="search-btn"
					aria-label="Search"
					bind:this={searchButton}
					aria-haspopup="dialog"
					aria-expanded={searchOpen ? 'true' : 'false'}
					aria-keyshortcuts={shortcut === '' ? undefined : mac ? 'Meta+K' : 'Control+K'}
					onclick={openSearch}
				>
					<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"
						><circle cx="7" cy="7" r="5"></circle><path d="M11 11l3.5 3.5"></path></svg
					><span class="search-word">Search</span>{#if shortcut}<kbd aria-hidden="true">{shortcut}</kbd>{/if}
				</button>
				<!-- NEWS-460: the reader's Settings, beside Search: it lands with it, so nothing else moves. -->
				<a
					class="settings-link"
					href={SETTINGS_HREF}
					aria-current={current === 'settings' ? 'page' : undefined}
					data-header-settings
					><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"
						><circle cx="8" cy="8" r="2.2"></circle><path
								d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"
						></path></svg
					><span class="settings-word">Settings</span></a
				>
				{#if showAdmin}
					<!-- NEWS-463: the operator's Admin button (AdminAccounts, PhoneAdmin), beside Settings. -->
					<a class="admin-link" href={ADMIN_HREF} aria-current={current === 'admin' ? 'page' : undefined} data-header-admin>Admin</a>
				{/if}
			</span>
		{:else}
			<span class="slot slot-search" data-header-slot="search" aria-hidden="true"></span>
		{/if}
		{#if cantReach}
			<span class="cant-reach" data-cant-reach>● can't reach</span>
		{/if}
		{#if status}
			<div class="status">
				<span class="dot" data-state={dot} title={dotLabel} aria-hidden="true"></span>
				<button
					type="button"
					class="times-toggle"
					data-times-fold
					aria-expanded={timesOpen ? 'true' : 'false'}
					aria-controls="shell-header-times"
					onclick={() => (timesOpen = !timesOpen)}
				>
					<span class="dot" data-state={dot} aria-hidden="true"></span>
					<span>{shortLine}</span>
					<span class="caret" aria-hidden="true">{timesOpen ? '▴' : '▾'}</span>
				</button>
				{#if parts.length > 0}
					<p class="times" id="shell-header-times">
						{#each parts as part, index (part.label)}
							<span class="part" data-short={part.label in SHORT_LABELS ? 'true' : undefined}
								>{#if index > 0}<span class="sep" aria-hidden="true">{' · '}</span>{/if}<span class="lbl-long"
										>{part.label}</span
									><span class="lbl-short">{part.short}</span>{' '}<time
									datetime={part.iso}>{part.text}</time
								></span
							>
						{/each}
					</p>
				{/if}
				<!-- NEWS-382 left this slot; NEWS-384 fills it on Home with the live-push chip. -->
				{#if live}
					<span class="slot slot-live filled" data-header-slot="live"><LiveChip status={live} /></span>
				{:else}
					<span class="slot slot-live" data-header-slot="live" aria-hidden="true"></span>
				{/if}
				<span class="fetch">
					<FetchStatus
						running={running || status.running}
						runningSince={status.runningSince}
						lastFetchAt={status.lastFetchAt}
						lastFetchOk={status.lastFetchOk}
						keysOn={status.keysOn}
						onRefresh={canRefresh ? onRefresh : undefined}
					/>
				</span>
			</div>
		{:else if reserveStatus}
			<span class="status-reserve" data-status-reserve aria-hidden="true"></span>
		{/if}
	</div>
	<p class="date">{mounted ? dateLine(now) : '\u00a0'}</p>
	{@render children?.()}
</header>

{#if searchOpen && signedIn}
	<SearchPalette onClose={closeSearch} />
{/if}

<style>
	.cant-reach {
		font-family: var(--font-mono);
		font-size: 12px;
		color: #e5a53d;
		margin-left: auto;
		white-space: nowrap;
	}

	.shell-header {
		padding-bottom: 0.9rem;
		border-bottom: 1px solid #242428;
	}

	/* NEWS-390: the Round 4 Main artboard's 13px brand and links, and 14px between the row's parts
	   (the drawing's 20px leaves the widest real row, with the weekday on "next",
	   OFF · AS OF 10:42 PM in the chip and "Ctrl K" on Search, about 50px short at 1280). The row is as tall as the drawn
	   32px buttons from the first paint, so the status row landing later neither grows the header
	   nor moves the nav. */
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.875rem;
		min-height: 2rem;
	}

	.top,
	.fetch {
		position: relative;
	}

	/* Anchored at the top left of its box, so the hidden text never widens the page (NEWS-315). */
	.top > :global(h1),
	.fetch :global(p) {
		position: absolute;
		top: 0;
		left: 0;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}

	.brand {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.8125rem;
		font-weight: 600;
		color: #ededed;
	}

	/* The name is a link home that looks the same as the plain name did. */
	.brand a {
		color: inherit;
		text-decoration: none;
	}

	nav {
		display: flex;
		gap: 1rem;
	}

	/* NEWS-382: the Search slot takes the nav's old margin, so the status line keeps its place. */
	.slot-search {
		margin-right: auto;
	}

	.slot {
		display: block;
		flex: none;
	}

	/* NEWS-387: the Main artboard's Search button, 32px like Refresh. */
	.search-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		min-height: 2rem;
		padding: 0 0.625rem;
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a6a6ad;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		cursor: pointer;
	}

	.search-btn:hover {
		color: #ededed;
	}

	.search-btn kbd {
		font: inherit;
		font-size: 0.6875rem;
		border: 1px solid #34343a;
		border-radius: 4px;
		padding: 0 0.25rem;
	}

	/* NEWS-460: Search and Settings side by side in the one slot. */
	.slot-search.filled {
		display: flex;
		align-items: center;
		gap: 0.375rem;
	}

	/* NEWS-460: the Settings link. The 1280 row has no room left (a gear there wraps the times
	   line), so on a wide screen it is a small word at the right end of the date line, out of the
	   row's flow: it takes no width and moves nothing when it lands. A phone has a 44px gear beside Search. */
	.settings-link {
		position: absolute;
		top: calc(100% + 0.4rem);
		right: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
		text-decoration: none;
	}

	.settings-link svg {
		display: none;
	}

	.settings-link:hover,
	.settings-link[aria-current='page'] {
		color: #ededed;
	}

	/* NEWS-463: Admin sits on the date line like Settings, just left of it (the top row has no room). */
	.admin-link {
		position: absolute;
		top: calc(100% + 0.4rem);
		right: 4.75rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8fb3ff;
		text-decoration: none;
	}

	.admin-link:hover,
	.admin-link[aria-current='page'] {
		color: #ededed;
	}

	/* The slots were empty and took no width before NEWS-387 and NEWS-384: at 1280 the header row already uses about
	   1130px of 1232, so reserving the button and chip now would wrap the times line. NEWS-387
	   and NEWS-384 fill them in place and shorten the times line to fit (NEWS-382 plan). */

	nav a {
		color: #8b8b93;
		text-decoration: none;
		font-size: 0.8125rem;
	}

	nav a[aria-current='page'],
	nav a:hover {
		color: #ededed;
	}

	.status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.375rem;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a1a1aa;
	}

	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: #52525b;
		flex: none;
	}

	.dot[data-state='ok'] {
		background: #3fcf8e;
	}

	.dot[data-state='failed'] {
		background: #f87171;
	}

	.dot[data-state='running'] {
		background: #e5a53d;
	}

	.times {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.sep {
		white-space: pre;
	}

	.times time {
		color: #a1a1aa;
	}

	/* NEWS-390: short labels from 640px up, so Search and the live chip share the 1280 row. */
	.lbl-long {
		display: none;
	}

	.fetch :global(button) {
		font: inherit;
		font-family: var(--font-mono);
		color: #ededed;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		min-height: 2rem;
		padding: 0 0.625rem;
		cursor: pointer;
	}

	.fetch :global(button:disabled) {
		opacity: 0.45;
		cursor: default;
	}

	.date {
		margin: 0.4rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #71717a;
	}

	.shell-header :global([role='alert']) {
		margin: 0.4rem 0 0;
		font-size: 0.85rem;
		color: #f87171;
	}

	.shell-header :global([role='alert'] a) {
		color: #ededed;
	}

	.times-toggle {
		display: none;
	}

	/* NEWS-403: the wide row already keeps its 32px from the first paint (NEWS-390). */
	.status-reserve {
		display: none;
	}

	/* NEWS-344 phone header (PhoneHome): name and Refresh, then the four links, then the
	   update times as one short line that opens. No menu button. */
	@media (max-width: 39.99rem) {
		.shell-header {
			padding-bottom: 0.3rem;
		}

		.top {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto auto;
			grid-template-areas:
				'brand search fetch'
				'nav nav nav'
				'toggle toggle toggle'
				'times times times';
			align-items: center;
			gap: 0;
		}

		.brand {
			grid-area: brand;
			font-size: 0.8rem;
		}

		/* A 44px tap target, as the nav links are. */
		.brand a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}

		nav {
			grid-area: nav;
			gap: 0.25rem 1rem;
			flex-wrap: wrap;
			margin-right: 0;
		}

		/* NEWS-463: PhoneAdmin's 44px Admin button, at the right end of the nav row (below the
		   44px top row); the nav leaves it room. Out of the grid, so the row's other parts keep their places. */
		.admin-link {
			position: absolute;
			top: 44px;
			right: 0;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			min-height: 44px;
			padding: 0 0.75rem;
			box-sizing: border-box;
			color: #8fb3ff;
			border: 1px solid #8fb3ff;
			border-radius: 8px;
		}

		.top:has(.admin-link) nav {
			margin-right: 5rem;
		}

		/* Out of the phone grid until their tickets place them (NEWS-382). */
		.slot {
			display: none;
		}

		/* PhoneStates (NEWS-384): the live chip sits at the end of the folded times line. Only a
		   page with the chip gives up the toggle's second column. */
		.top:has(.slot-live.filled) {
			grid-template-areas:
				'brand search fetch'
				'nav nav nav'
				'toggle toggle live'
				'times times times';
		}

		/* PhoneHome: a 44px search icon beside Refresh (NEWS-387). */
		.slot-search.filled {
			display: flex;
			grid-area: search;
			justify-self: end;
			margin-right: 0.375rem;
		}

		.search-btn {
			justify-content: center;
			min-width: 44px;
			min-height: 44px;
			padding: 0;
			border-radius: 8px;
		}

		.search-btn .search-word,
		.search-btn kbd {
			display: none;
		}

		/* NEWS-460: a 44px gear beside Search; the word is for assistive tech. */
		.settings-link {
			position: static;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			min-width: 44px;
			min-height: 44px;
			box-sizing: border-box;
			color: #a6a6ad;
			border: 1px solid #3f3f46;
			border-radius: 8px;
		}

		.settings-link[aria-current='page'] {
			color: #8fb3ff;
			border-color: #8fb3ff;
		}

		.settings-link svg {
			display: block;
		}

		.settings-word {
			position: absolute;
			width: 1px;
			height: 1px;
			margin: -1px;
			overflow: hidden;
			clip: rect(0 0 0 0);
			white-space: nowrap;
		}

		.slot-live.filled {
			display: block;
			grid-area: live;
			justify-self: end;
		}

		nav a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			padding-right: 0.4rem;
			font-size: 0.9rem;
		}

		.status {
			display: contents;
		}

		/* NEWS-403: the folded times line's row, held until the status lands. */
		.status-reserve {
			display: block;
			grid-area: toggle;
			min-height: 44px;
		}

		.status > .dot {
			display: none;
		}

		.fetch {
			grid-area: fetch;
			justify-self: end;
		}

		.fetch :global(button) {
			min-height: 44px;
			padding: 0 0.9rem;
			border-radius: 8px;
		}

		.times-toggle {
			grid-area: toggle;
			display: flex;
			align-items: center;
			gap: 0.4rem;
			min-height: 44px;
			min-width: 0;
			padding: 0;
			font: inherit;
			font-family: var(--font-mono);
			font-size: 0.72rem;
			color: #a1a1aa;
			background: transparent;
			border: 0;
			text-align: left;
			cursor: pointer;
		}

		.times-toggle > span:nth-child(2) {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.times {
			grid-area: times;
			display: none;
			font-size: 0.72rem;
		}

		.times .part[data-short] {
			display: none;
		}

		.lbl-long {
			display: inline;
		}

		.lbl-short {
			display: none;
		}

		/* The first part shown carries no separator. */
		.times .part:not([data-short]) ~ .part:not([data-short]) .sep {
			display: inline;
		}

		.times .part:not([data-short]) .sep {
			display: none;
		}

		.date {
			display: none;
			align-items: center;
			margin: 0 0 0.4rem;
		}

		[data-times-open='true'] .times {
			display: block;
		}

		[data-times-open='true'] .date {
			display: flex;
		}

		/* A page with no status row shows the date; one whose row is still coming (NEWS-403) doesn't. */
		/* NEWS-403: a header with no status row shows the date in the folded times line's 44px row,
		   so a signed-out header whose reserved row turns into the date keeps its height. */
		.shell-header:not(:has(.times-toggle)):not(:has(.status-reserve)) .date {
			display: flex;
			min-height: 44px;
			margin: 0;
		}
	}
</style>
