<script lang="ts">
	import { signInHere } from '$lib/shell/signInReturn';
	import { goto, replaceState } from '$app/navigation';
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { TOPICS_EDIT_HREF, TOPICS_HREF } from '$lib/topics/myTopics';
	import { readViewerAdmin } from '$lib/shell/viewerAdmin';
	import {
		applyFullStory,
		autoFullStoryRequestKeys,
		BRIEF_ALL_FILTERED,
		BRIEF_LESS_LABEL,
		BRIEF_LEVEL_LABEL,
		BRIEF_STORIES_SECTION_TITLE,
		decideTopicBriefFilterMatches,
		filteredCountLabel,
		BRIEF_SEEN_SAVE_ERROR,
		createSeenBatcher,
		fullStoryErrorCopy,
		groupTopicBrief,
		hideFilteredStories,
		isTopicBriefStory,
		loadContentFilter,
		moreLabel,
		newlyExpandedKeys,
		openKeysForFilterDecision,
		nextRefreshLabel,
		quietLine,
		SHARED_STORY_NOT_FOUND,
		shouldFilterStory,
		shouldRequestFullStory,
		storyKey,
		storyKeys,
		survivingExpandedStories,
		toggleExpandAllKeys,
		updatedLabel,
		type ContentFilterSettings,
	} from './assemble';
	import {
		buildSeedPayload,
		fetchFilteredVerdicts,
		fetchRefreshState,
		fetchSeedTopics,
		filteredOutLinkLabel,
		deleteBriefSeen,
		loadBrief,
		postBriefSeen,
		postFullStory,
		postRefresh,
		postSeed,
		postSummary,
		readSinglePage,
		readStoryCount,
		REFRESH_ERROR,
		REFRESH_LOGIN,
		REFRESH_POLL_MAX_MS,
		REFRESH_POLL_MS,
		settleRefresh,
		sharedHrefVisit,
		storyIndexFromPath,
		type BriefStatus,
		type BriefStory,
		type FilteredVerdictItem,
		type SeedTopic,
	} from './briefClient';
	import FetchStatus from '$lib/dashboard/FetchStatus.svelte';
	import FilteredVerdictList from './FilteredVerdictList.svelte';
	import {
		createGgDetector,
		createKeyboardSelection,
		enterTogglesSelection,
		selectedStoryAnnouncement,
	} from './keyboard';
	import StoryArticle from './StoryArticle.svelte';

	/**
	 * NEWS-312: All topics and a topic page carry this Brief inside the shell frame
	 * (`embedded`: no Brief header or category chip, dark colours). `topicId` keeps
	 * one topic's section; otherwise `hiddenTopicIds` leaves the reader's hidden
	 * topics out. `openStoryId` opens and scrolls to one story (`?story=`).
	 * `sectionActions` draws Follow and Hide beside each section heading.
	 * NEWS-363: `placeholder` is drawn where the stories go until the first read lands, and
	 * `onLoaded` runs once when it has, so the topic pages keep one skeleton until the cards land.
	 * NEWS-365: `onSignedOut` runs when a read finds the reader signed out: there is nothing to show.
	 */
	let {
		topicId = null,
		hiddenTopicIds = new Set<string>(),
		embedded = false,
		openStoryId = null,
		sectionActions,
		placeholder,
		onLoaded,
		onSignedOut,
	}: {
		topicId?: string | null;
		hiddenTopicIds?: ReadonlySet<string>;
		embedded?: boolean;
		openStoryId?: string | null;
		sectionActions?: Snippet<[{ topicId: string; name: string; level: 'core' | 'watch' }]>;
		placeholder?: Snippet;
		onLoaded?: () => void;
		onSignedOut?: () => void;
	} = $props();

	const VERDICT_VIEWS = ['approved', 'filtered', 'all'] as const;
	type VerdictView = (typeof VERDICT_VIEWS)[number];

	const SETTINGS_TABS = ['language', 'stories', 'about', 'filters'] as const;
	type SettingsTab = (typeof SETTINGS_TABS)[number];

	const EMPTY_FILTER: ContentFilterSettings = {
		keywords: [],
		filterMode: 'blur',
		filterScope: 'all',
		version: 1,
	};

	const uid = $props.id();
	const seedTitleId = `${uid}-seed`;
	const settingsTitleId = `${uid}-settings`;

	const nav = createKeyboardSelection([]);
	const gg = createGgDetector();

	let stories = $state<BriefStory[]>([]);
	let overview = $state<Awaited<ReturnType<typeof loadBrief>>['overview']>(null);
	let status = $state<BriefStatus | null>(null);
	let categoryName = $state('Brief');
	let loaded = $state(false);
	let contentFilter = $state<ContentFilterSettings>(EMPTY_FILTER);
	let storyCount = $state(12);
	let singlePage = $state(false);
	let expandedStories = $state<Record<string, boolean>>({});
	let readStories = $state<Record<string, boolean>>({});
	let summaryRequests = $state<Record<string, 'loading' | 'login' | 'error'>>({});
	let fullStoryRequests = $state<
		Record<string, { phase: 'loading' | 'login' | 'error'; message?: string }>
	>({});
	let clockNow = $state(new Date());
	let seenError = $state(false);
	let readAnnouncement = $state('');
	const seen = createSeenBatcher({
		post: (ids) => postBriefSeen(ids),
		onError: (ids) => {
			// Not saved: drop the read style instead of showing it as kept.
			const next = { ...readStories };
			for (const id of ids) next[id] = false;
			readStories = next;
			seen.forget(ids);
			seenError = true;
		},
	});

	/** Show ids as read now; the batcher reverts them if the write fails. */
	function markRead(ids: string[]): void {
		// Already-read ids (including server-seen ones) need no write.
		const fresh = ids.filter((id) => !readStories[id]);
		if (fresh.length === 0) return;
		const next = { ...readStories };
		for (const id of fresh) next[id] = true;
		readStories = next;
		seen.add(fresh);
	}
	const fullStarted = new Set<string>();
	let previousExpanded: Record<string, boolean> = {};
	let openMore = $state<Record<string, boolean>>({});
	let revealed = $state<Set<string>>(new Set());
	let matchByKey = $state<Record<string, string[]>>({});
	let filterSessionSawOpen = $state(false);
	let verdictView = $state<VerdictView>('approved');
	let filteredItems = $state<FilteredVerdictItem[] | null>(null);
	let filteredLoading = $state(false);
	let filteredUnauthenticated = $state(false);
	let filteredRequested = false;
	let filteredLoadSeq = 0;
	let refreshing = $state(false);
	let refreshMessage = $state<string | null>(null);
	/** False after destroy so an in-flight overview read does not reload or start another poll. */
	let refreshWatchAlive = true;
	/** The single poll while the loaded status says a fetch is already running. */
	let runningWatch: { timer: number | null; waited: number } | null = null;
	let selectedIndex = $state(-1);
	let announcement = $state('');
	let sharedActive = $state(false);
	let sharedIndex = $state<number | null>(null);
	let sharedMissingNotice = $state(false);
	let linkedIndex = $state<number | null>(null);
	let settingsOpen = $state(false);
	let settingsTab = $state<SettingsTab>('language');
	let addStoryOpen = $state(false);
	/**
	 * NEWS-445: Refresh, Add story, Less like this, Remove and feedback change what every reader sees,
	 * so they are the admin's alone. Hidden until /api/me says this reader is the admin.
	 */
	let admin = $state(false);
	let seedTopics = $state<SeedTopic[]>([]);
	let seedTopicsError = $state<string | null>(null);
	let seedError = $state<string | null>(null);
	let seedSaving = $state(false);
	let seedTitle = $state('');
	let seedTopicId = $state('');
	let seedNote = $state('');
	let seedUrls = $state('');

	let carry = new Map<string, string[]>();
	let carryKey: string | null = null;
	let lastSharedHref = '';
	let linkedAppliedPath = '';
	const requestedSummaries = new Set<string>();
	const summaryGeneration = new Map<string, number>();

	const showTopics = $derived(loaded && overview !== null && !singlePage && !sharedActive);
	const grouped = $derived(
		overview
			? groupTopicBrief(overview, stories).filter((section) =>
					topicId !== null ? section.topicId === topicId : !hiddenTopicIds.has(section.topicId),
				)
			: [],
	);
	const afterHide = $derived(
		contentFilter.keywords.length > 0 && contentFilter.filterMode === 'hide'
			? hideFilteredStories(grouped, (story) => Boolean(matchByKey[storyKey(story)]?.length))
			: { sections: grouped, hiddenCount: 0 },
	);
	const visibleTopicStories = $derived(
		afterHide.sections.flatMap((section) =>
			openMore[section.topicId] ? [...section.top, ...section.more] : section.top,
		),
	);
	/**
	 * A topic page in the plain list (single-page mode, or no overview) keeps
	 * only that topic's stories; with no overview it has none to show.
	 */
	const topicStoryIds = $derived.by(() => {
		if (topicId === null) return null;
		const section = overview?.sections.find((s) => s.topicId === topicId);
		return new Set(section ? [...section.storyIds, ...section.moreIds] : []);
	});
	const capped = $derived(
		(topicStoryIds === null ? stories : stories.filter((s) => s.id && topicStoryIds.has(s.id))).slice(0, storyCount),
	);
	const flatShown = $derived(
		contentFilter.keywords.length > 0 && contentFilter.filterMode === 'hide'
			? capped.filter((story) => !matchByKey[storyKey(story)]?.length)
			: capped,
	);
	const flatHiddenCount = $derived.by(() => {
		if (!loaded || contentFilter.keywords.length === 0) return 0;
		if (contentFilter.filterMode === 'hide') return capped.length - flatShown.length;
		return capped.filter((story) => Boolean(matchByKey[storyKey(story)]?.length)).length;
	});
	const topicFilteredCount = $derived.by(() => {
		if (!showTopics || contentFilter.keywords.length === 0) return 0;
		if (contentFilter.filterMode === 'hide') return afterHide.hiddenCount;
		return visibleTopicStories.filter((story) => Boolean(matchByKey[storyKey(story)]?.length)).length;
	});
	const quiet = $derived(
		overview && topicId === null ? quietLine(overview.quiet.filter((topic) => !hiddenTopicIds.has(topic.id))) : null,
	);
	const renderedStories = $derived.by(() => {
		if (!loaded || sharedActive) return [];
		if (showTopics) return showsApproved(verdictView) ? visibleTopicStories : [];
		return flatShown;
	});
	/** Read controls need a sign-in, as Refresh does (NEWS-221). */
	const canMarkRead = $derived(status?.signedIn === true);
	/** So do Brief settings, whichever way they open (NEWS-357). */
	const canSet = $derived(status?.signedIn === true);
	const settingsShown = $derived(settingsOpen && canSet);
	const hasUnread = $derived(renderedStories.some((story) => story.id && !readStories[story.id]));
	const keyboardOrder = $derived(
		renderedStories.flatMap((story) => {
			const index = stories.indexOf(story);
			return index < 0 ? [] : [index];
		}),
	);
	const sharedStory = $derived(
		sharedActive && sharedIndex !== null ? (stories[sharedIndex] ?? null) : null,
	);
	const coreTopics = $derived(seedTopics.filter((topic) => topic.level === 'core'));
	const watchTopics = $derived(seedTopics.filter((topic) => topic.level === 'watch'));

	function showsApproved(view: VerdictView): boolean {
		switch (view) {
			case 'approved':
			case 'all':
				return true;
			case 'filtered':
				return false;
			default: {
				const unreachable: never = view;
				return unreachable;
			}
		}
	}

	function showsFiltered(view: VerdictView): boolean {
		switch (view) {
			case 'filtered':
			case 'all':
				return true;
			case 'approved':
				return false;
			default: {
				const unreachable: never = view;
				return unreachable;
			}
		}
	}

	function verdictLabel(view: VerdictView): string {
		switch (view) {
			case 'approved':
				return 'Approved';
			case 'filtered':
				return 'Filtered';
			case 'all':
				return 'All';
			default: {
				const unreachable: never = view;
				return unreachable;
			}
		}
	}

	function settingsLabel(tab: SettingsTab): string {
		switch (tab) {
			case 'language':
				return 'Language';
			case 'stories':
				return 'Stories';
			case 'about':
				return 'About';
			case 'filters':
				return 'Filters';
			default: {
				const unreachable: never = tab;
				return unreachable;
			}
		}
	}

	function isBlurred(story: BriefStory): boolean {
		if (contentFilter.filterMode === 'hide' || contentFilter.keywords.length === 0) {
			return false;
		}
		const key = storyKey(story);
		if (revealed.has(key)) return false;
		return Boolean(matchByKey[key]?.length);
	}

	function publishSelection(announce: boolean): void {
		selectedIndex = nav.selectedIndex;
		if (selectedIndex < 0) {
			announcement = '';
			return;
		}
		if (!announce) return;
		const story = stories[selectedIndex];
		if (!story) {
			announcement = '';
			return;
		}
		const keywords = isBlurred(story) ? (matchByKey[storyKey(story)] ?? []) : undefined;
		announcement = selectedStoryAnnouncement(story.title, keywords);
	}

	function toggleStory(story: BriefStory): void {
		if (sharedActive) return;
		const key = storyKey(story);
		expandedStories = { ...expandedStories, [key]: !expandedStories[key] };
	}

	function revealStory(story: BriefStory): void {
		const key = storyKey(story);
		const next = new Set(revealed);
		next.add(key);
		revealed = next;
		if (!expandedStories[key]) expandedStories = { ...expandedStories, [key]: true };
		if (stories[nav.selectedIndex] === story) publishSelection(true);
	}

	function toggleRead(story: BriefStory | undefined): void {
		if (!story?.id) return;
		const id = story.id;
		const next = !readStories[id];
		seenError = false;
		readAnnouncement = `${next ? 'Marked as read' : 'Marked as unread'}: ${story.title}`;
		if (next) {
			markRead([id]);
			return;
		}
		readStories = { ...readStories, [id]: false };
		seen.forget([id]);
		deleteBriefSeen(id).catch(() => {
			readStories = { ...readStories, [id]: true };
			seenError = true;
		});
	}

	function markAllRead(): void {
		const ids: string[] = [];
		for (const story of renderedStories) {
			if (!story.id || readStories[story.id]) continue;
			ids.push(story.id);
		}
		if (ids.length > 0) {
			readAnnouncement = `Marked ${ids.length} ${ids.length === 1 ? 'story' : 'stories'} as read`;
			markRead(ids);
		}
	}

	function removeStory(story: BriefStory): void {
		const key = storyKey(story);
		stories = stories.filter((candidate) => storyKey(candidate) !== key);
	}

	function toggleMore(topicId: string): void {
		openMore = { ...openMore, [topicId]: !openMore[topicId] };
	}

	function expandAll(): void {
		const list = renderedStories;
		expandedStories = toggleExpandAllKeys(
			list.map((story) => storyKey(story)),
			expandedStories,
			(key) => list.some((story) => storyKey(story) === key && isBlurred(story)),
		);
	}

	function openSelected(kind: 'toggle' | 'open' | 'close'): void {
		const story = stories[nav.selectedIndex];
		if (!story || sharedActive) return;
		if (kind !== 'close' && isBlurred(story)) {
			revealStory(story);
			return;
		}
		const key = storyKey(story);
		const open = Boolean(expandedStories[key]);
		if (kind === 'open') {
			if (!open) expandedStories = { ...expandedStories, [key]: true };
			return;
		}
		if (kind === 'close') {
			if (open) expandedStories = { ...expandedStories, [key]: false };
			return;
		}
		expandedStories = { ...expandedStories, [key]: !open };
	}

	function isTypingTarget(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (addStoryOpen || settingsShown) {
			if (event.key === 'Escape') {
				event.preventDefault();
				addStoryOpen = false;
				settingsOpen = false;
			}
			return;
		}
		if (isTypingTarget(event.target) && event.key !== 'Escape') return;

		if (gg(event.key, Date.now())) {
			event.preventDefault();
			nav.selectEdge('first');
			publishSelection(true);
			return;
		}
		if (event.key === 'g') return;

		if (event.key === 'j') {
			event.preventDefault();
			nav.selectNext();
			publishSelection(true);
			return;
		}
		if (event.key === 'k') {
			event.preventDefault();
			nav.selectPrevious();
			publishSelection(true);
			return;
		}
		if (event.key === 'G') {
			event.preventDefault();
			nav.selectEdge('last');
			publishSelection(true);
			return;
		}
		if (event.key === 'Enter') {
			const target = event.target instanceof Element ? event.target : null;
			if (!enterTogglesSelection(nav.hasSelection, target)) return;
			event.preventDefault();
			openSelected('toggle');
			publishSelection(true);
			return;
		}
		if (event.key === 'o') {
			if (!nav.hasSelection) return;
			event.preventDefault();
			openSelected('open');
			publishSelection(true);
			return;
		}
		if (event.key === 'x') {
			if (!nav.hasSelection) return;
			event.preventDefault();
			openSelected('close');
			return;
		}
		if (event.key === 'm') {
			if (!nav.hasSelection || !canMarkRead) return;
			event.preventDefault();
			toggleRead(stories[nav.selectedIndex]);
			return;
		}
		if (event.key === 'Escape' && nav.hasSelection) {
			event.preventDefault();
			nav.clearSelection();
			publishSelection(true);
		}
	}

	function openSettings(tab: SettingsTab): void {
		settingsTab = tab;
		settingsOpen = true;
		if (tab === 'filters' && location.hash !== '#settings/filters') {
			location.hash = '#settings/filters';
		}
	}

	function closeSettings(): void {
		settingsOpen = false;
		if (location.hash.startsWith('#settings')) {
			history.replaceState(history.state, '', `${location.pathname}${location.search}`);
		}
	}

	function applyHash(): void {
		const hash = location.hash;
		if (hash === '#settings/filters') {
			settingsTab = 'filters';
			settingsOpen = true;
			return;
		}
		if (hash === '#settings' || hash.startsWith('#settings/')) settingsOpen = true;
	}

	async function loadTopics(): Promise<void> {
		const result = await fetchSeedTopics();
		if (!addStoryOpen) return;
		if (!result.ok) {
			seedTopics = [];
			seedTopicsError = result.error;
			return;
		}
		seedTopics = result.topics;
		seedTopicsError = null;
	}

	function openAddStory(): void {
		seedError = null;
		addStoryOpen = true;
		void loadTopics();
	}

	async function submitSeed(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (seedSaving) return;
		const built = buildSeedPayload({
			title: seedTitle,
			topicId: seedTopicId,
			note: seedNote,
			urlsText: seedUrls,
		});
		if (!built.ok) {
			seedError = built.error;
			return;
		}
		seedSaving = true;
		const result = await postSeed(built.payload);
		seedSaving = false;
		if (!result.ok) {
			seedError = result.error;
			return;
		}
		addStoryOpen = false;
		seedTitle = '';
		seedTopicId = '';
		seedNote = '';
		seedUrls = '';
		seedError = null;
		await reload();
	}

	async function reload(): Promise<void> {
		const previous = expandedStories;
		const data = await loadBrief();
		stories = data.stories;
		const serverSeen = data.stories.flatMap((item) =>
			item.id && item.informed_seen === true && !readStories[item.id] ? [item.id] : [],
		);
		if (serverSeen.length > 0) {
			readStories = { ...readStories, ...Object.fromEntries(serverSeen.map((id) => [id, true])) };
		}
		overview = data.overview;
		// A failed overview read must not hide Refresh or its failure message.
		status = data.status ?? status;
		categoryName = data.categoryName;
		const first = !loaded;
		loaded = true;
		// Not after this Brief is gone: a late read must not end a newer Brief's wait (NEWS-363).
		if (first && refreshWatchAlive) onLoaded?.();
		if (data.status?.signedIn === false && refreshWatchAlive) onSignedOut?.();
		expandedStories = survivingExpandedStories(previous, data.stories);
		// Clear the one-shot latch here, not from a render effect. Fetch again
		// only when Filtered or All is already showing.
		filteredRequested = false;
		if (showsFiltered(verdictView)) void loadFiltered();
		watchRunningFetch();
	}

	function clearRunningWatch(): void {
		if (!runningWatch) return;
		if (runningWatch.timer !== null) window.clearTimeout(runningWatch.timer);
		runningWatch = null;
	}

	/**
	 * A load that found a fetch already running has no click to settle. Read the
	 * overview until that run stops, then reload. Do not POST. Do not call
	 * settleRefresh: an older finished run is this run's result, not a failure.
	 * At the poll cap, leave “Refreshing…” and do not invent a failure.
	 */
	function watchRunningFetch(): void {
		// The click path awaits postRefresh and settleRefresh itself.
		if (!browser || !refreshWatchAlive || refreshing) return;
		if (!status?.running) {
			clearRunningWatch();
			return;
		}
		if (runningWatch) return;
		const watch: { timer: number | null; waited: number } = { timer: null, waited: 0 };
		runningWatch = watch;
		const schedule = (): void => {
			watch.timer = window.setTimeout(() => {
				watch.timer = null;
				void readRunningFetch();
			}, REFRESH_POLL_MS);
		};
		const readRunningFetch = async (): Promise<void> => {
			if (runningWatch !== watch) return;
			watch.waited += REFRESH_POLL_MS;
			const state = await fetchRefreshState();
			if (!refreshWatchAlive || runningWatch !== watch) return;
			if (state && !state.running) {
				runningWatch = null;
				await reload();
				return;
			}
			if (!refreshWatchAlive || runningWatch !== watch) return;
			if (watch.waited >= REFRESH_POLL_MAX_MS) {
				runningWatch = null;
				return;
			}
			schedule();
		};
		schedule();
	}

	async function refreshBrief(): Promise<void> {
		// One control: signed in, keys on, and neither a click nor a server run already in flight.
		if (refreshing || !status?.signedIn || !status.keysOn || status.running) return;
		refreshing = true;
		refreshMessage = null;
		await seen.flush();
		const clickedAt = Date.now();
		const result = await postRefresh();
		if (!result.ok && result.unauthenticated) {
			refreshing = false;
			refreshMessage = REFRESH_LOGIN;
			return;
		}
		// The long POST can drop while the server keeps working. Ask the server before
		// calling it a failure, and reload whenever the job ended.
		const outcome = result.ok ? 'succeeded' : await settleRefresh(clickedAt);
		await reload();
		refreshing = false;
		if (outcome === 'failed') refreshMessage = REFRESH_ERROR;
		// reload() ran while this click was still in flight, so it did not start
		// a watch. If that reload found a fetch still running, follow it.
		watchRunningFetch();
	}

	async function loadFiltered(): Promise<void> {
		if (filteredRequested) return;
		filteredRequested = true;
		const seq = ++filteredLoadSeq;
		filteredLoading = true;
		const result = await fetchFilteredVerdicts();
		if (seq !== filteredLoadSeq) return;
		filteredLoading = false;
		if (result.ok) {
			filteredItems = result.items;
			filteredUnauthenticated = false;
			return;
		}
		filteredItems = null;
		filteredUnauthenticated = result.unauthenticated;
	}

	function setVerdict(view: VerdictView): void {
		verdictView = view;
		if (showsFiltered(view)) void loadFiltered();
	}

	async function viewLatest(): Promise<void> {
		// Stay in the shared view until `/brief` commits. Clearing `sharedActive` first
		// paints the topic list on this page, then `goto` remounts BriefScreen and
		// drops a selection made in that gap.
		await goto(TOPICS_HREF);
	}

	function releaseSummary(id: string): void {
		if (!requestedSummaries.delete(id)) return;
		summaryGeneration.set(id, (summaryGeneration.get(id) ?? 0) + 1);
		if (summaryRequests[id] === undefined) return;
		const { [id]: _dropped, ...rest } = summaryRequests;
		summaryRequests = rest;
	}

	async function requestSummary(id: string): Promise<void> {
		const generation = (summaryGeneration.get(id) ?? 0) + 1;
		summaryGeneration.set(id, generation);
		summaryRequests = { ...summaryRequests, [id]: 'loading' };
		const result = await postSummary(id);
		if (summaryGeneration.get(id) !== generation) return;
		if (!result.ok) {
			summaryRequests = {
				...summaryRequests,
				[id]: result.unauthenticated ? 'login' : 'error',
			};
			return;
		}
		const { [id]: _done, ...rest } = summaryRequests;
		summaryRequests = rest;
		stories = stories.map((story) => {
			if (story.id !== id) return story;
			if (result.status === 'ok') {
				return { ...story, short_summary: result.text, informed_summary_status: 'ok' };
			}
			return { ...story, short_summary: '', informed_summary_status: 'unavailable' };
		});
	}

	async function requestFullStory(story: BriefStory): Promise<void> {
		const id = story.id;
		if (!id || !shouldRequestFullStory(story) || fullStarted.has(id)) return;
		fullStarted.add(id);
		fullStoryRequests = { ...fullStoryRequests, [id]: { phase: 'loading' } };
		const result = await postFullStory(id);
		if (!result.ok) {
			fullStoryRequests = {
				...fullStoryRequests,
				[id]: result.unauthenticated
					? { phase: 'login' }
					: { phase: 'error', message: fullStoryErrorCopy(result.status, result.error) },
			};
			if (!result.unauthenticated) {
				stories = stories.map((item) =>
					item.id === id ? { ...item, informed_full_story_status: 'error' } : item,
				);
			}
			return;
		}
		const { [id]: _done, ...rest } = fullStoryRequests;
		fullStoryRequests = rest;
		stories = stories.map((item) => (item.id === id ? applyFullStory(item, result.fullStory) : item));
	}

	/** Explicit user action for a card the budget guard skipped: one request, this card only. */
	function loadFullStory(story: BriefStory): void {
		if (story.id && story.informed_full_story_status === 'error') fullStarted.delete(story.id);
		void requestFullStory(story);
	}

	$effect(() => {
		const settings = contentFilter;
		const current = stories;
		const open = expandedStories;
		const saw = filterSessionSawOpen;
		const settingsKey =
			settings.keywords.length === 0
				? null
				: `${settings.filterMode}\0${settings.filterScope}\0${settings.keywords.join('\0')}`;
		if (settingsKey === null) {
			carry = new Map();
			carryKey = null;
			matchByKey = {};
			if (saw) filterSessionSawOpen = false;
			return;
		}
		if (carryKey !== settingsKey) {
			carry = new Map();
			carryKey = settingsKey;
			revealed = new Set();
		}
		const openKeys = new Set(
			Object.entries(open)
				.filter(([, value]) => value)
				.map(([key]) => key),
		);
		const known = new Set(current.map((story) => storyKey(story)));
		const decision = openKeysForFilterDecision(openKeys, carry, known, saw);
		const result = decideTopicBriefFilterMatches(
			current,
			(story) => shouldFilterStory(story, settings.keywords, settings.filterScope).matchedKeywords,
			decision.effectiveOpen,
			carry,
		);
		carry = result.carry;
		const next: Record<string, string[]> = {};
		for (const [story, keywords] of result.matches) next[storyKey(story)] = keywords;
		matchByKey = next;
		if (filterSessionSawOpen !== decision.sessionSawOpen) {
			filterSessionSawOpen = decision.sessionSawOpen;
		}
	});

	$effect(() => {
		const keys = storyKeys(stories);
		const order = keyboardOrder;
		nav.followStories(keys, order);
		if (nav.hasSelection && !order.includes(nav.selectedIndex)) nav.clearSelection();
		selectedIndex = nav.selectedIndex;
		if (selectedIndex < 0) announcement = '';
	});

	$effect(() => {
		if (!loaded) return;
		for (const story of stories) {
			const id = story.id;
			if (!id || !isTopicBriefStory(story) || story.informed_summary_status !== 'missing') continue;
			if (!expandedStories[storyKey(story)]) {
				releaseSummary(id);
				continue;
			}
			if (requestedSummaries.has(id)) continue;
			requestedSummaries.add(id);
			void requestSummary(id);
		}
	});

	$effect(() => {
		const current = { ...expandedStories };
		const opened = newlyExpandedKeys(previousExpanded, current);
		previousExpanded = current;
		if (!loaded || opened.length === 0) return;
		const fullKeys = new Set(autoFullStoryRequestKeys(opened, Object.values(current).filter(Boolean).length));
		untrack(() => {
			const ids: string[] = [];
			for (const key of opened) {
				const story = stories.find((item) => storyKey(item) === key);
				if (!story?.id || !isTopicBriefStory(story)) continue;
				ids.push(story.id);
				if (fullKeys.has(key)) {
					if (story.informed_full_story_status === 'error') fullStarted.delete(story.id);
					void requestFullStory(story);
				}
			}
			if (ids.length > 0) markRead(ids);
		});
	});

	$effect(() => {
		const story = sharedStory;
		if (!story?.id || !loaded) return;
		untrack(() => {
			markRead([story.id as string]);
			void requestFullStory(story);
		});
	});

	$effect(() => {
		if (!browser) return;
		const url = page.url;
		const href = `${url.pathname}${url.search}`;
		const shared = url.searchParams.get('shared') === '1';
		const index = storyIndexFromPath(url.pathname);
		if (!shared || index === null) {
			sharedActive = false;
			sharedIndex = null;
			lastSharedHref = '';
			return;
		}
		if (!loaded) return;
		const story = stories[index];
		const visit = sharedHrefVisit(href, lastSharedHref, story !== undefined);
		switch (visit.action) {
			case 'skip':
				return;
			case 'missing': {
				// Clear the latch now. replaceState does not update page.url, so the
				// !shared branch will not run to clear it.
				lastSharedHref = visit.latch;
				sharedActive = false;
				sharedIndex = null;
				sharedMissingNotice = true;
				const next = new URL(url);
				next.searchParams.delete('shared');
				replaceState(`${next.pathname}${next.search}`, {});
				return;
			}
			case 'found': {
				if (!story) return;
				lastSharedHref = visit.latch;
				sharedMissingNotice = false;
				sharedActive = true;
				sharedIndex = index;
				untrack(() => {
					const key = storyKey(story);
					if (!expandedStories[key]) expandedStories = { ...expandedStories, [key]: true };
					nav.clearSelection();
					selectedIndex = nav.selectedIndex;
					announcement = '';
				});
				return;
			}
			default: {
				const unreachable: never = visit;
				return unreachable;
			}
		}
	});

	$effect(() => {
		if (!browser || !loaded) return;
		const url = page.url;
		if (url.searchParams.get('shared') === '1') {
			linkedIndex = null;
			return;
		}
		const openIndex = openStoryId ? stories.findIndex((s) => s.id === openStoryId) : -1;
		const index = openStoryId ? (openIndex < 0 ? null : openIndex) : storyIndexFromPath(url.pathname);
		linkedIndex = index;
		if (index === null) {
			linkedAppliedPath = '';
			return;
		}
		const appliedKey = openStoryId ? `story:${openStoryId}` : url.pathname;
		if (linkedAppliedPath === appliedKey) return;
		const story = stories[index];
		if (!story) return;
		linkedAppliedPath = appliedKey;
		untrack(() => {
			const key = storyKey(story);
			expandedStories = { ...expandedStories, [key]: true };
			if (openStoryId) {
				// A story under More opens its topic's More first (NEWS-312).
				const holder = grouped.find((section) => section.more.includes(story));
				if (holder) openMore = { ...openMore, [holder.topicId]: true };
				// A story in no shown section (a hidden topic) is not on the page: nothing to scroll to.
				const shown = holder ?? grouped.find((section) => section.top.includes(story));
				if (!shown && showTopics) return;
				void tick().then(() =>
					document.querySelector('[data-linked-story="true"]')?.scrollIntoView?.({ block: 'start' }),
				);
			}
		});
	});

	onMount(() => {
		contentFilter = loadContentFilter();
		storyCount = readStoryCount();
		singlePage = readSinglePage();
		applyHash();
		const onHash = () => applyHash();
		window.addEventListener('hashchange', onHash);
		window.addEventListener('keydown', onKeyDown);
		const clock = window.setInterval(() => {
			clockNow = new Date();
		}, 30_000);
		void readViewerAdmin().then((value) => {
			admin = value;
		});
		void reload();
		return () => {
			refreshWatchAlive = false;
			clearRunningWatch();
			window.removeEventListener('hashchange', onHash);
			window.removeEventListener('keydown', onKeyDown);
			window.clearInterval(clock);
			void seen.flush();
		};
	});
