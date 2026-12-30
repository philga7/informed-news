// The Market card (NEWS-415). Rules: docs/feeders/market.md (from Market Bot's spec, approved by Phil Dec 9, 2026).
import { readFile } from 'node:fs/promises';
import { DataError, fetchSource } from '../lib/http.mjs';
import { etDate, etIso, etParts } from '../lib/time.mjs';
import { isTradingDay, previousTradingDay } from '../lib/nyse.mjs';
import { checkMorning, isText } from '../lib/checks.mjs';

export const CRYPTO_ETFS = ['IBIT', 'FBTC', 'ETHA', 'FETH'];
export const BODY_MAX = 150;
const MOVER_MIN_PCT = 1;
const WINDOW = [6 * 60 + 40, 7 * 60 + 15]; // acts from 6:40 to 7:15 AM ET
const INDEXES = { sp: ['^GSPC', 'S&P 500'], nasdaq: ['^IXIC', 'Nasdaq'], dow: ['^DJI', 'Dow'], vix: ['^VIX', 'VIX'] };
const DEFAULT_MOVERS = new URL('./movers.json', import.meta.url);
const USER_AGENT = 'Mozilla/5.0 (compatible; informed-news-feeders)';

// Halves away from zero, so a move and its opposite read the same.
const round2 = (x) => (Math.sign(x) * Math.round(Math.abs(x) * 100)) / 100 || 0;
const MAX_MOVERS = 25;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/** Yahoo's public chart endpoint, the one yfinance reads. `daily` for closes, `pre` for premarket. */
export function chartUrl(symbol, kind, host = 'query1') {
	const q = kind === 'daily' ? 'range=5d&interval=1d&includePrePost=false' : 'range=1d&interval=1m&includePrePost=true';
	return `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${q}`;
}

/** A chart from query1, with one retry; if that fails, from query2 (Yahoo's other public host). */
async function fetchChart(what, symbol, kind, opts) {
	try {
		return await fetchSource(what, chartUrl(symbol, kind), opts);
	} catch {
		return fetchSource(what, chartUrl(symbol, kind, 'query2'), opts);
	}
}

function series(answer) {
	const r = answer?.chart?.result?.[0];
	if (!r) return null;
	const ts = r.timestamp ?? [];
	const close = r.indicators?.quote?.[0]?.close ?? [];
	return { meta: r.meta ?? {}, points: ts.map((t, i) => [t, close[i]]).filter(([t, c]) => isNum(t) && isNum(c)) };
}

/**
 * The last regular-session close before `today` (ET) and its change from the close before, or null when
 * a price is missing. A bar dated today is left out (the VIX trades from about 3:15 AM ET, so a 6:45 AM
 * chart can hold a live VIX), and the last close must be from the trading day before today.
 */
export function lastClose(answer, today) {
	const s = series(answer);
	if (!s) return null;
	const points = s.points.filter(([t]) => etDate(new Date(t * 1000)) < today);
	if (points.length < 2) return null;
	const [t, last] = points.at(-1);
	const day = etDate(new Date(t * 1000));
	if (day !== previousTradingDay(today)) return null;
	const prev = points.at(-2)[1];
	if (!(prev > 0)) return null;
	return { value: round2(last), changePct: round2((last / prev - 1) * 100), day };
}

/** The last premarket price today and its change from the previous close, or null with none. */
export function premarket(answer) {
	const s = series(answer);
	const pre = s?.meta?.currentTradingPeriod?.pre;
	const prev = s?.meta?.previousClose ?? s?.meta?.chartPreviousClose;
	if (!s || !pre || !(prev > 0)) return null;
	const inPre = s.points.filter(([t]) => t >= pre.start && t < pre.end);
	if (!inPre.length) return null;
	const price = inPre.at(-1)[1];
	return { price: round2(price), changePct: round2((price / prev - 1) * 100) };
}

export function direction(pct) {
	const r = round2(pct);
	if (r === 0) return 'FLAT';
	return `${r > 0 ? 'UP' : 'DOWN'} ${Math.abs(r).toFixed(2)}%`;
}

/** The biggest premarket move of 1% or more, crypto ETFs left out; null when none. */
export function pickMover(moves) {
	let best = null;
	for (const [ticker, m] of Object.entries(moves)) {
		if (CRYPTO_ETFS.includes(ticker) || !m || !isNum(m.changePct)) continue;
		if (Math.abs(m.changePct) < MOVER_MIN_PCT) continue;
		if (!best || Math.abs(m.changePct) > Math.abs(best.changePct)) best = { ticker, changePct: m.changePct };
	}
	return best;
}

