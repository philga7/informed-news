<script lang="ts">
	import { apiUrl } from '$lib/api/apiUrl';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { storyEntryPath } from '$lib/dashboard/storyEntryLink';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import { signInHref } from '$lib/shell/signInReturn';
	import {
		BLUF_CARDS,
		CARD_PILL,
		CARD_TITLE,
		cardSummary,
		dayLabel,
		etTime,
		isCalendarDate,
		isCorrectionId,
		isEndedCard,
		isMorningAnswer,
		isMorningCard,
		marketView,
		morningHref,
		onTheCard,
		pillOrder,
		recentStrip,
		safeHref,
		sectionsOf,
		weatherView,
		type BreakingRow,
		type MorningAnswer,
		type MorningCard,
	} from './morningModel';
	import { CC_BY, OPEN_METEO } from './weatherCredit';

	/**
	 * The Morning detail page at /shell/morning/<card>/<date> (NEWS-368): one card's post
	 * for one ET day, one template for every card, from the Round 3 mockup. It reads
	 * GET /api/morning/<card>/<date> (NEWS-367) and writes nothing. A past BLUF
	 * (the card ended with NEWS-559) also reads the other three cards for the same day.
	 */

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'unknown-card'; card: string }
		| { kind: 'missing'; card: MorningCard; date: string }
		| { kind: 'ready'; data: MorningAnswer };

	type Other = { card: MorningCard; data: MorningAnswer | null };

	let view = $state<View>({ kind: 'loading' });
	let others = $state<Other[]>([]);
	/** The newest read; an older one that lands later is dropped. */
	let newest = 0;

	const cardParam = $derived(typeof page.params.card === 'string' ? page.params.card : '');
	const dateParam = $derived(typeof page.params.date === 'string' ? page.params.date : '');
	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	async function read(card: MorningCard, date: string): Promise<{ status: number; data: MorningAnswer | null }> {
		const res = await fetch(apiUrl(`/api/morning/${card}/${date}`), { credentials: 'include', cache: 'no-store' });
		const body: unknown = await res.json().catch(() => null);
		return { status: res.status, data: res.ok && isMorningAnswer(body) ? body : null };
	}

	$effect(() => {
		const card = cardParam;
		const date = dateParam;
		const mine = ++newest;
		view = { kind: 'loading' };
		others = [];
		if (!isMorningCard(card)) {
			view = { kind: 'unknown-card', card };
			return;
		}
		if (!isCalendarDate(date)) {
			view = { kind: 'missing', card, date };
			return;
		}
		void (async () => {
			try {
				const { status, data } = await read(card, date);
				if (mine !== newest) return;
				if (status === 401) view = { kind: 'signed-out' };
				else if (status === 404 || status === 400) view = { kind: 'missing', card, date };
				else if (data === null) view = { kind: 'unavailable' };
				else {
					view = { kind: 'ready', data };
					if (card === 'bluf') {
						const rest = BLUF_CARDS.map(async (other) => {
							try {
								return { card: other, data: (await read(other, data.date)).data };
							} catch {
								return { card: other, data: null };
							}
						});
						const loaded = await Promise.all(rest);
						if (mine === newest) others = loaded;
					}
				}
			} catch {
				if (mine === newest) view = { kind: 'unavailable' };
			}
		})();
		return () => {
			newest += 1;
		};
	});

	onMount(() =>
		watchSession(() => {
			// The post, or the other cards, still on their way do not bring the page back.
			newest += 1;
			view = { kind: 'signed-out' };
			others = [];
		}),
	);

	function breakingHref(row: BreakingRow): string | null {
		if (row.storyId === null) return null;
		if (row.entryId !== null) return storyEntryPath(row.storyId, row.entryId);
		return `/shell/story/${encodeURIComponent(row.storyId)}`;
	}

	function missingText(card: MorningCard, date: string): string {
		const name = CARD_TITLE[card];
		return isCalendarDate(date) ? `No ${name} on or before ${dayLabel(date)}.` : `“${date}” is not a date.`;
	}
</script>

<svelte:head>
	<title>{view.kind === 'ready' ? `${CARD_TITLE[view.data.card]} · ${dayLabel(view.data.date)}` : 'Morning'} · Informed News</title>
</svelte:head>