</script>

{#snippet card(story: BriefStory)}
	{@const index = stories.indexOf(story)}
	<StoryArticle
		{story}
		storyIndex={index}
		expanded={Boolean(expandedStories[storyKey(story)])}
		blurred={isBlurred(story)}
		blurKeywords={matchByKey[storyKey(story)] ?? []}
		selected={index >= 0 && index === selectedIndex}
		linked={!sharedActive && index === linkedIndex}
		shared={sharedActive}
		read={Boolean(story.id && readStories[story.id])}
		canMarkRead={canMarkRead}
		summaryPhase={story.id ? summaryRequests[story.id] : undefined}
		fullPhase={story.id ? fullStoryRequests[story.id] : undefined}
		onToggle={() => toggleStory(story)}
		onReveal={() => revealStory(story)}
		onReadToggle={() => toggleRead(story)}
		onLoadFull={() => loadFullStory(story)}
		onRemoved={() => removeStory(story)}
		{admin}
	/>
{/snippet}

<div class="screen" class:embedded>
	<header class="top">
		{#if !embedded}<h1 class="brand">Informed News</h1>{/if}
		<div class="top-actions">
			{#if canSet}
				<button type="button" aria-label="Brief settings" onclick={() => openSettings('language')}>Brief settings</button>
			{/if}
			{#if !sharedActive && admin}
				<button type="button" onclick={openAddStory}>Add story</button>
			{/if}
		</div>
	</header>

	<!-- Embedded: the shell header already carries Refresh and the fetch status. -->
	{#if status && !embedded}
		<div class="status" data-testid="brief-status">
			<p>Version {status.version}</p>
			{#if status.signedIn}
				<p>{status.keysOn ? 'Keys on' : 'Provider keys off'}</p>
				<FetchStatus
					running={refreshing || status.running}
					runningSince={status.runningSince}
					lastFetchAt={status.lastFetchAt}
					lastFetchOk={status.lastFetchOk}
					keysOn={status.keysOn}
					onRefresh={admin ? refreshBrief : undefined}
				/>
				{#if refreshMessage === REFRESH_LOGIN}
					<p role="alert"><a href={signInHere()}>{REFRESH_LOGIN}</a></p>
				{:else if refreshMessage}
					<p role="alert">{refreshMessage}</p>
				{/if}
			{/if}
		</div>
	{/if}

	{#if !sharedActive && !embedded}
		<ul aria-label="News categories">
			<li>
				<button type="button" ondblclick={expandAll}>{categoryName}</button>
			</li>
		</ul>
	{/if}

	<div class="sr-only" data-testid="keyboard-selection-announcer" aria-live="polite">{announcement}</div>

	<div class="sr-only" data-testid="read-announcer" aria-live="polite">{readAnnouncement}</div>
	{#if seenError}
		<p role="alert">{BRIEF_SEEN_SAVE_ERROR}</p>
	{/if}

	{#if sharedMissingNotice}
		<div role="status">
			<p>{SHARED_STORY_NOT_FOUND}</p>
			<button type="button" onclick={() => (sharedMissingNotice = false)}>Close</button>
		</div>
	{/if}

	{#if sharedStory}
		<div class="shared-banner">
			<p>Viewing a shared story</p>
			<button type="button" onclick={viewLatest}>View latest stories</button>
		</div>
		{@render card(sharedStory)}
	{:else if showTopics && overview}
		<section class="topics-heading" class:sr-only={embedded} aria-label={BRIEF_STORIES_SECTION_TITLE}>
			<h2>{BRIEF_STORIES_SECTION_TITLE}</h2>
		</section>
		<div data-testid="brief-refresh-bar">
			<p class="bar-links">
				<span>{updatedLabel(overview.refresh, clockNow)}</span>
				{#if nextRefreshLabel(overview.refresh?.nextAt, clockNow)}
					<span>{nextRefreshLabel(overview.refresh?.nextAt, clockNow)}</span>
				{/if}
				<a href="/shell/filtered" data-testid="brief-filtered-link">{filteredOutLinkLabel(overview.filteredOut)}</a>
			</p>
			{#if overview.notices.length > 0}
				<p>{overview.notices.join(' · ')}</p>
			{/if}
			<div class="verdict-row">
				<div role="group" aria-label="Brief verdict view" data-testid="brief-verdict-view">
					{#each VERDICT_VIEWS as view (view)}
						<button
							type="button"
							aria-pressed={verdictView === view ? 'true' : 'false'}
							onclick={() => setVerdict(view)}
						>
							{verdictLabel(view)}
						</button>
					{/each}
				</div>
			</div>
		</div>

		{#if showsApproved(verdictView)}
			{#if afterHide.sections.length === 0 && afterHide.hiddenCount > 0}
				<p>
					{BRIEF_ALL_FILTERED}
					{#if canSet}
						<a
							href="#settings/filters"
							onclick={(event) => {
								event.preventDefault();
								openSettings('filters');
							}}>Adjust filters</a>
					{/if}
				</p>
			{:else if afterHide.sections.length === 0}
				<p>
					{#if topicId !== null}
						No new stories for this topic in the last two days.
					{:else if overview.quiet.length === 0}
						No topics yet.
						{#if admin}
							<a href={TOPICS_EDIT_HREF}>Add topics</a>
							to build your Brief.
						{/if}
					{:else}
						No new stories for your topics.
					{/if}
				</p>
			{/if}

			{#each afterHide.sections as section (section.topicId)}
				<section
					data-testid="topic-brief-section"
					aria-labelledby={'topic-' + section.topicId}
				>
					<header class="section-head" class:sr-only={topicId !== null}>
						<h3 id={'topic-' + section.topicId}>{section.name}</h3>
						<span>{BRIEF_LEVEL_LABEL[section.level]}</span>
						{#if sectionActions}
							<span class="section-actions">{@render sectionActions(section)}</span>
						{/if}
					</header>
					{#each section.top as story (storyKey(story))}
						{@render card(story)}
					{/each}
					{#if openMore[section.topicId]}
						{#each section.more as story (storyKey(story))}
							{@render card(story)}
						{/each}
					{/if}
					{#if section.more.length > 0}
						<button
							type="button"
							aria-expanded={openMore[section.topicId] ? 'true' : 'false'}
							onclick={() => toggleMore(section.topicId)}
						>
							{openMore[section.topicId] ? BRIEF_LESS_LABEL : moreLabel(section.more.length)}
						</button>
					{/if}
				</section>
			{/each}

			{#if topicFilteredCount > 0}
				<p>{filteredCountLabel(contentFilter.filterMode, topicFilteredCount)}</p>
			{/if}
			{#if quiet}
				<p data-testid="topic-brief-quiet">{quiet}</p>
			{/if}
			{#if hasUnread && canMarkRead}
				<button type="button" onclick={markAllRead}>Mark all as read</button>
			{/if}
		{/if}

		{#if showsFiltered(verdictView)}
			<FilteredVerdictList
				items={filteredItems}
				loading={filteredLoading}
				unauthenticated={filteredUnauthenticated}
				{admin}
			/>
		{/if}
	{:else if !loaded && placeholder}
		{@render placeholder()}
	{:else if loaded}
		{#if flatShown.length === 0 && flatHiddenCount > 0 && contentFilter.filterMode === 'hide'}
			<p>All stories in this category were filtered</p>
			{#if canSet}
				<button type="button" onclick={() => openSettings('filters')}>Adjust filters</button>
			{/if}
		{/if}
		{#each flatShown as story (storyKey(story))}
			{@render card(story)}
		{/each}
		{#if flatHiddenCount > 0}
			<p>{filteredCountLabel(contentFilter.filterMode, flatHiddenCount)}</p>
		{/if}
		{#if hasUnread && canMarkRead}
			<button type="button" onclick={markAllRead}>Mark all as read</button>
		{/if}
	{/if}

	{#if !embedded}
		<footer>
			<a href="/shell/topics">Topics</a>
		</footer>
	{/if}
</div>

{#if settingsShown}
	<div class="backdrop">
		<div class="dialog" role="dialog" aria-modal="true" aria-labelledby={settingsTitleId}>
			<h2 id={settingsTitleId}>Brief settings</h2>
			<div role="tablist" aria-label="Brief settings sections">
				{#each SETTINGS_TABS as tab (tab)}
					<button
						type="button"
						role="tab"
						aria-selected={settingsTab === tab ? 'true' : 'false'}
						onclick={() => (settingsTab = tab)}
					>
						{settingsLabel(tab)}
					</button>
				{/each}
			</div>
			{#if settingsTab === 'language'}
				<p>Choose how Informed News reads.</p>
			{:else if settingsTab === 'stories'}
				<p>Story count for the plain list is kept in this browser.</p>
			{:else if settingsTab === 'about'}
				<p>Informed News shows what the Brief knows and what it does not.</p>
			{:else if settingsTab === 'filters'}
				<h3>Keyword filters</h3>
				{#if contentFilter.keywords.length === 0}
					<p>No keyword filters yet.</p>
				{:else}
					<ul>
						{#each contentFilter.keywords as keyword, index (keyword + index)}
							<li>{keyword}</li>
						{/each}
					</ul>
				{/if}
			{/if}
			<button type="button" onclick={closeSettings}>Done</button>
		</div>
	</div>
{/if}

{#if addStoryOpen}
	<div class="backdrop">
		<div class="dialog" role="dialog" aria-modal="true" aria-labelledby={seedTitleId}>
			<h2 id={seedTitleId}>Add story to Brief</h2>
			<form onsubmit={submitSeed}>
				<label class="field">
					Title
					<input bind:value={seedTitle} autocomplete="off" />
				</label>
				<label class="field">
					Topic
					<select bind:value={seedTopicId}>
						<option value="" disabled>Choose a topic</option>
						{#if coreTopics.length > 0}
							<optgroup label={BRIEF_LEVEL_LABEL.core}>
								{#each coreTopics as topic (topic.id)}
									<option value={topic.id}>{topic.name}</option>
								{/each}
							</optgroup>
						{/if}
						{#if watchTopics.length > 0}
							<optgroup label={BRIEF_LEVEL_LABEL.watch}>
								{#each watchTopics as topic (topic.id)}
									<option value={topic.id}>{topic.name}</option>
								{/each}
							</optgroup>
						{/if}
					</select>
				</label>
				<label class="field">
					Note (optional)
					<textarea bind:value={seedNote} rows="2"></textarea>
				</label>
				<label class="field">
					URLs (one per line, at least one)
					<textarea bind:value={seedUrls} rows="3"></textarea>
				</label>
				{#if seedTopicsError}
					<p role="alert">{seedTopicsError}</p>
				{/if}
				{#if seedError}
					<p role="alert">{seedError}</p>
				{/if}
				<button type="submit" disabled={seedSaving || seedTopics.length === 0}>
					{seedSaving ? 'Saving…' : 'Add to Brief'}
				</button>
				<button type="button" onclick={() => (addStoryOpen = false)} disabled={seedSaving}>Cancel</button>
			</form>
		</div>
	</div>
{/if}

<style>
	/* NEWS-312: inside the shell frame (All topics, topic pages), on the dark palette. */
	.screen.embedded {
		max-width: none;
		margin: 0;
		padding: 0;
		color: #ededed;
	}

	.embedded .top {
		justify-content: flex-end;
	}

	.embedded .status,
	.embedded .topics-heading,
	.embedded :global(.meta) {
		color: #8b8b93;
	}

	.embedded .topics-heading h2 {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.embedded .section-head {
		border-bottom-color: #242428;
		padding-bottom: 0.35rem;
	}

	.embedded .section-head h3 {
		font-family: var(--font-mono);
		font-size: 0.78rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.section-actions {
		font-family: var(--font-sans);
		display: inline-flex;
		gap: 0.5rem;
		margin-left: auto;
		text-transform: none;
		letter-spacing: normal;
	}

	.embedded :global(.story-card) {
		border-bottom-color: #242428;
	}

	.embedded :global(.story-card-read .title-text),
	.embedded :global(.read-badge) {
		color: #8b8b93;
	}

	.embedded :global(a) {
		color: #8fb3ff;
	}

	.embedded :global(button) {
		background: #111113;
		color: #ededed;
		border: 1px solid #242428;
		border-radius: 6px;
		padding: 0.25rem 0.6rem;
		font: inherit;
		font-size: 0.85rem;
		cursor: pointer;
	}

	.embedded :global(button[aria-pressed='true']) {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.embedded :global(.title-button) {
		background: none;
		border: 0;
		padding: 0;
		font-size: inherit;
		text-align: left;
	}

	.screen {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1rem 1rem 2rem;
		font-family: var(--font-sans);
		color: #111827;
	}

	.top,
	.top-actions,
	.verdict-row,
	.section-head,
	.bar-links,
	footer {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: center;
	}

	.top {
		justify-content: space-between;
	}

	.brand {
		margin: 0;
		font-size: 1.25rem;
		font-weight: 700;
	}

	.status {
		margin: 0.75rem 0 0;
		font-size: 0.875rem;
	}

	.status p {
		margin: 0.15rem 0;
	}

	.topics-heading h2 {
		margin: 1.25rem 0 0.25rem;
		font-size: 0.875rem;
		font-weight: 600;
	}

	.section-head {
		border-bottom: 1px solid #111827;
		margin-top: 1.5rem;
	}

	.section-head h3 {
		margin: 0;
		font-size: 1.125rem;
	}

	.section-head span {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #6b7280;
	}

	.shared-banner {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		margin: 1rem 0;
		padding: 0.75rem 1rem;
		border-left: 4px solid #9ca3af;
		background: #f9fafb;
	}

	footer {
		margin-top: 2rem;
		padding-top: 1rem;
		border-top: 1px solid #e5e7eb;
	}

	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 30;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(17, 24, 39, 0.45);
		padding: 1rem;
	}

	.dialog {
		width: min(32rem, 100%);
		max-height: 90vh;
		overflow: auto;
		background: #fff;
		color: #111827;
		padding: 1rem;
	}

	.field {
		display: block;
		margin: 0.75rem 0;
		font-size: 0.875rem;
	}

	.field input,
	.field select,
	.field textarea {
		display: block;
		width: 100%;
		margin-top: 0.25rem;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	/* NEWS-344: standalone links are 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		[data-testid="brief-filtered-link"] {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
