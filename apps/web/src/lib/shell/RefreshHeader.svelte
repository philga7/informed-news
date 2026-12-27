<script lang="ts">
	import { signInHere } from '$lib/shell/signInReturn';
	import { onMount, untrack, type Snippet } from 'svelte';
	import { REFRESH_LOGIN } from '$lib/brief/briefClient';
	import ShellHeader from './ShellHeader.svelte';
	import type { LiveStatus } from './LiveChip.svelte';
	import type { HeaderUpdates } from './headerTimes';
	import { createRefreshWatch, type RefreshWatchState } from './refreshWatch';
	import type { ShellPage } from './shellNav';
	import { readViewerAdmin } from './viewerAdmin';

	/**
	 * The shell header with its refresh watch (NEWS-345). Every shell page uses this one
	 * instead of its own copy of the refresh flow. The watch reads the overview on mount;
	 * the status, times, Refresh and messages show only while `active` is true (Home and the
	 * story page once their own read is ready, the framed pages at once). A page that reads
	 * the header times itself passes `updates`; otherwise the watch reads them. `reload()`
	 * reads the overview again (Home and the story page call it after a later load).
	 */
	interface Props {
		current?: ShellPage | null;
		active?: boolean;
		updates?: HeaderUpdates | null;
		onOverview?: (body: unknown) => void;
		onLoaded?: () => void;
		/** A page that passes `updates` re-reads them here on each 5-minute and tab-visible re-check. */
		onRecheck?: () => Promise<void> | void;
		/** Home's live-push chip (NEWS-384). */
		live?: LiveStatus | null;
		/**
		 * NEWS-403: the page's own read is still loading, so its status row is on its way. A page
		 * that settles without showing the status (missing, removed, unavailable) turns this off.
		 */
		pending?: boolean;
		/**
		 * NEWS-445: whether the reader is the admin (Refresh is theirs alone). A page that reads
		 * /api/me itself passes it; otherwise the header reads it. Fixed for the page's life.
		 */
		admin?: boolean;
		/** NEWS-462: the page's own read can't reach the news service; the header says so and drops Search. */
		cantReach?: boolean;
		/** NEWS-512: the page shows its signed-out view, so the header drops Search, Settings and the status at once. */
		signedOut?: boolean;
		children?: Snippet;
	}

	let { current = null, active = true, updates, onOverview, onLoaded, onRecheck, live = null, pending = false, admin, cantReach = false, signedOut = false, children }: Props = $props();

	/** NEWS-445: Refresh is the admin's alone; hidden until /api/me says this reader is the admin. */
	let readAdmin = $state(false);
	const readsAdmin = untrack(() => admin) === undefined;
	const canRefresh = $derived(readsAdmin ? readAdmin : admin === true);
	/**
	 * NEWS-445 with NEWS-403: the status row waits for the admin answer too, so Refresh lands with it
	 * instead of sliding in after.
	 */
	let adminSettled = $state(untrack(() => admin) !== undefined);
	let view = $state<RefreshWatchState>({ status: null, updates: null, refreshing: false, message: null });
	/** NEWS-403: false until the first overview read is back, signed in or not. */
	let read = $state(false);
	/** A status row is on its way: the first read is out, or it's in and the page is still loading. */
	const reserveStatus = $derived(!read || (view.status !== null && !active && pending));
	// NEWS-403: while the page's own read is loading, Search waits with Refresh and the status, so
	// it lands with them instead of sliding over when they join it. A page that fails still gets it.
	const showSearch = $derived(view.status !== null && adminSettled && !signedOut && (active || !pending));
	const watch = createRefreshWatch({
		onChange: (next) => {
			view = next;
		},
		onOverview: (body) => onOverview?.(body),
		onLoaded: () => onLoaded?.(),
		// Like `updates`, whether the page has a hook is fixed for the page's life.
		onRecheck: untrack(() => onRecheck) === undefined ? undefined : () => onRecheck?.(),
		// Whether the page supplies the times is fixed for the page's life.
		readUpdatesOnLoad: untrack(() => updates) === undefined,
	});
	export function reload(): Promise<void> {
		return watch.load();
	}

	$effect(() => {
		if (updates !== undefined) watch.setUpdates(updates);
	});

	onMount(() => {
		const adminRead = readsAdmin
			? readViewerAdmin().then((value) => {
					readAdmin = value;
					adminSettled = true;
				})
			: Promise.resolve();
		void Promise.all([watch.load(), adminRead]).finally(() => {
			read = true;
		});
		watch.start();
		return () => watch.stop();
	});
</script>

<ShellHeader
	{current}
	status={active && adminSettled && !signedOut ? view.status : null}
	updates={view.updates}
	running={view.refreshing}
	{canRefresh}
	showAdmin={canRefresh}
	live={active ? live : null}
	signedIn={showSearch && !cantReach}
	{cantReach}
	{reserveStatus}
	onRefresh={() => void watch.refresh()}
>
	{#if active && view.message === REFRESH_LOGIN}
		<p role="alert"><a href={signInHere()}>{REFRESH_LOGIN}</a></p>
	{:else if active && view.message}
		<p role="alert">{view.message}</p>
	{/if}
	{@render children?.()}
</ShellHeader>
