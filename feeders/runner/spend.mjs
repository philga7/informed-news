// The runner's daily Claude spend, in its state file, by ET day (NEWS-417).
import { etDate } from '../lib/time.mjs';

export function spentToday(data, now) {
	return data?.spend?.day === etDate(now) ? Number(data.spend.usd) || 0 : 0;
}

export function addSpend(data, usd, now) {
	data.spend = { day: etDate(now), usd: spentToday(data, now) + usd };
}

export function capReached(data, cap, now) {
	return spentToday(data, now) >= cap;
}

/** True once a day: whether the cap line still has to be sent today (and marks it sent). */
export function takeCapNotice(data, now) {
	const day = etDate(now);
	if (data.capNotified === day) return false;
	data.capNotified = day;
	return true;
}
