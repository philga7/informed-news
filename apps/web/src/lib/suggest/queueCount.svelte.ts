import { readQueue } from './suggestions';

/** How many suggestions wait (NEWS-522), for the admin's Suggestions tab. The queue page sets it as it answers. */
export const queueCount = $state({ waiting: 0 });

export async function refreshQueueCount(): Promise<void> {
	const queue = await readQueue();
	if (queue.kind === 'ready') queueCount.waiting = queue.value.counts.waiting;
}
