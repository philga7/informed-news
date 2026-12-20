<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { writeSignedInHint } from '$lib/landing/signedInHint';
	import { signOut } from '$lib/settings/settingsClient';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { onMount } from 'svelte';
	import TopicCard from '$lib/topics/TopicCard.svelte';
	import TopicForm from '$lib/topics/TopicForm.svelte';
	import TopicsMuteSection from '$lib/topics/TopicsMuteSection.svelte';
	import { FILTERED_TOPICS_LINK } from '$lib/topics/filteredOut';
	import { readViewerAdmin } from '$lib/shell/viewerAdmin';
	import {
		fetchTopicsPage,
		mutateTopicsApi,
		type TopicsApiBody,
	} from '$lib/topics/topicsApi';
	import {
		MUTES_DELETE_ERROR,
		MUTES_SAVE_ERROR,
		type MuteRule,
		TOPICS_ADD_LABEL,
		TOPICS_ADD_TITLE,
		TOPICS_BACK_TO_BRIEF,
		TOPICS_CORE_TITLE,
		TOPICS_EMPTY_DESIRED,
		TOPICS_EMPTY_UNDESIRED,
		TOPICS_FOOTER_NOTE,
		TOPICS_INTRO_HELP,
		TOPICS_LOADING_LABEL,
		TOPICS_LOGIN_ERROR,
		TOPICS_LOGIN_INTRO,
		TOPICS_LOGIN_PASSWORD_LABEL,
		TOPICS_LOGIN_PENDING_LABEL,
		TOPICS_LOGIN_SUBMIT_LABEL,
		TOPICS_LOGIN_TITLE,
		TOPICS_LOGOUT_LABEL,
		TOPICS_MUTES_KEYWORD_REQUIRED,
		TOPICS_NETWORK_ERROR,
		TOPICS_PAGE_DESCRIPTION,
		TOPICS_PAGE_TITLE,
		TOPICS_REMOVE_ERROR,
		TOPICS_SAVE_ERROR,
		TOPICS_UNDESIRED_TITLE,
		TOPICS_WATCH_TITLE,
		emptyTopicForm,
		groupTopics,
		removeConfirmMessage,
		type Topic,
		type TopicLevel,
		type TopicPayload,
	} from '$lib/topics/topics';

	type MutationResult =
		| { ok: true; body: TopicsApiBody; seq: number | null }
		| { ok: false; error: string | null };

	let loading = $state(true);
	let unauthenticated = $state(false);
	/**
	 * NEWS-445: topics and mutes are shared, so only the admin edits them; the server
	 * answers anyone else 404. A signed-in reader who is not the admin gets no forms.
	 */
	let admin = $state(false);
	let password = $state('');
	let loggingIn = $state(false);
	let loginError = $state<string | null>(null);

	let topics = $state<Topic[]>([]);
	let loadError = $state<string | null>(null);
	let addPending = $state(false);
	let addError = $state<string | null>(null);
	let addFormKey = $state(0);
	let cardPending = $state<Record<string, boolean>>({});
	let cardErrors = $state<Record<string, string | null>>({});

	let muteRules = $state<MuteRule[]>([]);
	let muteLoadError = $state<string | null>(null);
	let muteActionError = $state<string | null>(null);
	let keyword = $state('');
	let source = $state('');
	let pendingMute = $state(false);
	let pendingDeleteMute = $state(false);

	/** Monotonic seq so overlapping write responses cannot apply an older list. */
	let topicsRequestSeq = 0;
	let topicsAppliedSeq = 0;

	const grouped = $derived(groupTopics(topics));


	function clearSessionState(): void {
		admin = false;
		topics = [];
		muteRules = [];
		loadError = null;
		addError = null;
		muteLoadError = null;
		muteActionError = null;
		cardPending = {};
		cardErrors = {};
		pendingDeleteMute = false;
		topicsRequestSeq = 0;
		topicsAppliedSeq = 0;
	}

	function enterLoginShell(): void {
		unauthenticated = true;
		clearSessionState();
	}

	function applyTopics(next: Topic[], seq: number): void {
		if (seq <= topicsAppliedSeq) return;
		topicsAppliedSeq = seq;
		topics = next;
	}

	async function loadAll(): Promise<void> {
		loading = true;
		loadError = null;
		muteLoadError = null;
		muteActionError = null;

		const [result, isAdmin] = await Promise.all([fetchTopicsPage(), readViewerAdmin()]);
		loading = false;
		admin = isAdmin;

		if (!result.ok && result.unauthenticated) {
			enterLoginShell();
			return;
		}
		if (!result.ok) {
			topics = [];
			muteRules = [];
			loadError = result.loadError;
			return;
		}

		if (result.loadError) {
			topics = [];
			loadError = result.loadError;
		} else {
			const seq = ++topicsRequestSeq;
			applyTopics(result.topics, seq);
		}
		muteRules = result.muteRules;
		muteLoadError = result.muteLoadError;
	}

	async function mutate(
		path: string,
		method: 'POST' | 'PATCH' | 'DELETE',
		fallbackError: string,
		payload?: unknown,
		options?: { trackTopicsSeq?: boolean },
	): Promise<MutationResult> {
		const seq = options?.trackTopicsSeq ? ++topicsRequestSeq : null;
		const result = await mutateTopicsApi(path, method, fallbackError, payload);
		if (!result.ok && result.unauthenticated) {
			enterLoginShell();
			return { ok: false, error: null };
		}
		if (!result.ok) {
			return { ok: false, error: result.error };
		}
		return { ok: true, body: result.body, seq };
	}

	async function addTopic(payload: TopicPayload): Promise<void> {
		if (addPending) return;
		addPending = true;
		addError = null;

		const result = await mutate(apiUrl('/api/topics'), 'POST', TOPICS_SAVE_ERROR, payload, {
			trackTopicsSeq: true,
		});
		addPending = false;

		if (!result.ok) {
			addError = result.error;
			return;
		}
		if (Array.isArray(result.body?.topics) && result.seq !== null) {
			applyTopics(result.body.topics, result.seq);
		}
		addFormKey += 1;
	}

	async function runCardAction(
		id: string,
		method: 'PATCH' | 'DELETE',
		fallbackError: string,
		payload?: Partial<TopicPayload>,
	): Promise<boolean> {
		if (cardPending[id]) return false;
		cardPending[id] = true;
		cardErrors[id] = null;

		const result = await mutate(
			apiUrl(`/api/topics/${encodeURIComponent(id)}`),
			method,
			fallbackError,
			payload,
			{ trackTopicsSeq: true },
		);
		delete cardPending[id];

		if (!result.ok) {
			if (!unauthenticated) cardErrors[id] = result.error;
			return false;
		}
		delete cardErrors[id];
		if (Array.isArray(result.body?.topics) && result.seq !== null) {
			applyTopics(result.body.topics, result.seq);
		}
		return true;
	}

	function moveLevel(topic: Topic, level: TopicLevel): void {
		void runCardAction(topic.id, 'PATCH', TOPICS_SAVE_ERROR, { level });
	}

	function saveTopic(topic: Topic, payload: TopicPayload): Promise<boolean> {
		return runCardAction(topic.id, 'PATCH', TOPICS_SAVE_ERROR, payload);
	}

	function clearCardError(id: string): void {
		delete cardErrors[id];
	}

	function removeTopic(topic: Topic): void {
		if (!window.confirm(removeConfirmMessage(topic.name))) return;
		void runCardAction(topic.id, 'DELETE', TOPICS_REMOVE_ERROR);
	}

	function applyMuteResult(result: MutationResult, fallbackError: string): boolean {
		if (!result.ok) {
			if (!unauthenticated) muteActionError = result.error || fallbackError;
			return false;
		}
		if (Array.isArray(result.body?.rules)) {
			muteRules = result.body.rules;
			return true;
		}
		// API always returns rules; avoid a destructive reload that would wipe in-progress forms.
		muteActionError = fallbackError;
		return false;
	}

	async function addMuteRule(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (pendingMute || loading) return;

		const nextKeyword = keyword.trim();
		const nextSource = source.trim();
		if (!nextKeyword) {
			muteActionError = TOPICS_MUTES_KEYWORD_REQUIRED;
			return;
		}

		muteActionError = null;
		pendingMute = true;
		const result = await mutate(apiUrl('/api/brief/mutes'), 'POST', MUTES_SAVE_ERROR, {
			keyword: nextKeyword,
			...(nextSource ? { source: nextSource } : {}),
		});
		if (applyMuteResult(result, MUTES_SAVE_ERROR)) {
			keyword = '';
			source = '';
		}
		pendingMute = false;
	}

	async function deleteMuteRule(id: string): Promise<void> {
		if (pendingDeleteMute || loading) return;
		pendingDeleteMute = true;
		muteActionError = null;
		const result = await mutate(
			apiUrl(`/api/brief/mutes/${encodeURIComponent(id)}`),
			'DELETE',
			MUTES_DELETE_ERROR,
		);
		applyMuteResult(result, MUTES_DELETE_ERROR);
		pendingDeleteMute = false;
	}

	async function handleLogin(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!password || loggingIn) return;

		loginError = null;
		loggingIn = true;

		try {
			const response = await fetch(apiUrl('/api/login'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'include',
				body: JSON.stringify({ password }),
			});
			const body = (await response.json().catch(() => null)) as {
				ok?: boolean;
				error?: string;
			} | null;

			if (!response.ok || (body && body.ok === false)) {
				loginError = body?.error || TOPICS_LOGIN_ERROR;
				return;
			}

			writeSignedInHint(true);

			password = '';
			unauthenticated = false;
			await loadAll();
		} catch (err) {
			console.error('Error during topics login', err);
			loginError = TOPICS_NETWORK_ERROR;
		} finally {
			loggingIn = false;
		}
	}

	async function handleLogout(): Promise<void> {
		try {
			await signOut();
		} catch (err) {
			console.error('Error during topics logout', err);
		} finally {
			enterLoginShell();
		}
	}

	onMount(() => {
		void loadAll();
	});
