// Checks a feeder runs on its own item before a dry run prints it or a post sends it, so a bad
// item stops here instead of as a 422 from the site. They mirror docs/INGEST.md.
const ID = /^[A-Za-z0-9._:-]{1,200}$/;
const ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isId = (x) => typeof x === 'string' && ID.test(x);
export const isZonedTime = (x) => typeof x === 'string' && ZONED.test(x) && !Number.isNaN(Date.parse(x));
export const isDate = (x) => typeof x === 'string' && DATE.test(x);
/** A YYYY-MM-DD that is on the calendar: Feb 30 is not. */
export const isRealDate = (x) => isDate(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) && new Date(`${x}T00:00:00Z`).toISOString().startsWith(x);
export const isText = (x, max = Infinity) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
export const isInt = (x) => Number.isInteger(x);

/** The common `morning` fields. Returns an error text or null. */
export function checkMorning(item, card) {
	if (item?.kind !== 'morning') return 'kind must be morning';
	if (!isId(item.id)) return 'id breaks the id rules';
	if (item.card !== card) return `card must be ${card}`;
	if (!new RegExp(`(^|:)${card}:\\d{4}-\\d{2}-\\d{2}$`).test(item.id)) return `id must end ${card}:<YYYY-MM-DD>`;
	if (!isText(item.body)) return 'body is required';
	if (!isZonedTime(item.postedAt)) return 'postedAt must be a time with its zone';
	if (item.data !== undefined && JSON.stringify(item.data).length > 32 * 1024) return 'data is over 32 KB';
	return null;
}
