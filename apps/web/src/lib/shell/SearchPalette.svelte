<script lang="ts">
	import { goto } from '$app/navigation';
	import { onDestroy, onMount, tick } from 'svelte';
	import {
		fetchSearch,
		GROUP_TITLE,
		groupRows,
		SEARCH_DEBOUNCE_MS,
		SEARCH_MAX_QUERY,
		searchRows,
		type SearchAnswer,
		type SearchRow,
	} from './searchClient';

	/**
	 * The Cmd-K search overlay (NEWS-387; the Round 4 CmdK and PhoneCmdK artboards). A modal
	 * dialog with a combobox box and one listbox of rows in five groups: Stories, Updates,
	 * Topics, Sources and Go to. Typing waits 150 ms, then reads `/api/search`. ↑ ↓ move across the
	 * groups, Enter opens, ⌘/Ctrl-Enter opens in a new tab (as a row on
	 * another site always does), Esc closes. Tab stays inside.
	 * Below 640px it is a full-width sheet from the top with 52px rows and a Close button.
	 * The parent mounts it while open and puts focus back when `onClose` runs.
	 */
	interface Props {
		onClose: () => void;
	}

	let { onClose }: Props = $props();

	let q = $state('');
	let answer = $state<SearchAnswer | null>(null);
	/** The query `answer` belongs to. */
	let answered = $state('');
	let failed = $state(false);
	let active = $state(0);
	let now = $state(new Date());
	let input: HTMLInputElement | null = $state(null);
	let dialog: HTMLDivElement | null = $state(null);
	let timer: ReturnType<typeof setTimeout> | null = null;
	let reading: AbortController | null = null;

	const trimmed = $derived(q.trim());
	/** Rows for the query that is answered; while a new query waits, the last answer stays drawn. */
	const rows = $derived<SearchRow[]>(
		failed ? searchRows(trimmed, null, now) : searchRows(trimmed === '' ? '' : answered, trimmed === '' ? null : answer, now),
	);
	const groups = $derived(groupRows(rows));
	const none = $derived(trimmed !== '' && !failed && answer !== null && answered === trimmed && rows.length === 0);
	const activeRow = $derived(rows[Math.min(active, rows.length - 1)] ?? null);
	/** A typed query still waiting for its answer: the rows drawn belong to an older one. */
	const pending = $derived(trimmed !== '' && answered !== trimmed && !failed);

	function optionId(row: SearchRow): string {
		return `search-option-${rows.indexOf(row)}`;
	}

	function cancel(): void {
		if (timer !== null) clearTimeout(timer);
		timer = null;
		reading?.abort();
		reading = null;
	}

	async function read(query: string): Promise<void> {
		reading?.abort();
		const mine = new AbortController();
		reading = mine;
		try {
			const result = await fetchSearch(query, mine.signal);
			if (reading !== mine) return;
			answer = result;
			answered = query;
			failed = false;
			now = new Date();
			active = 0;
		} catch {
			if (reading !== mine || mine.signal.aborted) return;
			failed = true;
		} finally {
			if (reading === mine) reading = null;
		}
	}

	function onInput(): void {
		cancel();
		active = 0;
		failed = false;
		const query = q.trim();
		if (query === '') {
			answer = null;
			answered = '';
			failed = false;
			now = new Date();
			return;
		}
		timer = setTimeout(() => {
			timer = null;
			void read(query);
		}, SEARCH_DEBOUNCE_MS);
	}

	function open(row: SearchRow, newTab: boolean): void {
		if (newTab || row.external) {
			window.open(row.href, '_blank', row.external ? 'noopener,noreferrer' : 'noopener');
			return;
		}
		onClose();
		void goto(row.href);
	}

	function move(by: number): void {
		if (rows.length === 0) return;
		active = (Math.min(active, rows.length - 1) + by + rows.length) % rows.length;
		void tick().then(() => {
			if (activeRow) document.getElementById(optionId(activeRow))?.scrollIntoView?.({ block: 'nearest' });
		});
	}

	function focusables(): HTMLElement[] {
		if (!dialog) return [];
		return [...dialog.querySelectorAll<HTMLElement>('input, button')].filter(
			(el) => !el.hasAttribute('disabled') && getComputedStyle(el).display !== 'none',
		);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && !event.isComposing) {
			event.preventDefault();
			event.stopPropagation();
			onClose();
			return;
		}
		if (event.isComposing) return;
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			move(event.key === 'ArrowDown' ? 1 : -1);
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			// Never open a row of an older query while the typed one is still being read.
			if (!activeRow || pending) return;
			open(activeRow, event.metaKey || event.ctrlKey);
			return;
		}
		if (event.key === 'Tab') {
			// Focus stays in the dialog: the box, and on a phone the Close button.
			const list = focusables();
			if (list.length === 0) return;
			event.preventDefault();
			const at = list.indexOf(document.activeElement as HTMLElement);
			const next = event.shiftKey ? (at <= 0 ? list.length - 1 : at - 1) : (at + 1) % list.length;
			list[next]?.focus();
		}
	}

	function onRowClick(event: MouseEvent, row: SearchRow): void {
		// A modified click keeps the browser's own new-tab or new-window behaviour.
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
		// Another site: the link opens its own new tab, and typing goes on in the box.
		if (row.external) {
			input?.focus();
			return;
		}
		event.preventDefault();
		open(row, false);
	}

	onMount(() => {
		input?.focus();
	});

	onDestroy(cancel);
