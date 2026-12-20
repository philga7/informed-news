import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ENTRY_LABELS, entryLabelChip } from '$lib/dashboard/entryLabels';
import LandingPage from './LandingPage.svelte';
import { INVITE_ADDRESS } from './addresses';

afterEach(cleanup);

describe('the landing page (NEWS-457, Main and PhoneLanding drawings)', () => {
	it('has the drawn words and no example story card', () => {
		render(LandingPage);
		expect(screen.getByText('INVITE ONLY · EARLY TEST')).toBeVisible();
		expect(
			screen.getByRole('heading', { level: 1, name: 'Follow a few situations. See what changed since you last looked.' }),
		).toBeVisible();
		expect(
			screen.getByText(
				'Each update says what it rests on: a ruling, an official record, two outlets, one outlet, or a claim with nothing behind it. Sources are one tap away.',
			),
		).toBeVisible();
		expect(screen.queryByText(/SpaceX/)).not.toBeInTheDocument();
		expect(screen.queryByText(/frozen at build/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/not live/i)).not.toBeInTheDocument();
	});

	it('links Sign in and How labels are set, and names the invite address', () => {
		render(LandingPage);
		const hero = screen.getByRole('region', { name: 'Welcome' });
		expect(within(hero).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/shell/sign-in');
		expect(within(hero).getByRole('link', { name: 'How labels are set' })).toHaveAttribute('href', '/how-it-works#labels');
		expect(within(hero).getByText(INVITE_ADDRESS)).toBeVisible();
		expect(INVITE_ADDRESS).toBe('inviteinformednews+informedcrewbot@mail.grokbot.com');
		expect(within(hero).getByText(/Accounts are by invitation\. No account\? Ask for one at/)).toBeVisible();
	});

	it('has the three steps and the eight labels, and the link to what each means', () => {
		render(LandingPage);
		expect(screen.getByText('1 · Follow')).toBeVisible();
		expect(screen.getByText('2 · Come back')).toBeVisible();
		expect(screen.getByText('3 · Catch up and check')).toBeVisible();
		expect(screen.getByText("Read only what's new since your last visit. Every update carries a label and its sources.")).toBeVisible();
		expect(screen.getByText('The eight labels')).toBeVisible();
		const more = screen.getByRole('link', { name: /What each one means/ });
		expect(more).toHaveAttribute('href', '/how-it-works#labels');
		for (const label of ENTRY_LABELS) {
			const chip = entryLabelChip(label);
			expect(screen.getByText(chip.text)).toBeVisible();
		}
	});
});
