<script lang="ts">
	import { onMount } from 'svelte';
	import { apiUrl } from '$lib/api/apiUrl';
	import DashboardHome from '$lib/dashboard/DashboardHome.svelte';
	import LandingPage from './LandingPage.svelte';
	import { gate } from './gate.svelte';
	import { readSignedInHint, writeSignedInHint } from './signedInHint';

	/**
	 * `/` (NEWS-457): nothing renders until the session check finishes, then Home (signed in) or
	 * the landing page (signed out). The check is one `/api/me` read; the landing page's only other
	 * read is the featured story for its example card (NEWS-487), which it can do without. A 401
	 * is signed out. When the API cannot answer (down, or a 5xx), a reader who
	 * signed in here before still gets Home, which draws its own "can't reach" state; anyone else
	 * gets the landing page, which needs no API.
	 */
	type View = 'checking' | 'landing' | 'home';
	let view = $state<View>('checking');

	function settle(next: Exclude<View, 'checking'>): void {
		view = next;
		gate.settled = true;
	}

	onMount(() => {
		let alive = true;
		// A client-side return to `/` checks again, so the footer waits again too.
		gate.settled = false;
		void (async () => {
			let next: Exclude<View, 'checking'>;
			try {
				const me = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
				if (me.status === 401) {
					writeSignedInHint(false);
					next = 'landing';
				} else if (me.ok) {
					writeSignedInHint(true);
					next = 'home';
				} else {
					next = readSignedInHint() ? 'home' : 'landing';
				}
			} catch {
				next = readSignedInHint() ? 'home' : 'landing';
			}
			if (alive) settle(next);
		})();
		return () => {
			alive = false;
		};
	});
</script>

{#if view === 'home'}
	<DashboardHome />
{:else if view === 'landing'}
	<LandingPage />
{/if}
