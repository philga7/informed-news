import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import LiveChip, { type LiveStatus } from './LiveChip.svelte';

const live: LiveStatus = { state: 'live', since: null, asOf: null };

afterEach(cleanup);

describe('LiveChip open line', () => {
	it('toggles the line on click', async () => {
		render(LiveChip, { status: live });
		const chip = screen.getByRole('button', { name: 'Live updates: LIVE' });
		expect(chip).toHaveAttribute('aria-expanded', 'false');
		await fireEvent.click(chip);
		expect(chip).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByRole('status', { name: '' })).toBeInTheDocument();
		await fireEvent.click(chip);
		expect(chip).toHaveAttribute('aria-expanded', 'false');
	});

	it('closes on Escape and puts focus back on the chip', async () => {
		render(LiveChip, { status: live });
		const chip = screen.getByRole('button', { name: 'Live updates: LIVE' });
		await fireEvent.click(chip);
		expect(chip).toHaveAttribute('aria-expanded', 'true');
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(chip).toHaveAttribute('aria-expanded', 'false');
		expect(chip).toHaveFocus();
	});

	it('ignores Escape while closed', async () => {
		render(LiveChip, { status: live });
		const chip = screen.getByRole('button', { name: 'Live updates: LIVE' });
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(chip).toHaveAttribute('aria-expanded', 'false');
		expect(chip).not.toHaveFocus();
	});
});