/** Two short sentences: last session's indexes, then the mover, else Bitcoin ETFs, else the VIX. */
export function buildBody({ sp, nasdaq, dow, vix, mover, ibit }, { max = BODY_MAX } = {}) {
	const second = mover
		? `${mover.ticker} is ${direction(mover.changePct)} premarket.`
		: ibit
			? `Bitcoin ETFs are ${direction(ibit.changePct)} premarket.`
			: `The VIX is at ${vix.value.toFixed(2)}.`;
	const withDow = dow ? `Last session the S&P 500 closed ${direction(sp.changePct)}, the Nasdaq ${direction(nasdaq.changePct)} and the Dow ${direction(dow.changePct)}. ${second}` : null;
	if (withDow && withDow.length <= max) return withDow;
	return `Last session the S&P 500 closed ${direction(sp.changePct)} and the Nasdaq ${direction(nasdaq.changePct)}. ${second}`;
}

export function buildQuotes({ sp, nasdaq, vix }) {
	return [
		{ label: 'S&P', value: sp.value, changePct: sp.changePct },
		{ label: 'Nasdaq', value: nasdaq.value, changePct: nasdaq.changePct },
		{ label: 'VIX', value: vix.value, changePct: vix.changePct }
	];
}

/** Up to two notes. No holdings notes ("Needs attention", "Notable holding") until Phil decides. */
export function buildNotes({ crypto }) {
	const moved = CRYPTO_ETFS.filter((t) => crypto[t]).map((t) => `${t} ${direction(crypto[t].changePct)}`);
	return moved.length ? [`Crypto ETFs premarket: ${moved.join(', ')}.`] : [];
}

export function validateMarket(item) {
	const common = checkMorning(item, 'market');
	if (common) return common;
	const q = item.data?.quotes;
	if (!Array.isArray(q) || q.length < 1 || q.length > 20) return 'data.quotes must hold 1 to 20 quotes';
	if (q.map((x) => x.label).join('|') !== 'S&P|Nasdaq|VIX') return 'quote labels must be S&P, Nasdaq, VIX';
	if (!q.every((x) => isNum(x.value) && (x.changePct === undefined || isNum(x.changePct)))) return 'quote values must be numbers';
	const n = item.data.notes ?? [];
	if (!Array.isArray(n) || n.length > 2 || !n.every((x) => isText(x, 500))) return 'notes must be up to 2 lines';
	return null;
}

/** The mover list. It is optional, so an unreadable list is logged and treated as empty: the card still posts. */
async function moverTickers(env, log) {
	try {
		const list = JSON.parse(await readFile(env.MARKET_MOVERS_FILE || DEFAULT_MOVERS, 'utf8')).tickers;
		return Array.isArray(list) ? list.filter((t) => typeof t === 'string' && /^[A-Z0-9.^-]{1,12}$/.test(t)).slice(0, MAX_MOVERS) : [];
	} catch {
		log('the mover list could not be read; going on without movers');
		return [];
	}
}

async function build(ctx) {
	const { fetch, sleep, now, env } = ctx;
	const t = now();
	const day = etDate(t);
	// The window first: the off-season cron run stops here, before anything else can fail.
	const p = etParts(t);
	const minutes = p.hour * 60 + p.minute;
	if (!ctx.argv?.includes('--any-time') && (minutes < WINDOW[0] || minutes > WINDOW[1])) {
		return { skip: 'outside 6:40 to 7:15 AM ET (the other cron line covers this season)' };
	}
	if (!isTradingDay(day)) return { skip: `${day} is not an NYSE trading day` };
	const headers = { 'user-agent': USER_AGENT };

	const idx = {};
	for (const [key, [symbol, name]] of Object.entries(INDEXES)) {
		let answer = null;
		try {
			answer = await fetchChart(`the ${name} quote`, symbol, 'daily', { fetch, sleep, headers });
		} catch (err) {
			if (key !== 'dow') throw err;
		}
		idx[key] = answer ? lastClose(answer, day) : null;
		if (!idx[key] && key !== 'dow') throw new DataError(`the ${name} price is missing`);
	}

	ctx.good({ rows: Object.values(idx).filter(Boolean).length, atLeast: 3, coversTo: idx.sp.day });

	const pre = async (symbol) => {
		try {
			return premarket(await fetchChart(`${symbol} premarket`, symbol, 'pre', { fetch, sleep, headers, retryDelayMs: 2000, timeoutMs: 8000 }));
		} catch {
			return null;
		}
	};
	const crypto = {};
	for (const s of CRYPTO_ETFS) crypto[s] = await pre(s);
	const moves = {};
	for (const s of await moverTickers(env, ctx.log)) if (!CRYPTO_ETFS.includes(s)) moves[s] = await pre(s);

	const parts = { ...idx, mover: pickMover(moves), ibit: crypto.IBIT };
	const notes = buildNotes({ crypto });
	return {
		kind: 'morning',
		id: `market:${day}`,
		card: 'market',
		body: buildBody(parts),
		postedAt: etIso(now()),
		data: { quotes: buildQuotes(idx), ...(notes.length ? { notes } : {}) }
	};
}

export const marketSpec = Object.freeze({ name: 'market', tokenKey: 'MARKET_FEEDER_TOKEN', reports: true, build, validate: validateMarket });
