import { render, screen } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';

vi.mock('$app/paths', () => ({
	resolve: (path: string) => path
}));

import ErrorPage from './+error.svelte';
import { i18n } from '#lib/i18n/index.js';

it('shows a way back to the app on an unknown path', () => {
	i18n.locale = 'en';
	render(ErrorPage);
	expect(screen.getByRole('heading', { name: 'Page unavailable' })).toBeInTheDocument();
	expect(
		screen.getByText('This page could not be opened. It may be missing, or it did not load.')
	).toBeInTheDocument();
	const back = screen.getByRole('link', { name: 'Back to DeckMark' });
	expect(back).toHaveAttribute('href', '/');
});
