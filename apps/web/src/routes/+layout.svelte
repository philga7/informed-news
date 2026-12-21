<script lang="ts">
	import '$lib/fonts.css';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { shellOwnsPath } from '$lib/brief/shellPaths';
	import SiteFooter from '$lib/landing/SiteFooter.svelte';
	import { gate } from '$lib/landing/gate.svelte';
	import MaintenanceBanner from '$lib/shell/MaintenanceBanner.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const shellPage = $derived(
		page.url.pathname === '/' || page.url.pathname === '/shell' || page.url.pathname.startsWith('/shell/') ||
			page.url.pathname === '/how-it-works',
	);
	// NEWS-457: on `/` nothing draws until the session check ends, the footer and the maintenance banner included.
	const drawn = $derived(page.url.pathname !== '/' || gate.settled);

	beforeNavigate(({ from, to, cancel }) => {
		if (!to) {
			return;
		}
		if (from && from.url.pathname === to.url.pathname) {
			return;
		}
		// Going to `/` checks the session again, so the footer waits from the first frame.
		if (to.url.pathname === '/') gate.settled = false;
		if (shellOwnsPath(to.url.pathname)) {
			return;
		}
		cancel();
		location.assign(to.url.href);
	});
</script>

<svelte:head>
	<title>Informed News</title>
</svelte:head>

<!-- NEWS-457: the footer sits under the page. The page keeps its own height; this wrapper only
     pushes the footer to the bottom of a short page, so a short page still does not scroll. -->
<div class="site" class:shell-page={shellPage}>
	{#if drawn}
		<MaintenanceBanner />
	{/if}
	<main class:shell-page={shellPage}>
		{@render children()}
	</main>
	{#if drawn}
		<SiteFooter />
	{/if}
</div>

<style>
	:global(body:has(main.shell-page)) {
		margin: 0;
	}

	.site.shell-page {
		min-height: 100vh;
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		background: #0a0a0b;
	}

	.site.shell-page > main {
		flex: 1 1 auto;
		display: flex;
		flex-direction: column;
	}

	/* Each page root asks for the full viewport on its own; here the wrapper does, and the footer
	   takes its place under the page. */
	:global(.site.shell-page > main > *) {
		flex: 1 0 auto;
		min-height: 0;
	}
</style>
