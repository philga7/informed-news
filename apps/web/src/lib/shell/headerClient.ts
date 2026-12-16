import { isHeaderUpdates, type HeaderUpdates } from './headerTimes';
import { apiUrl } from '$lib/api/apiUrl';

/** The header's update times for pages that do not read the dashboard. Null when unavailable. */
export async function fetchHeaderUpdates(): Promise<HeaderUpdates | null> {
	try {
		const response = await fetch(apiUrl('/api/dashboard/updates'), { credentials: 'include', cache: 'no-store' });
		if (!response.ok) return null;
		const body: unknown = await response.json();
		if (typeof body !== 'object' || body === null) return null;
		const updates = (body as Record<string, unknown>).updates;
		return isHeaderUpdates(updates) ? updates : null;
	} catch {
		return null;
	}
}
