<script lang="ts" module>
	import { apiUrl } from '$lib/api/apiUrl';
	/**
	 * Developing and quiet rows for the home shell, plus category chips,
	 * follow / hide, and the hidden foot.
	 */
	import { closedDay, localTime, readUpToLine, relativePhrase, utcMonthDay } from './relativeTime';

	export type StoryRole = 'hub' | 'branch';
	export type StoryStatus = 'developing' | 'active' | 'stalled' | 'waiting' | 'closed';
	export type EntryPrecision = 'time' | 'day' | null;

	export type StoryCategoryRef = { id: string; name: string };

	export type DashboardStory = {
		id: string;
		title: string;
		role: StoryRole;
		status: StoryStatus;
		nowSummary: string | null;
		latestEntryAt: string | null;
		latestEntryPrecision: EntryPrecision;
		newCount: number;
		readUpTo: string | null;
		categories: StoryCategoryRef[];
		followState: 'follow' | null;
		hubTitle: string | null;
		hubId: string | null;
		private: boolean;
		/** True when the viewer owns this private story: the Stories page's "Mine" (NEWS-343). */
		mine?: boolean;
		/** False when a reader's hub is removed: the hub name shows without a link (NEWS-337). */
		hubLink?: false;
		/** When a closed story was closed (NEWS-404); only on a closed row. */
		closedAt?: string;
	};

	export type DashboardCategory = { id: string; name: string; count: number };
	export type HiddenStory = { id: string; title: string };

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function isCategoryRef(value: unknown): value is StoryCategoryRef {
		return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string';
	}

	export function isDashboardStory(value: unknown): value is DashboardStory {
		if (!isRecord(value)) return false;
		if (typeof value.id !== 'string' || typeof value.title !== 'string') return false;
		if (value.role !== 'hub' && value.role !== 'branch') return false;
		if (
			value.status !== 'developing' &&
			value.status !== 'active' &&
			value.status !== 'stalled' &&
			value.status !== 'waiting' &&
			value.status !== 'closed'
		) {
			return false;
		}
		if (typeof value.nowSummary !== 'string' && value.nowSummary !== null) return false;
		if (typeof value.latestEntryAt !== 'string' && value.latestEntryAt !== null) return false;
		if (
			value.latestEntryPrecision !== 'time' &&
			value.latestEntryPrecision !== 'day' &&
			value.latestEntryPrecision !== null
		) {
			return false;
		}
		if (typeof value.newCount !== 'number' || !Number.isFinite(value.newCount)) return false;
		if (typeof value.readUpTo !== 'string' && value.readUpTo !== null) return false;
		if (!Array.isArray(value.categories) || !value.categories.every(isCategoryRef)) return false;
		if (value.followState !== 'follow' && value.followState !== null) return false;
		if (typeof value.hubTitle !== 'string' && value.hubTitle !== null) return false;
		if (typeof value.hubId !== 'string' && value.hubId !== null) return false;
		if (typeof value.private !== 'boolean') return false;
		if (value.hubLink !== undefined && value.hubLink !== false) return false;
		if (value.closedAt !== undefined && typeof value.closedAt !== 'string') return false;
		return true;
	}

	export function isDashboardCategory(value: unknown): value is DashboardCategory {
		return (
			isRecord(value) &&
			typeof value.id === 'string' &&
			typeof value.name === 'string' &&
			typeof value.count === 'number' &&
			Number.isFinite(value.count)
		);
	}

	export function isHiddenStory(value: unknown): value is HiddenStory {
		return isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string';
	}

	function statusWord(status: StoryStatus): string {
		switch (status) {
			case 'developing':
				return 'Developing';
			case 'active':
				return 'Active';
			case 'stalled':
				return 'Stalled';
			case 'waiting':
				return 'Waiting';
			case 'closed':
				return 'Closed';
			default: {
				const unexpected: never = status;
				return unexpected;
			}
		}
	}

	type EntryLine = { kind: 'time'; clock: string; relative: string } | { kind: 'day'; label: string };

	function entryLine(row: DashboardStory, nowMs: number): EntryLine | null {
		if (row.latestEntryAt === null) return null;
		switch (row.latestEntryPrecision) {
			case 'time':
				return {
					kind: 'time',
					clock: localTime(row.latestEntryAt),
					relative: relativePhrase(row.latestEntryAt, nowMs),
				};
			case 'day':
				return { kind: 'day', label: utcMonthDay(row.latestEntryAt) };
			case null:
				return null;
			default: {
				const unexpected: never = row.latestEntryPrecision;
				return unexpected;
			}
		}
	}

	const FOLLOW_FAILED = 'Follow failed. Try again.';
	const HIDE_FAILED = 'Hide failed. Try again.';
	const UNHIDE_FAILED = 'Unhide failed. Try again.';

	function followWord(row: DashboardStory): 'Follow' | 'Following' {
		return row.followState === 'follow' ? 'Following' : 'Follow';
	}
