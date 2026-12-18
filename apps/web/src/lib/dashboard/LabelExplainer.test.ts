import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ENTRY_LABELS, entryLabelChip, entryLabelRestsOn } from './entryLabels';
import LabelExplainer from './LabelExplainer.svelte';
import { reportHref } from './reportLink';

afterEach(() => cleanup());

describe('entryLabelRestsOn', () => {
	it('has a line for every stored label, taken from the Methodology copy', () => {
		for (const label of ENTRY_LABELS) expect(entryLabelRestsOn(label).length).toBeGreaterThan(10);
		expect(entryLabelRestsOn('single_outlet')).toBe('one outlet, not yet confirmed by anyone else.');
	});
});

describe('LabelExplainer', () => {
	it('is a closed button named for the label', () => {
		render(LabelExplainer, { label: 'single_outlet', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /SINGLE OUTLET/ });
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(screen.queryByText(/Rests on:/)).toBeNull();
	});

	it('opens in place on click with the rests-on line, the source count and the Methodology link', async () => {
		render(LabelExplainer, { label: 'single_outlet', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /SINGLE OUTLET/ });
		await fireEvent.click(button);
		expect(button.getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByText(/Rests on:/).parentElement?.textContent).toContain(
			'one outlet, not yet confirmed by anyone else.',
		);
		expect(screen.getByText('This update: 1 source.')).toBeTruthy();
		const link = screen.getByRole('link', { name: /How labels are set/ });
		expect(link.getAttribute('href')).toBe('/how-it-works#label-single_outlet');
	});

	it('says sources in the plural and leaves the line out for none', async () => {
		const { unmount } = render(LabelExplainer, { label: 'reported', sourceCount: 2 });
		await fireEvent.click(screen.getByRole('button', { name: /REPORTED/ }));
		expect(screen.getByText('This update: 2 sources.')).toBeTruthy();
		unmount();
		render(LabelExplainer, { label: 'reported', sourceCount: 0 });
		await fireEvent.click(screen.getByRole('button', { name: /REPORTED/ }));
		expect(screen.queryByText(/This update:/)).toBeNull();
	});

	it('Esc closes the panel and returns focus to the button', async () => {
		render(LabelExplainer, { label: 'working', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /WORKING/ });
		button.focus();
		// A real Enter or Space on a button fires click (the Playwright spec presses the keys).
		await fireEvent.click(button);
		expect(button.getAttribute('aria-expanded')).toBe('true');
		await fireEvent.keyDown(document, { key: 'Escape' });
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(document.activeElement).toBe(button);
	});

	it('closes on a press outside, not on a press inside', async () => {
		render(LabelExplainer, { label: 'working', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /WORKING/ });
		await fireEvent.click(button);
		await fireEvent.click(screen.getByText(/Rests on:/));
		expect(button.getAttribute('aria-expanded')).toBe('true');
		await fireEvent.click(document.body);
		expect(button.getAttribute('aria-expanded')).toBe('false');
	});

	it('the button toggles closed on a second click', async () => {
		render(LabelExplainer, { label: 'official', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /OFFICIAL/ });
		await fireEvent.click(button);
		await fireEvent.click(button);
		expect(button.getAttribute('aria-expanded')).toBe('false');
	});

	it('opening a second explainer closes the first', async () => {
		render(LabelExplainer, { label: 'official', sourceCount: 1 });
		render(LabelExplainer, { label: 'working', sourceCount: 1 });
		const first = screen.getByRole('button', { name: /OFFICIAL/ });
		const second = screen.getByRole('button', { name: /WORKING/ });
		await fireEvent.click(first);
		await fireEvent.click(second);
		expect(first.getAttribute('aria-expanded')).toBe('false');
		expect(second.getAttribute('aria-expanded')).toBe('true');
	});

	it('leaves an Esc another handler already took alone', async () => {
		render(LabelExplainer, { label: 'official', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /OFFICIAL/ });
		await fireEvent.click(button);
		const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
		event.preventDefault();
		document.dispatchEvent(event);
		await Promise.resolve();
		expect(button.getAttribute('aria-expanded')).toBe('true');
	});

	it('wires aria-controls to the panel', async () => {
		render(LabelExplainer, { label: 'official', sourceCount: 1 });
		const button = screen.getByRole('button', { name: /OFFICIAL/ });
		await fireEvent.click(button);
		const id = button.getAttribute('aria-controls') ?? '';
		expect(document.getElementById(id)?.textContent).toContain('Rests on:');
	});

	it('the chip words match the label chip', () => {
		render(LabelExplainer, { label: 'claim_no_new_evidence', sourceCount: 1 });
		expect(screen.getByRole('button').textContent).toContain(entryLabelChip('claim_no_new_evidence').text);
	});
});

describe('reportHref', () => {
	it('is a mailto to the reports address with the story and entry ids in the subject', () => {
		const href = reportHref('story-1', 'entry 9');
		expect(href.startsWith('mailto:informednewsbugs+informedcrewbot@mail.grokbot.com?subject=')).toBe(true);
		const subject = decodeURIComponent(href.split('subject=')[1]);
		expect(subject).toContain('story-1');
		expect(subject).toContain('entry 9');
	});
});
