import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
// The top bar renders the mode switch of PhoneDocumentBar.svelte (variant
// 'toolbar'). The phone document bar renders the same control.
import ModeSwitch from './PhoneDocumentBar.svelte';
import { filesStore } from '#lib/files.svelte.js';
import type { EditMode } from '#lib/types.js';

function defaultProps(mode: EditMode = 'wysiwyg') {
	return {
		mode,
		variant: 'toolbar' as const,
		onSetMode: vi.fn()
	};
}

beforeEach(() => {
	filesStore.files = [];
	filesStore.activeId = null;
});

describe('PhoneDocumentBar - mode radio group keyboard navigation', () => {
	it('calls onSetMode with source after ArrowRight from wysiwyg', async () => {
		const user = userEvent.setup();
		const props = defaultProps('wysiwyg');
		render(ModeSwitch, { props });

		const radioGroup = screen.getByRole('radiogroup', { name: /mode d'édition/i });
		radioGroup.focus();
		await user.keyboard('{ArrowRight}');

		expect(props.onSetMode).toHaveBeenCalledWith('source');
	});

	it('wraps to read mode after ArrowLeft from wysiwyg', async () => {
		const user = userEvent.setup();
		const props = defaultProps('wysiwyg');
		render(ModeSwitch, { props });

		const radioGroup = screen.getByRole('radiogroup', { name: /mode d'édition/i });
		radioGroup.focus();
		await user.keyboard('{ArrowLeft}');

		expect(props.onSetMode).toHaveBeenCalledWith('read');
	});
});