<ShellFrame current={null} signedOut={view.kind === 'signed-out'}>
	<div class="morning-page">
		<p class="crumbs">
			<a class="home" href="/shell">← Home</a>
			<span class="trail"
				>Morning{#if isMorningCard(cardParam)}{' / '}{CARD_TITLE[cardParam]}{/if}{#if isCalendarDate(dateParam)}{' / '}{dayLabel(dateParam)}{/if}</span
			>
		</p>

		{#if view.kind === 'signed-out'}
			<p class="note"><a href={signIn}>Sign in to see the Morning page</a></p>
		{:else if view.kind === 'unavailable'}
			<p class="note">data unavailable</p>
		{:else if view.kind === 'unknown-card'}
			<p class="note">There is no Morning card called “{view.card}”.</p>
		{:else if view.kind === 'missing'}
			<p class="note">{missingText(view.card, view.date)}</p>
		{:else if view.kind === 'ready'}
			{@const data = view.data}
			{@const sections = sectionsOf(data.item.data)}
			{@const original = safeHref(data.item.link)}
			<header class="post-head">
				<p class="mp-meta">
					<span class="kind">{CARD_TITLE[data.card]}</span>
					<span
						>Posted {etTime(data.item.postedAt)}{#if data.writtenBy !== null}{' · by '}{data.writtenBy.name}{/if}{' · '}{data.item
							.id}{#if sections.length > 0}{' · '}{sections.length} {sections.length === 1 ? 'section' : 'sections'}{/if}</span
					>
				</p>
				<h1 class="page">{CARD_TITLE[data.card]} · {dayLabel(data.date)}</h1>
				<div class="steps">
					{#if data.prevDate !== null}
						<a class="step" href={morningHref(data.card, data.prevDate)}>← {dayLabel(data.prevDate)}</a>
					{:else}
						<span class="step off">← none earlier</span>
					{/if}
					{#if data.nextDate !== null}
						<a class="step" href={morningHref(data.card, data.nextDate)}>{dayLabel(data.nextDate)} →</a>
					{:else if isEndedCard(data.card)}
						<span class="step off">none later →</span>
					{:else}
						{@const next = new Date(`${data.requestedDate}T12:00:00Z`)}
						{@const nextDay = new Date(next.getTime() + 86_400_000).toISOString().slice(0, 10)}
						<span class="step off">{dayLabel(nextDay)} → not yet</span>
					{/if}
					<nav class="pills" aria-label="Same day">
						{#each pillOrder(data.card) as card (card)}
							<a
								class="mp-pill"
								href={morningHref(card, data.requestedDate)}
								aria-current={card === data.card ? 'page' : undefined}>{CARD_PILL[card]}</a
							>
						{/each}
					</nav>
				</div>
				{#if isEndedCard(data.card)}
					<p class="mp-aside">The {CARD_TITLE[data.card]} is no longer written. Past ones stay here.</p>
				{/if}
				{#if data.asOf}
					<p class="as-of">As of {dayLabel(data.date)}: no {CARD_TITLE[data.card]} on {dayLabel(data.requestedDate)}.</p>
				{/if}
			</header>

			<div class="layout">
				<div class="main">
					<div role="region" class="mp-box on-card" aria-labelledby="on-card-h">
						<h2 id="on-card-h" class="mp-label">On the card</h2>
						{#each onTheCard(data.card, data.item) as line, index (index)}
							<p>{line}</p>
						{/each}
						{#if data.card === 'weather'}
							<p class="mp-aside">The card shows the grid only; the written summary shows here.</p>
						{/if}
					</div>

					{#if data.card === 'weather'}
						{@const weather = weatherView(data.item.data)}
						{#if weather !== null}
							<div role="region" class="mp-box" aria-labelledby="forecast-h">
								<h2 id="forecast-h" class="mp-label">
									Forecast · {weather.places.length}
									{weather.places.length === 1 ? 'place' : 'places'} × {weather.headings.length}
									{weather.headings.length === 1 ? 'day' : 'days'} · {weather.unit}
								</h2>
								<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
								<div class="table-wrap" role="region" aria-label="Forecast grid" tabindex="0">
									<table aria-labelledby="forecast-h">
										<thead>
											<tr>
												<th scope="col">Place</th>
												<th scope="col">Now</th>
												{#each weather.headings as heading, index (index)}
													<th scope="col" class="num">{heading.weekday} {heading.day}</th>
												{/each}
											</tr>
										</thead>
										{#each weather.places as place, index (`${place.name}-${index}`)}
											<tbody>
												<tr>
													<th scope="row">{place.name}</th>
													<td class="now">{place.now ?? ''}</td>
													{#each place.cells as cell, cellIndex (cellIndex)}
														<td class="num">{cell ?? ''}</td>
													{/each}
												</tr>
												{#if place.alert !== null || place.note !== null}
													<tr>
														<td class="detail" colspan={weather.headings.length + 2}>
															{#if place.alert !== null}
																<p data-tone="alert">{place.alert}</p>
															{/if}
															{#if place.note !== null}
																<p>{place.note}</p>
															{/if}
														</td>
													</tr>
												{/if}
											</tbody>
										{/each}
									</table>
								</div>
								<p class="mp-aside">
									<a href={OPEN_METEO.href} target="_blank" rel="noopener noreferrer">{OPEN_METEO.text}</a>
									(<a href={CC_BY.href} target="_blank" rel="noopener noreferrer">{CC_BY.text}</a>), rounded to whole
									degrees. Alerts and the written summary: National Weather Service.
								</p>
							</div>
						{/if}
					{:else if data.card === 'market'}
						{@const market = marketView(data.item.data)}
						{#if market.quotes.length > 0}
							<div role="region" class="mp-box" aria-labelledby="quotes-h">
								<div class="mp-box-head">
									<h2 id="quotes-h" class="mp-label">All quotes · {market.quotes.length} of 20 max</h2>
									<span class="mp-aside">card shows S&amp;P, Nasdaq, VIX</span>
								</div>
								<table class="quotes" aria-labelledby="quotes-h">
									<thead>
										<tr><th scope="col">Label</th><th scope="col" class="num">Value</th><th scope="col" class="num">Change</th></tr>
									</thead>
									<tbody>
										{#each market.quotes as quote, index (index)}
											<tr>
												<th scope="row">{quote.label}{#if quote.onCard}{' '}<span class="tag">on card</span>{/if}</th>
												<td class="num">{quote.value}</td>
												<td class="num" data-tone={quote.change?.startsWith('-') ? 'down' : quote.change ? 'up' : undefined}
													>{quote.change ?? ''}</td
												>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{/if}
						{#if market.notes.length > 0}
							<div role="region" class="mp-box" aria-labelledby="notes-h">
								<h2 id="notes-h" class="mp-label">Notes · {market.notes.length} of 6 max</h2>
								{#each market.notes as note, index (index)}
									<p>{note}</p>
								{/each}
							</div>
						{/if}
					{:else if data.card === 'bluf'}
						<div role="region" class="mp-box" aria-labelledby="cards-h">
							<div class="mp-box-head">
								<h2 id="cards-h" class="mp-label">That day's cards</h2>
								<span class="mp-aside">the BLUF was built from these</span>
							</div>
							<div class="cards">
								{#each BLUF_CARDS as card (card)}
									{@const other = others.find((entry) => entry.card === card)}
									<div class="mini">
										<div class="mini-head">
											<h3>{CARD_PILL[card]}</h3>
											<a href={morningHref(card, data.date)}>Open <span aria-hidden="true">↗</span></a>
										</div>
										{#if other?.data}
											{#if other.data.date !== data.date}
												<p class="mp-aside">latest on file: {dayLabel(other.data.date)}</p>
											{/if}
											<p>{cardSummary(card, other.data.item)}</p>
										{:else if other}
											<p class="mp-aside">nothing on file</p>
										{:else}
											<p class="mp-aside">loading…</p>
										{/if}
									</div>
								{/each}
							</div>
						</div>
						<div role="region" class="mp-box" aria-labelledby="breaking-h">
							<div class="mp-box-head">
								<h2 id="breaking-h" class="mp-label">Breaking · {dayLabel(data.date)}</h2>
								<span class="mp-aside">same list as the home screen</span>
							</div>
							{#if (data.breaking ?? []).length === 0}
								<p class="mp-aside">nothing that day</p>
							{:else}
								<ul class="breaking">
									{#each data.breaking ?? [] as row (row.id)}
										{@const href = breakingHref(row)}
										{@const source = safeHref(row.url)}
										{@const credit = safeHref(row.viaUrl ?? null)}
										{@const via = credit === null ? row.via : null}
										<li>
											<time datetime={row.occurredAt}>{etTime(row.occurredAt).replace(' ET', '')}</time>
											<span class="headline">
												{#if row.removed}<span class="removed">{row.removed.text}</span>{/if}
												{#if href !== null}<a {href}>{row.headline}</a>{:else}{row.headline}{/if}
												{#if row.adminOnly}<span class="only-you">Only you</span>{/if}
											</span>
											{#if row.sourceName || row.via}
												<span class="source"
													>{#if source !== null}<a href={source} target="_blank" rel="noopener noreferrer"
															>{row.sourceName ?? 'Source'}{#if via}{' via '}{via}{/if} ↗</a
														>{:else}{row.sourceName ?? ''}{#if via}{row.sourceName ? ' ' : ''}via {via}{/if}{/if}{#if credit !== null}{' '}<a href={credit} target="_blank" rel="noopener noreferrer">{row.via} ↗</a>{/if}</span
												>
											{/if}
										</li>
									{/each}
								</ul>
							{/if}
						</div>
					{/if}

					{#if sections.length > 0}
						<div role="region" class="mp-box" aria-labelledby="sections-h">
							<div class="mp-box-head">
								<h2 id="sections-h" class="mp-label">
									{data.card === 'osint' ? 'Desk briefs' : 'Sections'} · {sections.length}
									{sections.length === 1 ? 'section' : 'sections'}
								</h2>
								{#if data.card === 'osint'}<span class="mp-aside">order as posted</span>{/if}
							</div>
							{#each sections as section, index (index)}
								<article class="section" data-section>
									<div class="section-side">
										<h3>{section.heading}</h3>
										<span class="count">{index + 1} of {sections.length}</span>
									</div>
									<div class="section-body">
										{#each section.paragraphs as paragraph, p (p)}
											<p>{paragraph}</p>
										{/each}
										{#if section.sources.length > 0}
											<ul class="chips" aria-label="Sources">
												{#each section.sources as source, s (s)}
													<li>
														{#if source.href !== null}
															<a class="chip" href={source.href} target="_blank" rel="noopener noreferrer"
																>{source.label} <span aria-hidden="true">↗</span></a
															>
														{:else}
															<span class="chip">{source.label}</span>
														{/if}
													</li>
												{/each}
											</ul>
										{/if}
									</div>
								</article>
							{/each}
						</div>
					{/if}
				</div>

				<aside class="side">
					<div role="region" class="mp-box" aria-labelledby="post-h">
						<h2 id="post-h" class="mp-label">This post</h2>
						<dl>
							<dt>Card</dt>
							<dd>{CARD_TITLE[data.card]}</dd>
							<dt>Day</dt>
							<dd>{dayLabel(data.date)} (ET)</dd>
							<dt>Posted</dt>
							<dd>{etTime(data.item.postedAt)}</dd>
							<dt>Source</dt>
							<dd>{data.writtenBy?.name ?? 'not recorded'}</dd>
							<dt>Fixed</dt>
							<dd>{isCorrectionId(data.item.id) ? 'yes; this post corrects an earlier one' : 'yes, one post per day'}</dd>
						</dl>
						{#if original !== null}
							<p class="original"><a href={original} target="_blank" rel="noopener noreferrer">Original <span aria-hidden="true">↗</span></a></p>
						{/if}
					</div>
					<div role="region" class="mp-box" aria-labelledby="recent-h">
						<h2 id="recent-h" class="mp-label">Recent days</h2>
						<nav class="strip" aria-label="Recent days">
							{#each recentStrip(data.requestedDate, data.recentDays) as day (day.date)}
								<a
									class="day"
									href={morningHref(data.card, day.date)}
									data-posted={day.posted ? 'true' : 'false'}
									aria-current={day.current ? 'page' : undefined}
									aria-label={`${dayLabel(day.date)}${day.posted ? '' : ', no post'}`}
									><span class="wd">{day.weekday}</span><span class="dn">{day.dayOfMonth}</span></a
								>
							{/each}
						</nav>
						<p class="mp-aside">Dashed days had no post. They open the latest earlier day, with an "as of" line.</p>
					</div>
				</aside>
			</div>
		{/if}
	</div>
</ShellFrame>

<style>
	.morning-page {
		min-width: 0;
	}

	.morning-page .crumbs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
		align-items: center;
		margin: 0 0 0.9rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b92;
	}

	.morning-page .crumbs a,
	.morning-page .step {
		display: inline-flex;
		align-items: center;
		min-height: 2rem;
		padding: 0 0.7rem;
		border: 1px solid #34343a;
		border-radius: 7px;
		color: #ededed;
		text-decoration: none;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.morning-page .trail {
		overflow-wrap: anywhere;
	}

	.morning-page .note {
		margin: 1rem 0;
	}

	.morning-page .post-head {
		margin: 0 0 1rem;
	}

	.morning-page .mp-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.8rem;
		margin: 0 0 0.35rem;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b92;
		overflow-wrap: anywhere;
	}

	.morning-page .kind {
		padding: 0 0.35rem;
		border: 1px solid #34343a;
		border-radius: 4px;
		color: #9c978c;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.morning-page h1.page {
		margin: 0 0 0.6rem;
		overflow-wrap: anywhere;
	}

	.morning-page .steps {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.morning-page .step.off {
		color: #62626a;
		border-color: #242428;
	}

	.morning-page .pills {
		display: flex;
		gap: 0.4rem;
		margin-left: auto;
		overflow-x: auto;
		max-width: 100%;
	}

	.morning-page .mp-pill {
		display: inline-flex;
		align-items: center;
		min-height: 2rem;
		padding: 0 0.7rem;
		border: 1px solid #34343a;
		border-radius: 999px;
		color: #ededed;
		text-decoration: none;
		white-space: nowrap;
	}

	.morning-page .mp-pill[aria-current='page'] {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.morning-page .as-of {
		margin: 0.6rem 0 0;
		padding: 0.45rem 0.7rem;
		border: 1px dashed #e5a53d;
		border-radius: 7px;
		color: #e5a53d;
		font-size: 0.85rem;
	}

	.morning-page .layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 16rem;
		gap: 1rem;
		align-items: start;
	}

	.morning-page .main,
	.morning-page .side {
		display: grid;
		gap: 1rem;
		min-width: 0;
	}

	.morning-page .mp-box {
		box-sizing: border-box;
		min-width: 0;
		max-width: 100%;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.9rem 1rem;
	}

	.morning-page .mp-box p {
		margin: 0.25rem 0;
		overflow-wrap: anywhere;
	}

	.morning-page .mp-box-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.3rem 0.8rem;
	}

	.morning-page .mp-label {
		margin: 0 0 0.5rem;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.morning-page .mp-aside {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b92;
	}

	.morning-page .on-card {
		border-left: 3px solid #8fb3ff;
	}

	.morning-page .table-wrap {
		max-width: 100%;
		overflow-x: auto;
	}

	.morning-page table {
		border-collapse: collapse;
		font-size: 0.82rem;
		color: #d9d4c8;
		width: 100%;
	}

	.morning-page th,
	.morning-page td {
		padding: 0.25rem 0.6rem 0.25rem 0;
		text-align: left;
		font-weight: 500;
		vertical-align: top;
	}

	.morning-page thead th {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b92;
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}

	.morning-page .num {
		font-family: var(--font-mono);
		white-space: nowrap;
	}

	.morning-page .now {
		color: #a6a6ad;
		white-space: nowrap;
	}

	.morning-page .detail p {
		margin: 0 0 0.2rem;
		font-size: 0.8rem;
		color: #a6a6ad;
	}

	.morning-page [data-tone='alert'],
	.morning-page .detail p[data-tone='alert'] {
		color: #e5a53d;
	}

	.morning-page [data-tone='down'] {
		color: #f08a8a;
	}

	.morning-page [data-tone='up'] {
		color: #3fcf8e;
	}

	.morning-page .quotes td.num,
	.morning-page .quotes thead th.num {
		text-align: right;
	}

	.morning-page .tag {
		font-family: var(--font-mono);
		font-size: 0.65rem;
		color: #8fb3ff;
		border: 1px solid #2c3a59;
		border-radius: 4px;
		padding: 0 0.25rem;
	}

	.morning-page .cards {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.75rem;
	}

	.morning-page .mini {
		min-width: 0;
		border: 1px solid #242428;
		border-radius: 8px;
		padding: 0.6rem 0.7rem;
	}

	.morning-page .mini-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}

	.morning-page .mini h3,
	.morning-page .section h3 {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
	}

	.morning-page .section h3 {
		color: #8fb3ff;
	}

	.morning-page .mini a,
	.morning-page .headline a,
	.morning-page .source a,
	.morning-page .original a {
		color: #8fb3ff;
		text-decoration: none;
	}

	.morning-page .mini-head a {
		display: inline-flex;
		align-items: center;
		min-height: 2rem;
		font-size: 0.8rem;
	}

	.morning-page .breaking {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.morning-page .breaking li {
		display: grid;
		grid-template-columns: 5rem minmax(0, 1fr);
		gap: 0.15rem 0.75rem;
		padding: 0.45rem 0;
		border-top: 1px solid #1c1c20;
	}

	.morning-page .breaking time {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b92;
	}

	.morning-page .headline {
		overflow-wrap: anywhere;
	}

	.morning-page .source {
		grid-column: 2;
		font-size: 0.78rem;
		color: #a6a6ad;
	}

	.morning-page .only-you {
		margin-left: 0.4em;
		font-size: 0.75rem;
		color: #9a9aa2;
	}

	.morning-page .removed {
		display: block;
		font-size: 0.75rem;
		color: #8b8b92;
	}

	.morning-page .section {
		display: grid;
		grid-template-columns: 8.5rem minmax(0, 1fr);
		gap: 0.4rem 1rem;
		padding: 0.8rem 0;
		border-top: 1px solid #1c1c20;
	}

	.morning-page .section:first-of-type {
		border-top: none;
	}

	.morning-page .count {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #62626a;
	}

	.morning-page .section-body p:first-child {
		color: #ededed;
		font-weight: 500;
	}

	.morning-page .section-body p + p {
		color: #c5c5cc;
	}

	.morning-page .chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		list-style: none;
		margin: 0.5rem 0 0;
		padding: 0;
	}

	.morning-page .chip {
		display: inline-flex;
		align-items: center;
		min-height: 1.75rem;
		padding: 0 0.55rem;
		border: 1px solid #34343a;
		border-radius: 6px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #c5c5cc;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	.morning-page a.chip {
		color: #8fb3ff;
	}

	.morning-page dl {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 0.3rem 0.8rem;
		margin: 0;
		font-size: 0.8rem;
	}

	.morning-page dt {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b92;
		text-transform: uppercase;
	}

	.morning-page dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.morning-page .original {
		margin-top: 0.6rem;
	}

	.morning-page .strip {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 0.3rem;
		margin-bottom: 0.4rem;
	}

	.morning-page .day {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		min-height: 2.75rem;
		border: 1px solid #34343a;
		border-radius: 6px;
		color: #ededed;
		text-decoration: none;
		font-family: var(--font-mono);
		font-size: 0.68rem;
	}

	.morning-page .day[data-posted='false'] {
		border-style: dashed;
		color: #62626a;
	}

	.morning-page .day[aria-current='page'] {
		border-color: #8fb3ff;
		color: #8fb3ff;
	}

	.morning-page .wd {
		font-size: 0.6rem;
		text-transform: uppercase;
	}

	@media (max-width: 60rem) {
		.morning-page .layout {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	/* Phone layout (NEWS-344 rules): one column, 44px targets, no sideways page scroll. */
	@media (max-width: 39.99rem) {
		.morning-page .pills {
			margin-left: 0;
			flex: 1 1 100%;
		}

		.morning-page .crumbs a,
		.morning-page .step,
		.morning-page .mp-pill,
		.morning-page .mini-head a {
			min-height: 2.75rem;
		}

		.morning-page .chip {
			min-height: 2.75rem;
		}

		.morning-page .cards {
			grid-template-columns: minmax(0, 1fr);
		}

		.morning-page .section {
			grid-template-columns: minmax(0, 1fr);
		}

		.morning-page .section-side {
			display: flex;
			justify-content: space-between;
			align-items: baseline;
		}

		.morning-page .breaking li {
			grid-template-columns: 4.25rem minmax(0, 1fr);
		}
	}
</style>
