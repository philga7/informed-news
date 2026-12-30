/**
 * The approval page's two calls (NEWS-545): `GET` and `POST /api/me/assistant-connect`. Both
 * answer a plain result and never throw.
 */
import { apiUrl } from '$lib/api/apiUrl';

const CONNECT_URL = apiUrl('/api/me/assistant-connect');

/** Why there is nothing to allow. `sign-in` is also the answer to a site-password session. */
export type NoAsk = { kind: 'sign-in' } | { kind: 'gone' } | { kind: 'not-available' } | { kind: 'unreachable' }
	/** Another account signed in, in another window, since the page named one. */
	| { kind: 'other-account' };
export type Ask = { kind: 'ask'; app: string; returnsTo: string };

async function call(url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
	try {
		const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...init });
		const body: unknown = await response.json().catch(() => null);
		return { status: response.status, body: typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {} };
	} catch {
		return { status: 0, body: {} };
	}
}

function without(status: number): NoAsk {
	if (status === 401 || status === 403) return { kind: 'sign-in' };
	if (status === 404) return { kind: 'not-available' };
	if (status === 409) return { kind: 'other-account' };
	return status === 410 ? { kind: 'gone' } : { kind: 'unreachable' };
}

/** Who asks, and where the answer goes. */
export async function readAsk(request: string): Promise<Ask | NoAsk> {
	const { status, body } = await call(`${CONNECT_URL}?request=${encodeURIComponent(request)}`, {});
	const { app, returnsTo } = body;
	return status === 200 && typeof app === 'string' && typeof returnsTo === 'string'
		? { kind: 'ask', app, returnsTo }
		: without(status);
}

/** Sends the reader's answer. `back` is the address that takes it to the app. */
export async function answerAsk(request: string, account: string, allow: boolean): Promise<{ kind: 'back'; to: string } | NoAsk> {
	const { status, body } = await call(CONNECT_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ request, account, allow }),
	});
	return status === 200 && typeof body.redirect === 'string' ? { kind: 'back', to: body.redirect } : without(status);
}
