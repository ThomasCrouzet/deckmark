import type { KeyBinding } from '@codemirror/view';

// Mod-/ belongs to the global Source mode command. Keep the presentation
// source editor from consuming it, as in SourceEditor and CodeEditor.
export function presentationSourceBindings(bindings: readonly KeyBinding[]): KeyBinding[] {
	return bindings.filter((binding) => binding.key !== 'Mod-/');
}