</script>

<div class="search-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && onClose()}>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="search-dialog"
		role="dialog"
		aria-modal="true"
		aria-label="Search"
		tabindex="-1"
		bind:this={dialog}
		onkeydown={onKeydown}
	>
		<div class="search-box">
			<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#8b8b93" stroke-width="1.6" aria-hidden="true"
				><circle cx="7" cy="7" r="5"></circle><path d="M11 11l3.5 3.5"></path></svg
			>
			<input
				bind:this={input}
				bind:value={q}
				oninput={onInput}
				type="text"
				role="combobox"
				aria-label="Search stories, topics, sources"
				aria-expanded={rows.length > 0 ? 'true' : 'false'}
				aria-controls="search-listbox"
				aria-autocomplete="list"
				aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
				placeholder="Search stories, topics, sources…"
				maxlength={SEARCH_MAX_QUERY}
				autocomplete="off"
				spellcheck="false"
			/>
			<span class="esc" aria-hidden="true">esc</span>
			<button type="button" class="close" onclick={onClose}>Close</button>
		</div>

		<div class="search-results" id="search-listbox" role="listbox" aria-label="Results">
			{#each groups as entry (entry.group)}
				<div role="group" aria-labelledby="search-group-{entry.group}">
					<div class="grp-title" id="search-group-{entry.group}" role="presentation">{GROUP_TITLE[entry.group]}</div>
					{#each entry.rows as row (row.key)}
						<a
							class="res"
							id={optionId(row)}
							href={row.href}
							target={row.external ? '_blank' : undefined}
							rel={row.external ? 'noopener noreferrer' : undefined}
							role="option"
							aria-selected={row === activeRow ? 'true' : 'false'}
							tabindex="-1"
							onclick={(event) => onRowClick(event, row)}
							onmousemove={() => (active = rows.indexOf(row))}
						>
							<span class="res-title"
								>{row.title}{#if row.extra}{' '}<span class="extra">{row.extra}</span>{/if}</span
							>
							<span class="res-meta">{row.meta}</span>
						</a>
					{/each}
				</div>
			{/each}
		</div>

		<div class="search-note" aria-live="polite">
			{#if failed}
				<p class="failed">Search failed. Try again.</p>
			{:else if none}
				<p>No matches for “{trimmed}”</p>
				<p class="hint">
					Searches titles and NOW lines of stories you can see, their updates, Breaking and CFP, topic names and
					keywords, and outlet names. Hidden stories are never searched.
				</p>
			{/if}
		</div>

		<div class="search-foot" aria-hidden="true">
			<span>↑ ↓ move</span><span>↵ open</span><span>esc close</span><span class="count"
				>{rows.length} {rows.length === 1 ? 'result' : 'results'}</span
			>
		</div>
	</div>
</div>

<style>
	.search-backdrop {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		justify-content: center;
		align-items: flex-start;
		padding: 12vh 1rem 1rem;
		box-sizing: border-box;
		background: rgb(7 7 8 / 0.72);
		animation: search-fade 120ms ease-out;
	}

	.search-dialog {
		width: 100%;
		max-width: 620px;
		max-height: 76vh;
		display: flex;
		flex-direction: column;
		background: #111113;
		border: 1px solid #34343a;
		border-radius: 12px;
		overflow: hidden;
		color: #ededed;
		font-family: var(--font-sans);
		outline: none;
	}

	@keyframes search-fade {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.search-backdrop {
			animation: none;
		}
	}

	.search-box {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 14px;
		border-bottom: 1px solid #242428;
		flex: none;
	}

	.search-box input {
		flex: 1;
		min-width: 0;
		min-height: 52px;
		background: transparent;
		border: 0;
		color: #ededed;
		font: inherit;
		font-size: 16px;
		outline: none;
	}

	.search-box input::placeholder {
		color: #8b8b93;
	}

	.esc {
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8b8b93;
		border: 1px solid #34343a;
		border-radius: 4px;
		padding: 0 5px;
	}

	.close {
		display: none;
	}

	.search-results {
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	.grp-title {
		font-family: var(--font-mono);
		font-size: 10.5px;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
		padding: 10px 14px 4px;
	}

	.res {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 4px 14px;
		box-sizing: border-box;
		font-size: 14px;
		color: #ededed;
		text-decoration: none;
	}

	.res[aria-selected='true'] {
		background: #151b2b;
		box-shadow: inset 2px 0 0 #8fb3ff;
	}

	.res-title {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.extra {
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8fb3ff;
		white-space: nowrap;
	}

	.res-meta {
		flex: none;
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8b8b93;
		white-space: nowrap;
	}

	.search-note:empty {
		display: none;
	}

	.search-note p {
		margin: 0;
		padding: 22px 14px 0;
	}

	.search-note p:last-child {
		padding-bottom: 22px;
	}

	.search-note .hint {
		padding-top: 4px;
		font-family: var(--font-mono);
		font-size: 12px;
		color: #8b8b93;
	}

	.search-note .failed {
		color: #f87171;
	}

	.search-foot {
		display: flex;
		gap: 16px;
		padding: 9px 14px;
		border-top: 1px solid #242428;
		margin-top: 6px;
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8b8b93;
		flex: none;
	}

	.count {
		margin-left: auto;
	}

	/* PhoneCmdK: a full-width sheet from the top, 52px rows, a Close button, no key hints. */
	@media (max-width: 39.99rem) {
		.search-backdrop {
			padding: 8px;
		}

		.search-dialog {
			max-width: none;
			max-height: calc(100dvh - 16px);
			border-radius: 14px;
		}

		.search-box {
			gap: 8px;
			padding: 6px 8px 6px 14px;
		}

		.search-box input {
			min-height: 44px;
		}

		.esc,
		.search-foot {
			display: none;
		}

		.close {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			min-width: 44px;
			padding: 0 12px;
			border: 0;
			background: transparent;
			color: #8fb3ff;
			font-family: var(--font-mono);
			font-size: 12px;
			cursor: pointer;
		}

		.res {
			flex-direction: column;
			align-items: flex-start;
			justify-content: center;
			gap: 0;
			min-height: 52px;
			font-size: 15px;
			border-bottom: 1px solid #1a1a1e;
		}

		.res-meta {
			white-space: normal;
		}
	}
</style>