</script>

{#snippet topicGroup(id: string, title: string, list: Topic[], emptyCopy: string)}
	<section aria-labelledby={id}>
		<h2 {id} class="page-h2">{title} ({list.length})</h2>
		{#if list.length === 0 && !loadError}
			<p class="note">{emptyCopy}</p>
		{:else if list.length > 0}
			<ul class="topics">
				{#each list as topic (topic.id)}
					<li>
						<TopicCard
							{topic}
							pending={Boolean(cardPending[topic.id])}
							error={cardErrors[topic.id] ?? null}
							onMoveLevel={topic.kind === 'desired'
								? (level: TopicLevel) => moveLevel(topic, level)
								: undefined}
							onSave={(payload: TopicPayload) => saveTopic(topic, payload)}
							onRemove={() => removeTopic(topic)}
							onClearError={() => clearCardError(topic.id)}
						/>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/snippet}

<svelte:head>
	<title>{TOPICS_PAGE_TITLE}</title>
	<meta name="description" content={TOPICS_PAGE_DESCRIPTION} />
</svelte:head>

<ShellFrame current="topics">
	<h1 class="page">Topics</h1>
	<p class="intro">{TOPICS_INTRO_HELP}</p>

	{#if loading}
		<p class="note">{TOPICS_LOADING_LABEL}</p>
	{:else if unauthenticated}
		<section aria-labelledby="topics-login-title">
			<h2 id="topics-login-title" class="page-h2">{TOPICS_LOGIN_TITLE}</h2>
			<p class="note">{TOPICS_LOGIN_INTRO}</p>
			<p class="note"><a href="/shell/sign-in">Sign in with your email and password</a></p>
			{#if loginError}
				<p class="note" role="alert">{loginError}</p>
			{/if}
			<form class="login" onsubmit={handleLogin}>
				<label class="field">
					{TOPICS_LOGIN_PASSWORD_LABEL}
					<input type="password" autocomplete="current-password" bind:value={password} />
				</label>
				<button type="submit" class="pill" disabled={loggingIn || !password}>
					{loggingIn ? TOPICS_LOGIN_PENDING_LABEL : TOPICS_LOGIN_SUBMIT_LABEL}
				</button>
			</form>
		</section>
	{:else}
		{#if loadError}
			<p class="note" role="alert">{loadError}</p>
		{/if}

		{#if admin}
			<section aria-labelledby="topics-add-title">
				<h2 id="topics-add-title" class="page-h2">{TOPICS_ADD_TITLE}</h2>
				{#key addFormKey}
					<TopicForm
						initial={emptyTopicForm()}
						submitLabel={TOPICS_ADD_LABEL}
						pending={addPending}
						error={addError}
						onSubmit={addTopic}
					/>
				{/key}
			</section>

			{@render topicGroup('topics-core', TOPICS_CORE_TITLE, grouped.core, TOPICS_EMPTY_DESIRED)}
			{@render topicGroup('topics-watch', TOPICS_WATCH_TITLE, grouped.watch, TOPICS_EMPTY_DESIRED)}
			{@render topicGroup(
				'topics-undesired',
				TOPICS_UNDESIRED_TITLE,
				grouped.undesired,
				TOPICS_EMPTY_UNDESIRED,
			)}

			<TopicsMuteSection
				rules={muteRules}
				{keyword}
				{source}
				{pendingMute}
				pendingDelete={pendingDeleteMute}
				loadError={muteLoadError}
				actionError={muteActionError}
				showEmpty={!loadError}
				onKeywordChange={(value) => (keyword = value)}
				onSourceChange={(value) => (source = value)}
				onAdd={addMuteRule}
				onDelete={deleteMuteRule}
			/>
		{/if}

		<p class="note">
			{TOPICS_FOOTER_NOTE}
			<a href="/shell/filtered">{FILTERED_TOPICS_LINK}</a>
		</p>
		<p class="note">
			<button type="button" class="pill" onclick={handleLogout}>{TOPICS_LOGOUT_LABEL}</button>
		</p>
	{/if}

	<p class="back"><a href="/shell/topics">{TOPICS_BACK_TO_BRIEF}</a></p>
</ShellFrame>

<style>
	.topics {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}

	.login {
		max-width: 22rem;
	}
</style>