</script>

<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';
	import NowSummary from './NowSummary.svelte';
	import { operatorRemovalText } from './removal';

	interface Props {
		developing: DashboardStory[];
		quiet: DashboardStory[];
		categories: DashboardCategory[];
		hidden: HiddenStory[];
		hasAccount: boolean;
		onReload: () => void;
		/** Home: a Follow/Hide request is in flight (true) or done (false), so a background re-check waits (NEWS-369). */
		onPending?: (pending: boolean) => void;
		/**
		 * Which rows this list draws (NEWS-340). Home draws Developing (with the category chips
		 * and the hidden foot) and Quiet in separate boxes; `all` keeps both in one list.
		 */
		part?: 'all' | 'developing' | 'quiet';
		/** "Only trackers with news": Developing keeps stories with new entries. Quiet is unchanged. */
		onlyWithNews?: boolean;
		/**
		 * Home draws two lists; one action rule covers both (NEWS-310, NEWS-292). `onAction`
		 * reports an action here and returns its number; when `actionSeq` moves on to a number
		 * this list did not take, the other list acted, so this one drops its Undo line and failure.
		 */
		actionSeq?: number;
		onAction?: () => number;
		/**
		 * `stories` is the Stories page (NEWS-341): the page draws its own filters, so there
		 * are no category chips here; a branch shows its own status; a read story with
		 * nothing newer says "nothing new". The page passes every row as `developing`.
		 */
		variant?: 'home' | 'stories';
		/**
		 * `line`: Home's Round 4 rows (NEWS-382), one line per Developing story: chip, title with
		 * "↳ hub", "+N new" or the latest entry's age, then Follow and Hide. The NOW line and the
		 * read-up-to place stay on the story page. Quiet rows keep their compact form.
		 */
		layout?: 'full' | 'line';
		/** What an empty list says. */
		emptyText?: string;
		/**
		 * NEWS-462: why Follow, Hide, Undo and Unhide are off right now (the news service can't be
		 * reached and the view is the last good one). Null: they work.
		 */
		actionsOff?: string | null;
	}

	let {
		developing,
		quiet,
		categories,
		hidden,
		hasAccount,
		onReload,
		onPending,
		part = 'all',
		onlyWithNews = false,
		actionSeq = 0,
		actionsOff = null,
		onAction,
		variant = 'home',
		layout = 'full',
		emptyText = 'nothing yet',
	}: Props = $props();

	let ownSeq = 0;
	/** Home's shared number when it passes `onAction`; otherwise this list counts its own actions. */
	function nextOwnSeq(): number {
		return onAction ? onAction() : ownSeq + 1;
	}
	$effect(() => {
		if (actionSeq === 0 || actionSeq === ownSeq) return;
		justHidden = null;
		failure = null;
	});

	const drawsDeveloping = $derived(part !== 'quiet');
	const drawsQuiet = $derived(part !== 'developing');

	const uid = $props.id();

	let selectedCategoryId = $state<string | null>(null);
	function inCategory(row: DashboardStory, categoryId: string | null): boolean {
		return categoryId === null || row.categories.some((category) => category.id === categoryId);
	}
	/**
	 * Home's chips (NEWS-407, NEWS-413): each counts the Developing rows it would show, whether or not
	 * "Only trackers with news" is on. The server's `count` also counts Quiet stories; it is for the
	 * Stories pills. Only categories with rows, in stored order. The chosen chip stays while it is chosen,
	 * even at 0 after a reload, so the choice can be seen and undone.
	 */
	const chips = $derived(
		categories
			.map(({ id, name }) => ({ id, name, count: developing.filter((row) => inCategory(row, id)).length }))
			.filter((chip) => chip.count > 0 || chip.id === selectedCategoryId),
	);
	/** Home's chosen chip; undefined with All, and in the lists that draw no chips. */
	const chosenChip = $derived(
		variant === 'home' && drawsDeveloping ? chips.find((chip) => chip.id === selectedCategoryId) : undefined,
	);
	let hiddenOpen = $state(false);
	/** Stories whose summary is unfolded (NEWS-508), kept by id across refreshes. */
	const unfolded = new SvelteSet<string>();
	/**
	 * The latest failure, kept beside the control that was used (NEWS-292): under the row's
	 * buttons, under the hidden item, or under the "Hidden. Undo" line. When that place is
	 * not on screen the message shows above the list.
	 */
	type Failure = { message: string; id: string; place: 'row' | 'hidden' | 'undo' };
	let failure = $state<Failure | null>(null);
	/** The row just hidden, drawn as "Hidden. Undo" where it was until the next action (NEWS-310). */
	type JustHidden = { id: string; title: string; list: 'developing' | 'quiet'; index: number };
	let justHidden = $state<JustHidden | null>(null);
	let requestCount = 0;
	const latestByStory = new Map<string, number>();

	const developingShown = $derived(
		!drawsDeveloping
			? []
			: developing.filter((row) => inCategory(row, selectedCategoryId) && (!onlyWithNews || row.newCount > 0)),
	);
	/** The quiet box has no chips, so the category filter applies only when one list draws both. */
	const quietShown = $derived(
		!drawsQuiet
			? []
			: part === 'all' && selectedCategoryId !== null
				? quiet.filter((row) => inCategory(row, selectedCategoryId))
				: quiet,
	);
	/** Nothing to list. A chosen chip keeps the chips on screen instead, so it can be undone (NEWS-502). */
	const empty = $derived(
		(drawsDeveloping ? developing.length : 0) + (drawsQuiet ? quiet.length : 0) === 0 &&
			justHidden === null &&
			chosenChip === undefined,
	);
	/** The chosen category has no developing story. The Undo line, while it shows, says why already. */
	const noneInCategory = $derived(chosenChip?.count === 0 && justHidden === null);
	/** The switch left nothing although there are developing stories. */
	const noNews = $derived(
		variant === 'home' &&
		drawsDeveloping &&
			onlyWithNews &&
			developing.some((row) => inCategory(row, selectedCategoryId)) &&
			developingShown.length === 0 &&
			justHidden === null,
	);

	type Slot = { kind: 'row'; row: DashboardStory } | { kind: 'undo'; item: JustHidden };

	/** Rows in order, with the Undo line where the hidden row was once the reload has dropped it. */
	function withUndo(rows: DashboardStory[], list: JustHidden['list']): Slot[] {
		const slots: Slot[] = rows.map((row) => ({ kind: 'row', row }));
		const item = justHidden;
		if (item === null || item.list !== list || rows.some((row) => row.id === item.id)) return slots;
		slots.splice(Math.min(item.index, slots.length), 0, { kind: 'undo', item });
		return slots;
	}

	const developingSlots = $derived(withUndo(developingShown, 'developing'));
	const quietSlots = $derived(withUndo(quietShown, 'quiet'));

	/** True when the failure's own place is drawn, so it is not repeated above the list. */
	const failurePlaced = $derived.by(() => {
		if (failure === null) return false;
		const { id, place } = failure;
		switch (place) {
			case 'row':
				return [...developingShown, ...quietShown].some((row) => row.id === id);
			case 'hidden':
				return hasAccount && hiddenOpen && hidden.some((item) => item.id === id);
			case 'undo':
				return [...developingSlots, ...quietSlots].some((slot) => slot.kind === 'undo' && slot.item.id === id);
			default: {
				const unexpected: never = place;
				return unexpected;
			}
		}
	});

	async function send(
		method: 'PUT' | 'DELETE',
		id: string,
		failedMessage: string,
		place: Failure['place'],
		state?: 'follow' | 'hide',
	): Promise<boolean> {
		// Only the newest request for a story may set its message, so a late failure
		// from an older request for the same story does not show after a newer one.
		// A failure for a different story is always shown.
		const mine = ++requestCount;
		latestByStory.set(id, mine);
		failure = null;
		onPending?.(true);
		beginWrite();
		try {
			const res = await fetch(apiUrl(`/api/stories/${encodeURIComponent(id)}/follow-state`), {
				method,
				credentials: 'include',
				...(method === 'PUT'
					? {
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ state }),
						}
					: {}),
			});
			if (res.ok) {
				onReload();
				return mine === latestByStory.get(id);
			}
		} catch {
			// Fall through to the message.
		} finally {
			onPending?.(false);
			endWrite();
		}
		// Say so and leave the rows as the last dashboard read painted them.
		if (mine === latestByStory.get(id)) failure = { message: failedMessage, id, place };
		return false;
	}

	/** Any action but Undo ends the "Hidden. Undo" line. */
	function act(): void {
		justHidden = null;
		ownSeq = nextOwnSeq();
	}

	function onFollow(row: DashboardStory): void {
		act();
		if (row.followState === 'follow') {
			void send('DELETE', row.id, FOLLOW_FAILED, 'row');
			return;
		}
		void send('PUT', row.id, FOLLOW_FAILED, 'row', 'follow');
	}

	async function onHide(row: DashboardStory): Promise<void> {
		act();
		const inQuiet = quietShown.some((item) => item.id === row.id);
		const list: JustHidden['list'] = inQuiet ? 'quiet' : 'developing';
		const index = (inQuiet ? quietShown : developingShown).findIndex((item) => item.id === row.id);
		const seq = ownSeq;
		const hiddenNow = await send('PUT', row.id, HIDE_FAILED, 'row', 'hide');
		// Another action while the hide was in flight ends the Undo line before it starts.
		const actedSince = ownSeq !== seq || (actionSeq !== 0 && actionSeq !== seq);
		if (hiddenNow && !actedSince) justHidden = { id: row.id, title: row.title, list, index: Math.max(0, index) };
	}

	function onUnhide(id: string): void {
		act();
		void send('DELETE', id, UNHIDE_FAILED, 'hidden');
	}

	async function onUndo(item: JustHidden): Promise<void> {
		ownSeq = nextOwnSeq();
		const undone = await send('DELETE', item.id, UNHIDE_FAILED, 'undo');
		if (undone && justHidden?.id === item.id) justHidden = null;
	}

	function pickCategory(id: string | null): void {
		act();
		selectedCategoryId = id;
	}

	function toggleHidden(): void {
		act();
		hiddenOpen = !hiddenOpen;
	}

	function rowDomId(id: string): string {
		return `${uid}-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
	}
</script>

{#snippet storyRow(row: DashboardStory)}
	{@const line = entryLine(row, Date.now())}
	{@const mark = operatorRemovalText(row)}
	{@const inQuiet = quiet.some((item) => item.id === row.id)}
	{#if layout === 'line' && !inQuiet}
	<article aria-labelledby={rowDomId(row.id)} class="line" data-story-row data-layout="line">
		{#if mark !== null}
			<p class="removal-mark">{mark}</p>
		{/if}
		{#if row.role === 'branch' && variant === 'home'}
			<span class="badge" data-status="branch">Branch</span>
			<span class="sr-only">{statusWord(row.status)}</span>
		{:else}
			<span class="badge" data-status={row.status}>{statusWord(row.status)}</span>
		{/if}
		<p class="title">
			<a id={rowDomId(row.id)} href="/shell/story/{encodeURIComponent(row.id)}">{row.title}</a>
			{#if row.private}
				<span class="private">Private</span>
			{/if}
			{#if row.hubTitle !== null}
				<span class="hub"
					><span aria-hidden="true">↳{' '}</span><span class="sr-only">part of{' '}</span>{#if row.hubId !== null && row.hubId !== '' && row.hubLink !== false}<a
							href="/shell/story/{encodeURIComponent(row.hubId)}">{row.hubTitle}</a
						>{:else}{row.hubTitle}{/if}</span
				>
			{/if}
		</p>
		<p class="meta when">
			{#if row.newCount > 0}
				<span class="count">+{row.newCount} new</span>
			{:else if line?.kind === 'time'}
				{line.relative}
			{:else if line?.kind === 'day'}
				{line.label}
			{/if}
		</p>
		{#if hasAccount}
			<p class="actions">
				<button type="button" aria-label="{followWord(row)} {row.title}" onclick={() => onFollow(row)} disabled={actionsOff !== null} title={actionsOff ?? undefined}>
					{followWord(row)}
				</button>
				<span aria-hidden="true">{' · '}</span>
				<button type="button" aria-label="Hide {row.title}" onclick={() => onHide(row)} disabled={actionsOff !== null} title={actionsOff ?? undefined}>Hide</button>
			</p>
		{/if}
		{#if hasAccount && failure !== null && failure.place === 'row' && failure.id === row.id}
			<p role="alert" class="failure">{failure.message}</p>
		{/if}
	</article>
	{:else}
	<article aria-labelledby={rowDomId(row.id)} class:compact={inQuiet} data-story-row>
		{#if mark !== null}
			<p class="removal-mark">{mark}</p>
		{/if}
		{#if !inQuiet}
			<p class="kicker">
				{#if row.role === 'branch' && variant === 'home'}
					<span class="badge" data-status="branch">Branch</span>
					<span class="sr-only">{statusWord(row.status)}</span>
				{:else}
					<span class="badge" data-status={row.status}>{statusWord(row.status)}</span>
				{/if}
				{#if row.newCount > 0}
					<span class="count">+{row.newCount} new</span>
				{/if}
			</p>
		{/if}
		<div class="main">
			<p class="title">
				<a id={rowDomId(row.id)} href="/shell/story/{encodeURIComponent(row.id)}">{row.title}</a>
				{#if row.private}
					<span class="private">Private</span>
				{/if}
			</p>
			{#if row.hubTitle !== null}
				<p class="part">
					<span aria-hidden="true">↳{' '}</span>part of{' '}
					{#if row.hubId !== null && row.hubId !== '' && row.hubLink !== false}
						<a href="/shell/story/{encodeURIComponent(row.hubId)}">{row.hubTitle}</a>
					{:else}
						{row.hubTitle}
					{/if}
				</p>
			{/if}
			{#if row.nowSummary !== null}
				<p class="now">
					<NowSummary
						id={row.id}
						title={row.title}
						summary={row.nowSummary}
						word={inQuiet ? null : row.status === 'closed' ? 'FINAL' : 'NOW'}
						{unfolded}
					/>
				</p>
			{/if}
		</div>
		<div class="side">
			{#if inQuiet}
				<p class="meta">
					{statusWord(row.status)}{#if line?.kind === 'time'}{` · ${line.clock}`}{:else if line?.kind === 'day'}{` · ${line.label}`}{/if}
				</p>
			{:else if row.status === 'closed' && row.closedAt !== undefined}
				<!-- NEWS-404: the close day where the time was, then how old the last entry is. -->
				<p class="meta clock">{closedDay(row.closedAt)}</p>
				{#if line?.kind === 'time'}
					<p class="meta">last entry {line.relative}</p>
				{:else if line?.kind === 'day'}
					<p class="meta">last entry {line.label}</p>
				{/if}
			{:else}
				{#if line?.kind === 'time'}
					<p class="meta clock">{line.clock}</p>
					<p class="meta">{line.relative}</p>
				{:else if line?.kind === 'day'}
					<p class="meta clock">{line.label}</p>
				{/if}
				{#if variant === 'stories' && row.readUpTo !== null && row.newCount === 0}
					<p class="meta read">nothing new</p>
				{:else if row.readUpTo !== null}
					<p class="meta read">{readUpToLine(row.readUpTo)}</p>
				{/if}
			{/if}
			{#if hasAccount}
				<p class="actions">
					<button type="button" aria-label="{followWord(row)} {row.title}" onclick={() => onFollow(row)} disabled={actionsOff !== null} title={actionsOff ?? undefined}>
						{followWord(row)}
					</button>
					<span aria-hidden="true">{' · '}</span>
					<button type="button" aria-label="Hide {row.title}" onclick={() => onHide(row)} disabled={actionsOff !== null} title={actionsOff ?? undefined}>Hide</button>
				</p>
			{/if}
		</div>
		{#if hasAccount && failure !== null && failure.place === 'row' && failure.id === row.id}
			<p role="alert" class="failure">{failure.message}</p>
		{/if}
	</article>
	{/if}
{/snippet}

{#snippet undoLine(item: JustHidden)}
	<p class="undo" data-undo>
		<span>Hidden.</span>
		<button type="button" aria-label="Undo hiding {item.title}" onclick={() => onUndo(item)} disabled={actionsOff !== null} title={actionsOff ?? undefined}>Undo</button>
		{#if failure !== null && failure.place === 'undo' && failure.id === item.id}
			<span role="alert" class="failure">{failure.message}</span>
		{/if}
	</p>
{/snippet}

{#snippet slots(list: Slot[])}
	{#each list as slot (slot.kind === 'row' ? slot.row.id : `undo:${slot.item.id}`)}
		{#if slot.kind === 'row'}
			{@render storyRow(slot.row)}
		{:else}
			{@render undoLine(slot.item)}
		{/if}
	{/each}
{/snippet}

{#if failure !== null && !failurePlaced}
	<p role="alert" class="failure">{failure.message}</p>
{/if}
{#if empty}
	<p class="nothing">{emptyText}</p>
{:else}
	{#if drawsDeveloping && variant === 'home'}
	<div class="chips" role="group" aria-label="Categories" data-swipe="pills">
		<button
			type="button"
			aria-pressed={selectedCategoryId === null ? 'true' : 'false'}
			onclick={() => pickCategory(null)}
		>
			All
		</button>
		{#each chips as chip (chip.id)}
			<button
				type="button"
				aria-pressed={selectedCategoryId === chip.id ? 'true' : 'false'}
				onclick={() => pickCategory(chip.id)}
			>
				{chip.name} {chip.count}
			</button>
		{/each}
	</div>
	{/if}
	{#if noneInCategory}
		<p class="nothing">No developing stories in {chosenChip?.name}</p>
	{:else if noNews}
		<p class="nothing">No developing stories have news</p>
	{/if}
	{@render slots(developingSlots)}
	{#if quietSlots.length > 0}
		{#if part === 'all'}
			<h3 class="quiet">Quiet</h3>
		{/if}
		{@render slots(quietSlots)}
	{/if}
{/if}

{#if drawsDeveloping && hasAccount && hidden.length >= 1}
	<p class="foot">{hidden.length} hidden · <button type="button" aria-expanded={hiddenOpen ? 'true' : 'false'} onclick={toggleHidden}>{hiddenOpen ? 'hide' : 'show'}</button></p>
	{#if hiddenOpen}
		<ul>
			{#each hidden as item (item.id)}
				<li>
					<span>{item.title}</span>
					<button type="button" aria-label="Unhide {item.title}" onclick={() => onUnhide(item.id)} disabled={actionsOff !== null} title={actionsOff ?? undefined}>Unhide</button>
					{#if failure !== null && failure.place === 'hidden' && failure.id === item.id}
						<p role="alert" class="failure">{failure.message}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
{/if}

<style>
	/* Rows as the Round 2 mockup draws them (NEWS-340): badge column, headline, times on the right. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin: 0 0 0.6rem;
	}

	.chips button,
	.actions button,
	.foot button,
	li button {
		font: inherit;
		color: inherit;
		background: transparent;
		cursor: pointer;
	}

	.chips button {
		font-family: var(--font-mono);
		border: 1px solid #242428;
		border-radius: 999px;
		padding: 0.2rem 0.75rem;
		font-size: 0.78rem;
		color: #a1a1aa;
	}

	.chips button[aria-pressed='true'] {
		border-color: #8fb3ff;
		color: #ededed;
		background: #161b26;
	}

	article {
		display: grid;
		grid-template-columns: 7.25rem minmax(0, 1fr) auto;
		column-gap: 1rem;
		padding: 0.9rem 0;
		border-top: 1px solid #242428;
	}

	article.compact {
		grid-template-columns: minmax(0, 1fr) auto;
		padding: 0.75rem 0;
	}

	.kicker,
	.title,
	.meta,
	.part,
	.now,
	.actions {
		margin: 0;
	}

	.kicker {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.45rem;
		font-family: var(--font-mono);
	}

	.badge {
		display: block;
		box-sizing: border-box;
		width: 100%;
		padding: 0.15rem 0.45rem;
		border: 1px solid #3f3f46;
		border-radius: 4px;
		font-size: 0.68rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.badge[data-status='developing'] {
		border-color: #8a6524;
		color: #e5a53d;
	}

	.badge[data-status='closed'] {
		border-color: #3f3f46;
		color: #c9c9cf;
	}

	.badge[data-status='active'] {
		border-color: #8f3a3a;
		color: #f87171;
	}

	.count {
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: #8fb3ff;
	}

	.main {
		min-width: 0;
	}

	.title {
		font-size: 0.98rem;
		font-weight: 600;
		color: #ededed;
	}

	.title a,
	.part a {
		color: inherit;
		text-decoration: none;
	}

	/* A long unbroken word wraps instead of widening the page (NEWS-315). */
	.title,
	.part,
	.now {
		overflow-wrap: anywhere;
	}

	.title a:hover,
	.part a:hover {
		text-decoration: underline;
	}

	.private {
		margin-left: 0.4rem;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		font-weight: 500;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.part {
		margin-top: 0.25rem;
		font-family: var(--font-sans);
		font-size: 0.78rem;
		color: #a1a1aa;
	}

	.part a {
		color: #8fb3ff;
	}

	.now {
		margin-top: 0.25rem;
		font-family: var(--font-sans);
		font-size: 0.9rem;
		line-height: 1.5;
		color: #c4c4cc;
	}

	.compact .now {
		color: #a1a1aa;
	}

	.side {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.2rem;
		text-align: right;
	}

	.meta {
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: #a1a1aa;
	}

	.meta.clock {
		color: #ededed;
	}

	.meta.read {
		color: #71717a;
	}

	.actions {
		margin-top: 0.3rem;
		color: #71717a;
		font-size: 0.75rem;
	}

	.actions button,
	.foot button,
	li button {
		font-family: var(--font-mono);
		border: 0;
		padding: 0;
		color: #a1a1aa;
	}

	.actions button:hover,
	.foot button:hover,
	li button:hover {
		color: #ededed;
	}

	.quiet {
		font-family: var(--font-mono);
		margin: 1.1rem 0 0;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.nothing {
		margin: 0.4rem 0;
		color: #8b8b93;
	}

	.foot {
		margin: 0.75rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: #8b8b93;
	}

	.removal-mark {
		grid-column: 1 / -1;
		margin: 0 0 0.35rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.55;
		color: #8b8b93;
		overflow-wrap: anywhere;
	}

	.failure {
		margin: 0.35rem 0 0;
		color: #f87171;
		font-size: 0.85rem;
	}

	article .failure {
		grid-column: 1 / -1;
	}

	.undo {
		margin: 0;
		padding: 0.9rem 0;
		border-top: 1px solid #242428;
		color: #8b8b93;
		font-family: var(--font-mono);
		font-size: 0.85rem;
	}

	.undo button {
		font: inherit;
		color: #8fb3ff;
		background: transparent;
		border: 0;
		padding: 0 0 0 0.4rem;
		cursor: pointer;
	}

	.undo .failure {
		display: block;
	}

	ul {
		margin: 0.4rem 0 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.45rem 0;
		border-top: 1px solid #242428;
		font-size: 0.88rem;
	}

	li .failure {
		flex-basis: 100%;
	}

	/* One column below 640px; the phone layout itself is NEWS-344. */
	/* NEWS-344 (PhoneHome, PhoneStories): status, +N and time on top, then the headline and
	   summary at full width, then the rest. The pills swipe in their own strip, and every
	   button is at least 44px tall. */
	@media (max-width: 39.99rem) {
		/* NEWS-369: the story title link is a 44px target on a phone. */
		.title a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		article:not(.compact) {
			grid-template-columns: minmax(0, 1fr) auto;
			row-gap: 0.35rem;
			align-items: center;
		}

		article:not(.compact) .side {
			display: contents;
		}

		.removal-mark {
			order: -1;
		}

		.kicker {
			order: 0;
			flex-direction: row;
			align-items: center;
		}

		article:not(.compact) .clock {
			order: 1;
			grid-column: 2;
			text-align: right;
		}

		article:not(.compact) .main {
			order: 2;
			grid-column: 1 / -1;
		}

		article:not(.compact) .side > :not(.clock) {
			order: 3;
			grid-column: 1 / -1;
			text-align: left;
		}

		article:not(.compact) .failure {
			order: 4;
		}

		.badge {
			width: auto;
		}

		.chips {
			flex-wrap: nowrap;
			gap: 0.5rem;
			overflow-x: auto;
			padding-bottom: 0.25rem;
			scrollbar-width: thin;
		}

		.chips button {
			flex: none;
			min-height: 44px;
			padding: 0 0.9rem;
			white-space: nowrap;
		}

		.actions {
			display: flex;
			align-items: center;
			gap: 0.5rem;
			margin-top: 0;
		}

		.actions button,
		.foot button,
		li button {
			min-height: 44px;
			padding: 0 0.25rem;
		}
	}

	/* Home's one-line rows (NEWS-382): chip, title, +N or age, Follow and Hide. */
	article.line {
		grid-template-columns: 6.5rem minmax(0, 1fr) auto auto;
		align-items: center;
		column-gap: 0.75rem;
		padding: 0.45rem 0;
		font-size: 0.85rem;
	}

	article.line .badge {
		width: auto;
		justify-self: start;
	}

	article.line .title {
		font-size: 0.88rem;
		font-weight: 500;
	}

	article.line .hub {
		margin-left: 0.4rem;
		font-weight: 400;
		color: #8b8b93;
	}

	article.line .hub a {
		color: inherit;
		text-decoration: none;
	}

	article.line .when {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b93;
		white-space: nowrap;
	}

	article.line .removal-mark,
	article.line .failure {
		grid-column: 1 / -1;
	}

	/* A phone stacks the line: chip and age on top, the title, then Follow and Hide. */
	@media (max-width: 39.99rem) {
		article.line {
			grid-template-columns: auto minmax(0, 1fr);
			row-gap: 0.15rem;
		}

		/* Order, not fixed rows, so a row with or without a removal mark stacks the same way:
		   the mark, then chip and age, then the title, then Follow and Hide. */
		article.line .removal-mark {
			order: -1;
		}

		article.line .title {
			grid-column: 1 / -1;
			order: 1;
		}

		article.line .actions,
		article.line .failure {
			grid-column: 1 / -1;
			order: 2;
		}
	}
</style>
