<script lang="ts" module>
	/**
	 * Developing and quiet rows for the home shell, plus category chips,
	 * follow / hide, and the hidden foot.
	 */

	export type StoryRole = 'hub' | 'branch';
	export type StoryStatus = 'developing' | 'active' | 'stalled' | 'waiting';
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
		/** False when a reader's hub is removed: the hub name shows without a link (NEWS-337). */
		hubLink?: false;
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
			value.status !== 'waiting'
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
			default: {
				const unexpected: never = status;
				return unexpected;
			}
		}
	}

	function localTime(iso: string): string {
		return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	}

	function utcMonthDay(iso: string): string {
		return new Date(iso).toLocaleDateString('en-US', {
			month: 'short',
			day: 'numeric',
			timeZone: 'UTC',
		});
	}

	/** Relative phrase for a timed entry. A day-precision entry does not use this. */
	function relativePhrase(iso: string, nowMs: number): string {
		const delta = nowMs - new Date(iso).getTime();
		const minute = 60_000;
		const hour = 60 * minute;
		const day = 24 * hour;
		if (delta < minute) return 'just now';
		if (delta < hour) return `${Math.floor(delta / minute)} min ago`;
		if (delta < day) return `${Math.floor(delta / hour)} h ago`;
		const days = Math.floor(delta / day);
		if (days === 1) return '1 day ago';
		return `${days} days ago`;
	}

	function readUpToLine(iso: string): string {
		const weekday = new Date(iso).toLocaleDateString(undefined, { weekday: 'short' });
		return `read up to ${weekday} ${localTime(iso)}`;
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
	import { operatorRemovalText } from './removal';

	interface Props {
		developing: DashboardStory[];
		quiet: DashboardStory[];
		categories: DashboardCategory[];
		hidden: HiddenStory[];
		hasAccount: boolean;
		onReload: () => void;
	}

	let { developing, quiet, categories, hidden, hasAccount, onReload }: Props = $props();

	const uid = $props.id();

	let selectedCategoryId = $state<string | null>(null);
	let hiddenOpen = $state(false);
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
		selectedCategoryId === null
			? developing
			: developing.filter((row) => row.categories.some((category) => category.id === selectedCategoryId)),
	);
	const quietShown = $derived(
		selectedCategoryId === null
			? quiet
			: quiet.filter((row) => row.categories.some((category) => category.id === selectedCategoryId)),
	);
	const empty = $derived(developing.length === 0 && quiet.length === 0 && justHidden === null);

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
		try {
			const res = await fetch(`/api/stories/${encodeURIComponent(id)}/follow-state`, {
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
		}
		// Say so and leave the rows as the last dashboard read painted them.
		if (mine === latestByStory.get(id)) failure = { message: failedMessage, id, place };
		return false;
	}

	/** Any action but Undo ends the "Hidden. Undo" line. */
	function act(): void {
		justHidden = null;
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
		const hiddenNow = await send('PUT', row.id, HIDE_FAILED, 'row', 'hide');
		if (hiddenNow) justHidden = { id: row.id, title: row.title, list, index: Math.max(0, index) };
	}

	function onUnhide(id: string): void {
		act();
		void send('DELETE', id, UNHIDE_FAILED, 'hidden');
	}

	async function onUndo(item: JustHidden): Promise<void> {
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
	<article aria-labelledby={rowDomId(row.id)}>
		{#if mark !== null}
			<p class="removal-mark">{mark}</p>
		{/if}
		<p class="kicker">
			<span>{statusWord(row.status)}</span>
			{#if row.role === 'branch'}
				<span>Branch</span>
			{/if}
			{#if row.newCount > 0}
				<span class="count">+{row.newCount} new</span>
			{/if}
		</p>
		<p class="title">
			<a id={rowDomId(row.id)} href="/shell/story/{encodeURIComponent(row.id)}">{row.title}</a>
		</p>
		{#if row.private}
			<p class="meta">Private</p>
		{/if}
		{#if row.hubTitle !== null}
			<p class="part">
				part of
				{#if row.hubId !== null && row.hubId !== '' && row.hubLink !== false}
					<a href="/shell/story/{encodeURIComponent(row.hubId)}">{row.hubTitle}</a>
				{:else}
					{row.hubTitle}
				{/if}
			</p>
		{/if}
		{#if row.nowSummary !== null}
			<p class="now">{row.nowSummary}</p>
		{/if}
		{#if line?.kind === 'time'}
			<p class="meta">{line.clock} {line.relative}</p>
		{:else if line?.kind === 'day'}
			<p class="meta">{line.label}</p>
		{/if}
		{#if row.readUpTo !== null}
			<p class="meta">{readUpToLine(row.readUpTo)}</p>
		{/if}
		{#if hasAccount}
			<p class="actions">
				<button type="button" aria-label="{followWord(row)} {row.title}" onclick={() => onFollow(row)}>
					{followWord(row)}
				</button>
				<span> · </span>
				<button type="button" aria-label="Hide {row.title}" onclick={() => onHide(row)}>Hide</button>
			</p>
			{#if failure !== null && failure.place === 'row' && failure.id === row.id}
				<p role="alert" class="failure">{failure.message}</p>
			{/if}
		{/if}
	</article>
{/snippet}

{#snippet undoLine(item: JustHidden)}
	<p class="undo" data-undo>
		<span>Hidden.</span>
		<button type="button" aria-label="Undo hiding {item.title}" onclick={() => onUndo(item)}>Undo</button>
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
	<p>nothing yet</p>
{:else}
	<div class="chips" role="group" aria-label="Categories">
		<button
			type="button"
			aria-pressed={selectedCategoryId === null ? 'true' : 'false'}
			onclick={() => pickCategory(null)}
		>
			All
		</button>
		{#each categories as category (category.id)}
			<button
				type="button"
				aria-pressed={selectedCategoryId === category.id ? 'true' : 'false'}
				onclick={() => pickCategory(category.id)}
			>
				{category.name} {category.count}
			</button>
		{/each}
	</div>
	{@render slots(developingSlots)}
	{#if quietSlots.length > 0}
		<h3 class="quiet">Quiet</h3>
		{@render slots(quietSlots)}
	{/if}
{/if}

{#if hasAccount && hidden.length >= 1}
	<p class="foot">{hidden.length} hidden · <button type="button" aria-expanded={hiddenOpen ? 'true' : 'false'} onclick={toggleHidden}>{hiddenOpen ? 'hide' : 'show'}</button></p>
	{#if hiddenOpen}
		<ul>
			{#each hidden as item (item.id)}
				<li>
					<span>{item.title}</span>
					<button type="button" aria-label="Unhide {item.title}" onclick={() => onUnhide(item.id)}>Unhide</button>
					{#if failure !== null && failure.place === 'hidden' && failure.id === item.id}
						<p role="alert" class="failure">{failure.message}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
{/if}

<style>
	/* The operator's mark on a removed original (NEWS-338), in the removal lines' muted style. */
	.removal-mark {
		margin: 0 0 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.55;
		color: #8b8b93;
		overflow-wrap: anywhere;
	}

	.removal-mark {
		grid-column: 1 / -1;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin: 0 0 0.4rem;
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
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.15rem 0.65rem;
		font-size: 0.8rem;
		color: #d9d4c8;
	}

	.chips button[aria-pressed='true'] {
		background: #e6e2d8;
		border-color: #e6e2d8;
		color: #14161a;
	}

	article {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: 1rem;
		padding: 0.85rem 0;
		border-top: 1px solid #2c3038;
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
		font-family: var(--font-mono);
		grid-column: 1;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.count {
		font-family: var(--font-mono);
		color: #e6e2d8;
	}

	.title {
		grid-column: 1;
		font-size: 1.05rem;
	}

	.title a,
	.part a {
		color: inherit;
		text-decoration: none;
	}

	.title a:hover,
	.part a:hover {
		text-decoration: underline;
	}

	.part,
	.now,
	.meta {
		grid-column: 1;
		color: #b7b2a6;
	}

	.part,
	.now {
		font-family: var(--font-sans);
	}

	.meta {
		font-family: var(--font-mono);
	}

	.now {
		color: #e6e2d8;
	}

	.actions {
		grid-column: 2;
		grid-row: 1 / span 5;
		align-self: start;
		color: #d9d4c8;
		font-size: 0.85rem;
	}

	.actions button,
	.foot button,
	li button {
		font-family: var(--font-mono);
		border: 0;
		padding: 0;
	}

	.quiet {
		font-family: var(--font-mono);
		margin: 1.1rem 0 0;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.foot {
		color: #9c978c;
	}

	.failure {
		margin: 0.35rem 0 0;
		color: #ff8f8f;
		font-size: 0.85rem;
	}

	article .failure {
		grid-column: 1 / -1;
	}

	.undo {
		margin: 0;
		padding: 0.85rem 0;
		border-top: 1px solid #2c3038;
		color: #9c978c;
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

	li .failure {
		flex-basis: 100%;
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
		border-top: 1px solid #2c3038;
	}
</style>
