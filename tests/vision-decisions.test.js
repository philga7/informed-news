import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

function read(rel) {
	return readFileSync(join(root, rel), 'utf8');
}

function relativeLinkTargets(rel) {
	const text = read(rel);
	const dir = dirname(join(root, rel));
	const missing = [];
	for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
		let href = match[1];
		if (href.startsWith('http:') || href.startsWith('https:') || href.startsWith('mailto:') || href.startsWith('#')) {
			continue;
		}
		href = href.split('#')[0];
		if (!href) continue;
		const target = normalize(join(dir, href));
		if (!existsSync(target)) missing.push(`${href} (${target})`);
	}
	return missing;
}

/** Docs that say what is true now. Decisions, the changelog and the audit are history. */
const CURRENT_DOCS = [
	'AGENTS.md',
	'README.md',
	'CLAUDE.md',
	'docs/BRIEF.md',
	'docs/PRODUCT_SPEC.md',
	'docs/RUNBOOK.md',
	'docs/TRIAGE.md',
	'docs/VISION.md',
];

describe('NEWS-165 vision and decisions', () => {
	it('records the target and the product that is running in docs/VISION.md', () => {
		const vision = read('docs/VISION.md');
		assert.match(vision, /philga7\/informed-news/);
		assert.match(vision, /https:\/\/themenonlab\.blog\/blog\/osint-shadowbroker-crucix-thinkcreate-intel-stack/);
		assert.match(vision, /mvp\/server/);
		assert.match(vision, /no review queue/);
		assert.match(vision, /Raw/);
		assert.match(vision, /Scoring/);
		assert.match(vision, /Output/);
		assert.match(vision, /no AI/);
		assert.match(vision, /scoring/i);
		assert.match(vision, /one API/i);
		assert.match(vision, /one MCP/i);
		assert.match(vision, /NEWS-509/);
		assert.match(vision, /The app has no alert tiers of its own/);
		assert.match(vision, /Briefs/);
		assert.match(vision, /Story Desk/);
		assert.match(vision, /NEWS-34/);
		assert.match(vision, /NEWS-35/);
		assert.match(vision, /Signals/);
		assert.match(vision, /Places/);
		// NEWS-239 (2026-12-26): what has shipped, where it is hosted, and who it is for.
		assert.match(vision, /independent analysts, researchers, and specialist writers/);
		assert.match(vision, /One shared catalog/);
		assert.match(vision, /\| Dashboard \| `\/` \| Shipped \|/);
		assert.match(vision, /\| Briefs \| `\/shell\/topics` \| Shipped \|/);
		assert.match(vision, /\| Story Desk \| `\/shell\/stories` \| Shipped/);
		assert.match(vision, /Cloudflare Workers Static Assets at `news\.informedcrew\.com`/);
		assert.match(vision, /`news-api\.informedcrew\.com`/);
		assert.match(vision, /\*\*Ingest:\*\* tailnet-only/);
		for (const stale of [
			/Kite/,
			/has not shipped/,
			/Hosting is Tailscale-only/,
			/dashboard UI is not built/,
			/FLASH|PRIORITY|ROUTINE/,
		]) {
			assert.doesNotMatch(vision, stale);
		}
	});

	it('defines the same eight glossary terms in VISION and STORY_DESK (NEWS-514)', () => {
		const table = (rel) => {
			const section = read(rel).split('\n## Glossary\n')[1]?.split('\n## ')[0] ?? '';
			return section.split('\n').filter((line) => line.startsWith('| **'));
		};
		const vision = table('docs/VISION.md');
		assert.deepEqual(
			vision.map((row) => row.match(/^\| \*\*(.+?)\*\*/)[1]),
			['Story', 'Hub / Branch', 'Entry', 'Source', 'Artifact', 'Link (`Related`)', 'Tag (`Also in`)', 'Panel'],
		);
		assert.deepEqual(table('docs/STORY_DESK.md'), vision);
		for (const rel of ['docs/VISION.md', 'docs/STORY_DESK.md']) {
			assert.match(read(rel), /living intelligence dossier/);
			assert.match(read(rel), /informed-brain/);
		}
	});

	it('records the Oct 23 decisions with a decision, a why, and what each rules out', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const oct23 = entries.filter((entry) => entry.startsWith('2026-10-23'));
		assert.ok(oct23.length >= 5, `expected several Oct 23 entries, got ${oct23.length}`);
		const dates = entries.map((entry) => entry.slice(0, 10));
		for (let i = 1; i < dates.length; i++) {
			assert.ok(
				dates[i - 1] >= dates[i],
				`entries are newest first: ${dates[i - 1]} then ${dates[i]}`,
			);
		}
		for (const entry of entries) {
			assert.match(entry, /^\d{4}-\d{2}-\d{2} — /);
			assert.match(entry, /\*\*Decision:\*\*/);
			assert.match(entry, /\*\*Why:\*\*/);
			assert.match(entry, /\*\*What it rules out:\*\*/);
		}
		assert.ok(oct23.length >= 9, `expected the Oct 23 set, got ${oct23.length}`);
		const trial = entries.find((entry) => entry.startsWith('2026-10-26 — Product spec'));
		assert.ok(trial, 'product spec trial decision missing');
		assert.match(trial, /PRODUCT_SPEC\.md/);
		assert.match(trial, /WHATS_NEW\.md/);
		assert.match(trial, /5 tickets have merged since it landed/);
		assert.match(decisions, /NEWS-167/);
		assert.match(decisions, /NEWS-168/);
		assert.match(decisions, /NEWS-169/);
		assert.match(decisions, /NEWS-67/);
		assert.match(decisions, /NEWS-84/);
		assert.match(decisions, /NEWS-57/);
		assert.match(decisions, /NEWS-170/);
		assert.match(decisions, /category chips/i);
		assert.match(decisions, /YouTube/);
		assert.match(decisions, /Track a question/);
		assert.match(decisions, /informed-brain/);
		assert.match(decisions, /at least 2 distinct publishers/);
		assert.match(decisions, /80%/);
		assert.match(decisions, /30 labeled items/);
		assert.match(decisions, /Phil labels/);
		assert.match(decisions, /duplicate grouping stays/);
		assert.match(decisions, /News Desk Bot story spotting/);
		assert.match(decisions, /keyboard/);
		assert.match(decisions, /filters/);
		assert.match(decisions, /shared links/);
		assert.match(decisions, /accessibility/);
		assert.match(decisions, /query expansion/);
		assert.match(decisions, /reachability is open/);
		assert.match(decisions, /NEWS-109/);
		const review = entries.find((entry) => entry.startsWith('2026-10-31 — Spec and plain-English changelog'));
		assert.ok(review, 'NEWS-175 review decision missing');
		assert.match(review, /NEWS-175/);
		assert.match(review, /Do not bump Last checked/);
		assert.match(review, /true at merge/);
		assert.match(review, /other repos/);
		assert.match(review, /\*\*Why:\*\*/);
		assert.match(review, /\*\*What it rules out:\*\*/);
	});

	it('orders the roadmap as the combined sequence and points agents at the new docs', () => {
		const roadmap = read('docs/ROADMAP.md');
		const agents = read('AGENTS.md');
		assert.match(roadmap, /\[VISION\.md\]\(VISION\.md\)/);
		assert.match(roadmap, /\[DECISIONS\.md\]\(DECISIONS\.md\)/);
		assert.match(agents, /docs\/VISION\.md/);
		assert.match(agents, /docs\/DECISIONS\.md/);

		const combined = roadmap.slice(
			roadmap.indexOf('### Combined order'),
			roadmap.indexOf('**Epic L'),
		);
		assert.ok(combined.length > 0, 'combined order section missing');
		const numbered = combined
			.split('\n')
			.filter((line) => /^\d+\. /.test(line))
			.join('\n')
			.replace(/\(https?:[^)]+\)/g, '');
		const keys = [...numbered.matchAll(/NEWS-\d+/g)].map((match) => match[0]);
		assert.deepEqual(keys, [
			'NEWS-131',
			'NEWS-155',
			'NEWS-174',
			'NEWS-165',
			'NEWS-171',
			'NEWS-167',
			'NEWS-172',
			'NEWS-173',
			'NEWS-109',
			'NEWS-110',
			'NEWS-111',
			'NEWS-112',
			'NEWS-168',
			'NEWS-169',
			'NEWS-190',
			'NEWS-193',
			'NEWS-191',
			'NEWS-192',
			'NEWS-170',
			'NEWS-200',
			'NEWS-195',
			'NEWS-201',
			'NEWS-39',
			'NEWS-202',
			'NEWS-203',
		]);
		assert.match(
			combined,
			/Reordered 2026-10-27: hosting pulled ahead of NEWS-168\/169, approved by Phil\./,
		);
		assert.match(
			combined,
			/\*\*Former current next\*\* \(paused 2026-11-12; see the next-wave note\) is \[NEWS-201\]\([^)]+\): Story Desk at `\/story`/,
		);
		assert.match(roadmap, /NEWS-175[\s\S]{0,400}\*\*Done\*\*/);
		assert.match(roadmap, /NEWS-182[\s\S]{0,200}\*\*Done\*\*/);
		assert.match(roadmap, /NEWS-168[\s\S]{0,120}\*\*Done\*\*/);
		assert.doesNotMatch(roadmap, /Process trial \(approved 2026-10-26\)/);
		assert.match(combined, /NEWS-139/);
		assert.match(combined, /NEWS-128/);
		assert.match(combined, /NEWS-121/);
		assert.match(combined, /do not block/);
		assert.match(combined, /NEWS-34/);
		assert.match(combined, /NEWS-35/);
		assert.match(combined, /correlation/i);
		assert.match(combined, /no ticket/);
		assert.doesNotMatch(roadmap, /waits until the remaining product work is done/);

		// NEWS-239: AGENTS points at ROADMAP for the order instead of repeating it.
		assert.match(agents, /\*\*Current next\*\* is read from the \[Current next\]\(docs\/ROADMAP\.md#current-next\)/);
		assert.match(agents, /\[NEWS-84\]\([^)]+\) \(topic-driven brief\) has shipped and is not current next/);
	});

	it('keeps relative links alive and says the topic scoring is retired', () => {
		for (const rel of ['docs/VISION.md', 'docs/DECISIONS.md', 'docs/ROADMAP.md', 'AGENTS.md']) {
			const missing = relativeLinkTargets(rel);
			assert.deepEqual(missing, [], `${rel} has dead relative links: ${missing.join(', ')}`);
		}

		const triage = read('docs/TRIAGE.md');
		const vision = read('docs/VISION.md');
		const decisions = read('docs/DECISIONS.md');
		assert.match(triage, /^# Topic scoring \(retired\)/);
		assert.doesNotMatch(`${vision}\n${decisions}`, /Ollama (runs|calls|triages)/i);
		assert.match(decisions, /duplicate grouping stays/);
		assert.match(decisions, /\[TRIAGE\.md\]\(TRIAGE\.md\)/);
		assert.match(decisions, /not the live triage record/);
	});

	it('records the Nov 12 UI direction and leaves the data layer proposed', () => {
		const vision = read('docs/VISION.md');
		assert.match(vision, /## UI direction/);
		assert.match(vision, /OSINT-style news dashboard/);
		assert.match(vision, /dark and minimalist/);
		assert.match(vision, /grok\.com\/dashboard/);
		assert.match(vision, /cfbtrack\.com/);
		assert.match(vision, /stocknear\.com/);
		assert.match(vision, /Telegram pings/);
		assert.match(vision, /Grok Bot chats and Pages/);
		assert.match(vision, /one-glance overview/);
		assert.match(vision, /stories that update in place/i);
		assert.match(vision, /what changed since you last looked/);
		assert.match(vision, /visible sources and filters/i);
		assert.match(vision, /Telegram stays for pings/);
		assert.match(vision, /Each ping deep-links to the new entry on the site/);
		assert.doesNotMatch(vision, /paused until the UI build is sequenced/);
		assert.doesNotMatch(vision, /Story Desk is next/);

		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const nov12 = entries.filter((entry) => entry.startsWith('2026-11-12'));
		const headings = nov12.map((entry) => entry.split('\n', 1)[0]);
		for (const title of [
			'Dashboard home is one screen',
			'Story page is a timeline',
			'Each tracker has its own +N new count',
			'CFP is one merged list',
			'Morning Telegram messages stay',
			'Telegram deep link opens at the new entry',
			'Data layer is proposed',
			'Feature tickets are on hold',
		]) {
			assert.ok(
				headings.some((heading) => heading.includes(title)),
				`missing 2026-11-12 decision: ${title}`,
			);
		}
		const proposed = nov12.find((entry) => entry.includes('Data layer is proposed'));
		assert.ok(proposed, 'data-layer decision missing');
		assert.match(proposed, /PROPOSED/);
		assert.match(proposed, /not decided/);
		assert.match(proposed, /Supabase \(Postgres\)/);
		assert.match(proposed, /Phil's Vercel account/);
		assert.match(proposed, /pending a design review/);
		assert.match(proposed, /no-Supabase-on-the-live-path invariant in \[AGENTS\.md\]/);
		assert.match(proposed, /design review has to decide that explicitly/);
		assert.match(proposed, /passed design review is not permission to wire Supabase in/);
		assert.match(proposed, /Phil has to change that invariant first/);
		assert.match(proposed, /developing stories, Morning items, and CFP roundups/);

		const home = nov12.find((entry) => entry.includes('Dashboard home is one screen'));
		assert.match(home, /N trackers have news/);
		assert.match(home, /Breaking/);
		assert.match(home, /Developing stories/);
		assert.match(home, /BLUF, weather, market brief, OSINT brief/);
		assert.match(home, /Citizen Free Press/);
		assert.match(home, /My topics/);

		const story = nov12.find((entry) => entry.includes('Story page is a timeline'));
		assert.match(story, /dated entries with sources/);
		assert.match(story, /part of/);

		const count = nov12.find((entry) => entry.includes('+N new count'));
		assert.match(count, /scrolls past the new entries/);
		assert.match(count, /not when the story is opened/);

		const cfp = nov12.find((entry) => entry.includes('CFP is one merged list'));
		assert.match(cfp, /newest first/);
		assert.match(cfp, /roundup time/);

		const morning = nov12.find((entry) => entry.includes('Morning Telegram messages stay'));
		assert.match(morning, /one line each/);
		assert.match(morning, /plus a link into the site/);

		const link = nov12.find((entry) => entry.includes('Telegram deep link'));
		assert.match(link, /highlighted/);

		const hold = nov12.find((entry) => entry.includes('Feature tickets are on hold'));
		assert.match(hold, /These feature tickets are on hold until the UI build tickets are sequenced/);
		assert.match(hold, /Tickets that are not on this list are not on hold/);
		assert.match(hold, /ask Phil before picking anything outside the dev-tooling queue or Epic K intake/);
		assert.match(hold, /superseded on that point/);
		assert.match(hold, /does not change their Jira status/);
		assert.match(hold, /recorded exception to the header rule/);

		const roadmap = read('docs/ROADMAP.md');
		const currentNext = roadmap.slice(
			roadmap.indexOf('## Current next'),
			roadmap.indexOf('## Sequence (build order)'),
		);
		// NEWS-239 (2026-12-26): Current next holds the post-pause order; earlier orders sit under History.
		assert.match(currentNext, /\*\*Live baseline:\*\*/);
		assert.match(currentNext, /\*\*Infrastructure pause:\*\*/);
		assert.match(currentNext, /\*\*Post-pause build order\*\* \(confirmed by Phil, Dec 26, 2026\)/);
		assert.match(currentNext, /Each step starts on Phil's go/);
		const orderKeys = currentNext
			.split('\n')
			.filter((line) => /^\| \d \|/.test(line))
			.map((line) => line.split('|').at(-2).match(/NEWS-\d+/)?.[0] ?? line.split('|')[3].match(/\*\*(.+?):?\*\*/)[1]);
		// NEWS-515 is Artifacts and NEWS-516 the runner upgrade; a row with no ticket would show its bold name.
		assert.deepEqual(orderKeys, [
			'NEWS-510',
			'NEWS-515',
			'NEWS-516',
			'NEWS-34',
			'NEWS-478',
			'NEWS-509',
			'NEWS-35',
		]);
		assert.doesNotMatch(currentNext, /waits for Phil's approval/);
		assert.match(currentNext, /next-wave note still holds for \[NEWS-220\]\([^)]+\) and \[NEWS-222\]/);
		const history = roadmap.indexOf('\n## History\n');
		assert.ok(history > roadmap.indexOf('## Agent rules of thumb'), 'History comes after the current state');
		for (const heading of [
			'### UI build sequence (2026-11-16)',
			'### UI-first order (2026-12-03)',
			'### Morning detail pages (2026-12-09)',
			'### Next order (2026-12-10)',
			'### Feeds off Grok Bot (2026-12-14)',
			'### Combined order (Oct 23, 2026; citation guard added Oct 26)',
		]) {
			assert.ok(roadmap.indexOf(heading) > history, `${heading} belongs under History`);
		}
		assert.match(currentNext, /They stay To Do in Jira on purpose/);
		assert.match(currentNext, /overrides the Jira-wins rule for them/);
		assert.match(currentNext, /do not start them from To Do, and do not rewrite this note to match Jira/);
		assert.match(currentNext, /\[NEWS-201\]\([^)]+\) is absorbed/);
		assert.match(
			currentNext,
			/\[NEWS-202\]\([^)]+\) and \[NEWS-203\]\([^)]+\) are superseded, as already recorded/,
		);
		assert.doesNotMatch(currentNext, /order will be proposed separately/);
		assert.doesNotMatch(currentNext, /No ticket is current next until that sequence is proposed/);
		assert.doesNotMatch(roadmap, /\*\*Current next\*\* \(paused/);
		assert.doesNotMatch(roadmap, /order will be proposed separately/);
		assert.doesNotMatch(roadmap, /No ticket is current next until that sequence is proposed/);
		assert.match(roadmap, /removes Kite Brief routes/);
		assert.match(roadmap, /Kite Brief cleanup/);
		assert.match(roadmap, /all paused 2026-11-12 \(see the next-wave note\)/);
		assert.match(roadmap, /product next \(now paused; see the next-wave note\)/);
		assert.doesNotMatch(roadmap, /as the product next\./);
		assert.match(roadmap, /### Next order \(2026-12-10\)/);
		// NEWS-221 left the paused list on 2026-12-07 (UI-first step 6, NEWS-344).
		assert.doesNotMatch(roadmap, /Mark as read and Mark all as read while signed out/);
		assert.match(roadmap, /\[NEWS-221\]\([^)]+\) was unpaused on 2026-12-07 and done with UI-first step 6/);
		assert.match(
			roadmap,
			/\*\*Former current next\*\* \(paused 2026-11-12; see the next-wave note\) is \[NEWS-201\]\([^)]+\): Story Desk at `\/story`/,
		);
		assert.doesNotMatch(roadmap, /\*\*Current next\*\* is \[NEWS-201\]/);

		const agents = read('AGENTS.md');
		const claude = read('CLAUDE.md');
		// NEWS-239: only NEWS-220 and NEWS-222 are still paused; NEWS-201 is absorbed.
		assert.match(claude, /Do not build NEWS-220 or NEWS-222 while the 2026-11-12 next-wave pause holds/);
		assert.match(claude, /do not build NEWS-201, which is absorbed/);
		assert.match(claude, /The build order is in `docs\/ROADMAP\.md` under "Current next"/);
		assert.match(agents, /\[NEWS-220\]\([^)]+\) and \[NEWS-222\]\([^)]+\) are paused/);
		for (const text of [agents, claude, read('.cursor/rules/news-roadmap.mdc')]) {
			assert.doesNotMatch(text, /order will be proposed separately|until the UI build order is proposed/);
			assert.doesNotMatch(text, /No ticket is current next/);
			assert.doesNotMatch(text, /NEWS-139|NEWS-219|NEWS-223/);
		}

		const whatsNew = read('docs/WHATS_NEW.md');
		const nov13Notes = whatsNew.split(/^## /m).find((entry) => entry.startsWith('2026-11-13'));
		assert.ok(nov13Notes, '2026-11-13 what\'s-new entry missing');
		assert.match(nov13Notes, /\*\*No user-visible change\.\*\*/);
	});

	it('records Postgres as the chosen data layer and keeps the proposed Supabase entry', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const chosen = entries.find(
			(entry) => entry.startsWith('2026-11-14') && entry.includes('Postgres is the data layer'),
		);
		assert.ok(chosen, '2026-11-14 Postgres decision missing');
		assert.match(chosen, /\*\*Decision:\*\*/);
		assert.match(chosen, /\*\*Why:\*\*/);
		assert.match(chosen, /\*\*What it rules out:\*\*/);
		assert.match(chosen, /SQLite is not chosen/);
		assert.match(chosen, /Supabase is not chosen/);
		assert.match(chosen, /data-layer memo's SQLite recommendation/);
		assert.match(chosen, /2026-11-12 — Data layer is proposed/);
		assert.match(chosen, /informed_news_qa/);
		assert.match(chosen, /does not stand Postgres up on the VPS/);
		assert.match(chosen, /informed-news-YYYY-MM-DD\.sql/);

		const proposed = entries.find((entry) => entry.startsWith('2026-11-12 — Data layer is proposed'));
		assert.ok(proposed, 'proposed Supabase entry was removed');
		assert.match(proposed, /PROPOSED/);
		assert.match(proposed, /not decided/);

		const vision = read('docs/VISION.md');
		assert.match(vision, /Postgres on the VPS holds accounts, stories and entries/);
		assert.match(vision, /users and data stay in the VPS Postgres/);
		assert.doesNotMatch(vision, /data layer is proposed there, not decided/);

		const agents = read('AGENTS.md');
		assert.match(agents, /Postgres is chosen over SQLite and Supabase/);
		assert.match(agents, /data-layer memo's SQLite recommendation is superseded/);
		assert.match(agents, /Do not call Supabase for data: the live path uses Supabase Auth only: no Supabase database, data API or storage/);
		assert.match(agents, /Using SQLite for stories, Morning items, or CFP roundups/);

		const roadmap = read('docs/ROADMAP.md');
		assert.match(roadmap, /NEWS-224/);
		assert.match(roadmap, /does not become current next/);
		assert.match(roadmap, /\[Next order \(2026-12-10\)\]\(#next-order-2026-12-10\) decides what is next/);
	});

	it('records NEWS-230 Postgres env layout alongside NEWS-224', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const news230 = entries.find((entry) =>
			entry.startsWith('2026-11-14 — QA uses the live Postgres'),
		);
		assert.ok(news230, '2026-11-14 NEWS-230 decision missing');
		assert.match(news230, /\*\*Decision:\*\*/);
		assert.match(news230, /\*\*Why:\*\*/);
		assert.match(news230, /\*\*What it rules out:\*\*/);
		assert.match(news230, /informed_news_qa/);
		assert.match(news230, /informed-news-db/);
		assert.match(news230, /postgres\.env/);

		const news224 = entries.find(
			(entry) => entry.startsWith('2026-11-14') && entry.includes('Postgres is the data layer'),
		);
		assert.ok(news224, 'NEWS-224 decision still present');
		assert.match(news224, /does not stand Postgres up on the VPS/);

		const roadmap = read('docs/ROADMAP.md');
		assert.match(roadmap, /NEWS-230/);
		assert.match(roadmap, /\[Next order \(2026-12-10\)\]\(#next-order-2026-12-10\) decides what is next/);
		assert.match(roadmap, /NEWS-224/);

		const whatsNew = read('docs/WHATS_NEW.md');
		const nov14 = whatsNew.split(/^## /m).find((entry) => entry.startsWith('2026-11-14'));
		assert.ok(nov14, '2026-11-14 whats-new entry missing');
		assert.match(nov14, /\*\*No user-visible change\.\*\*/);
	});

	it('records that QA compose cannot start Postgres (NEWS-231)', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const news231 = entries.find((entry) => entry.includes('NEWS-231'));
		assert.ok(news231, 'NEWS-231 decision missing');
		assert.match(news231, /\*\*Decision:\*\*/);
		assert.match(news231, /\*\*Why:\*\*/);
		assert.match(news231, /\*\*What it rules out:\*\*/);
		assert.match(news231, /no such service: postgres/);
		assert.match(news231, /informed_news_qa/);
		assert.match(news231, /instanceGuard/);
		assert.match(news231, /does not edit the server/);
	});

	it('records that informed-news-db is external (NEWS-232)', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const news232 = entries.find((entry) => entry.includes('NEWS-232'));
		assert.ok(news232, 'NEWS-232 decision missing');
		assert.match(news232, /\*\*Decision:\*\*/);
		assert.match(news232, /\*\*Why:\*\*/);
		assert.match(news232, /\*\*What it rules out:\*\*/);
		assert.match(news232, /docker network create informed-news-db/);
		assert.match(news232, /does not remove it/);
		assert.match(news232, /does not edit the server/);
		assert.match(news232, /Phil's approval/);
	});

	it('records that QA has its own Postgres role (NEWS-233)', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const news233 = entries.find((entry) => entry.includes('NEWS-233'));
		assert.ok(news233, 'NEWS-233 decision missing');
		assert.match(news233, /\*\*Decision:\*\*/);
		assert.match(news233, /\*\*Why:\*\*/);
		assert.match(news233, /\*\*What it rules out:\*\*/);
		assert.match(news233, /informed_news_qa/);
		assert.match(news233, /INFORMED_NEWS_QA_PASSWORD/);
		assert.match(news233, /instanceGuard/);
		assert.match(news233, /does not delete the server/);
		assert.match(news233, /Phil's approval/);

		const whatsNew = read('docs/WHATS_NEW.md');
		const nov15 = whatsNew.split(/^## /m).find((entry) => entry.startsWith('2026-11-15'));
		assert.ok(nov15, '2026-11-15 whats-new entry missing');
		assert.match(nov15, /\*\*No user-visible change\.\*\*/);

		const roadmap = read('docs/ROADMAP.md');
		assert.match(roadmap, /\[Next order \(2026-12-10\)\]\(#next-order-2026-12-10\) decides what is next/);
		assert.match(roadmap, /NEWS-233/);
	});

	it('records the Dec 10 next order (NEWS-239)', () => {
		const decisions = read('docs/DECISIONS.md');
		const entries = decisions.split(/^## /m).slice(1);
		const order = entries.find((entry) =>
			entry.startsWith('2026-12-10 — Next order after the UI-first order (NEWS-239)'),
		);
		assert.ok(order, '2026-12-10 next-order decision missing');
		assert.match(order, /\*\*Decision:\*\*/);
		assert.match(order, /\*\*Why:\*\*/);
		assert.match(order, /\*\*What it rules out:\*\*/);
		assert.match(order, /Story tracking starts with the bot routines posting to ingest \(step 6\)/);
		assert.match(order, /The server due-check comes later \(step 7\)/);
		assert.match(order, /UI comes before opening more data/);
		assert.match(order, /NEWS-377/);
		assert.match(order, /NEWS-356/);
		assert.match(order, /NEWS-363/);
		assert.match(order, /NEWS-362/);
		assert.match(order, /NEWS-378/);
		assert.match(order, /NEWS-354/);
		assert.match(order, /hidden on posts from today/);

		const roadmap = read('docs/ROADMAP.md');
		const section = roadmap.slice(
			roadmap.indexOf('### Next order (2026-12-10)'),
			roadmap.indexOf('Builder and approach:'),
		);
		assert.ok(section.length > 0, 'Next order section missing');
		// NEWS-388: the Round 4 keys are pinned too, each in its own row (step 3: NEWS-379; step 5: NEWS-380 to NEWS-387, with NEWS-362).
		const link = (key) => new RegExp(`\\[${key}\\]\\(https://informedcrew\\.atlassian\\.net/browse/${key}\\)`);
		for (const key of ['NEWS-377', 'NEWS-356', 'NEWS-363', 'NEWS-378', 'NEWS-354', 'NEWS-62', 'NEWS-63', 'NEWS-34', 'NEWS-35']) {
			assert.match(section, link(key), `${key} missing from Next order`);
		}
		const stepRow = (step) => section.split('\n').find((line) => line.startsWith(`| ${step} |`)) ?? '';
		assert.ok(stepRow(3), 'Next order step 3 row missing');
		assert.ok(stepRow(5), 'Next order step 5 row missing');
		assert.match(stepRow(3), link('NEWS-379'), 'NEWS-379 missing from Next order step 3');
		for (const key of ['NEWS-380', 'NEWS-381', 'NEWS-382', 'NEWS-383', 'NEWS-384', 'NEWS-385', 'NEWS-386', 'NEWS-387', 'NEWS-362']) {
			assert.match(stepRow(5), link(key), `${key} missing from Next order step 5`);
		}
		assert.match(section, /\| 1 \| \*\*Done\*\* \(PR #402\)/);
		assert.match(section, /\| 3 \| \*\*Done\*\* \(\[decision\]\(DECISIONS\.md#2026-12-11--round-4-dynamic-home-drawings-approved-news-379\)\)/);
		assert.match(section, /outside this repo/);
		assert.match(section, /The Home skeleton waits for the panel layout/);
		assert.match(section, /hidden on posts from today/);
	});

	it('does not plan to move topic summaries to Anthropic (NEWS-438)', () => {
		const queue = read('docs/ROADMAP.md').split('## Current next')[1].split('\n## ')[0];
		assert.doesNotMatch(queue, /^\|.*(?:Topic Brief cutover|NEWS-438)/m);
		for (const rel of CURRENT_DOCS) {
			assert.doesNotMatch(
				read(rel),
				/(?:summaries|full stories)[^.\n]{0,80}(?:move|moves|moving) (?:in)?to (?:Anthropic|Claude|the same model split)/i,
				rel,
			);
		}
		const decision = read('docs/decisions/2027-01-01-no-topic-summaries.md');
		assert.match(decision, /\*\*Decision:\*\* Phil, Jan 1, 2027: .*topic summaries will not move to Anthropic/);
	});

	it('names no topic scorer, now or to be chosen (NEWS-520)', () => {
		for (const rel of CURRENT_DOCS) {
			const text = read(rel);
			assert.doesNotMatch(text, /\bJev (?:scores|checks|says|judges|headline|body|call|questions?)\b/, rel);
			assert.doesNotMatch(text, /TypeSafe \/ Jev|replaces Jev|Ollama writes|Brief verbiage/, rel);
			assert.doesNotMatch(text, /scor(?:er|ing)[^.\n]{0,80}(?:not settled|to be chosen|to be decided|TBD)/i, rel);
		}
		assert.match(read('docs/TRIAGE.md'), /nothing replaces it/);
		assert.match(
			read('docs/decisions/2027-01-01-topic-scoring-not-replaced.md'),
			/\*\*Decision:\*\* Phil, Jan 1, 2027: TypeSafe is retired with no replacement/,
		);
	});

	it('has no runbook steps for turning the retired provider keys on or off (NEWS-520)', () => {
		const runbook = read('docs/RUNBOOK.md');
		assert.doesNotMatch(runbook, /Keys on and off|[Pp]rovider keys|keys-off|^(?:OLLAMA|TYPESAFE)_API_KEY=/m);
		assert.match(runbook, /### Retiring Ollama Cloud and TypeSafe/);
	});
});
