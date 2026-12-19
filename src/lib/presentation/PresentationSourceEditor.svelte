<script lang="ts">
	import { onMount } from 'svelte';
	import { reportError } from '#lib/report.js';
	import { presentationSourceBindings } from './source-keymap';

	let {
		initial,
		ariaLabel,
		ariaDescribedBy,
		onchange
	}: {
		initial: string;
		ariaLabel: string;
		ariaDescribedBy: string;
		onchange: (value: string) => void;
	} = $props();

	let host: HTMLDivElement;
	let view: import('@codemirror/view').EditorView | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;

	export function getValue(): string {
		return view?.state.doc.toString() ?? initial;
	}

	export function focus(): void {
		view?.focus();
	}

	onMount(() => {
		let disposed = false;
		void (async () => {
			try {
				const [
					{ EditorState },
					{
						EditorView,
						drawSelection,
						highlightActiveLine,
						highlightActiveLineGutter,
						keymap,
						lineNumbers
					},
					commands,
					{ sourceTheme }
				] = await Promise.all([
					import('@codemirror/state'),
					import('@codemirror/view'),
					import('@codemirror/commands'),
					// The Source mode theme of the editor lot: mono 13, 52 px Dim gutter,
					// active line on Hover, TextSel selection.
					import('../source-extensions')
				]);
				if (disposed) return;
				view = new EditorView({
					state: EditorState.create({
						doc: initial,
						extensions: [
							EditorView.lineWrapping,
							sourceTheme(),
							// Source panel (op/screens/slides/_lib.jsx SourceView): pt 16,
							// 22 px lines.
							EditorView.theme({
								'.cm-scroller': { lineHeight: '22px' },
								'.cm-content': { padding: '16px 16px 16px 0' }
							}),
							lineNumbers(),
							drawSelection(),
							highlightActiveLine(),
							highlightActiveLineGutter(),
							commands.history(),
							keymap.of([
								...presentationSourceBindings(commands.defaultKeymap),
								...commands.historyKeymap
							]),
							EditorView.updateListener.of((update) => {
								if (!update.docChanged) return;
								clearTimeout(timer);
								// Keep draft persistence off the input path. Apply reads the
								// native document directly.
								timer = setTimeout(() => {
									if (view) onchange(view.state.doc.toString());
								}, 200);
							})
						]
					}),
					parent: host
				});
				view.focus();
			} catch (error) {
				reportError('presentation source editor load (CodeMirror)', error);
			}
		})();
		return () => {
			disposed = true;
			clearTimeout(timer);
			view?.destroy();
			view = null;
		};
	});
</script>

<div
	bind:this={host}
	class="source-editor"
	role="textbox"
	aria-label={ariaLabel}
	aria-describedby={ariaDescribedBy}
	data-testid="slide-source-editor"
></div>

<style>
	.source-editor {
		flex: 1;
		min-height: 6em;
		width: 100%;
		overflow: auto;
		background: var(--color-page);
		color: var(--color-ink);
		font: 13px/1.6 var(--font-mono, monospace);
	}
	/* Decision D15: a coarse pointer keeps the 16 px source text. */
	:global(:root:not([data-touch-capable='true'])) .source-editor {
		--mdsh-source-font-size: 13px;
	}

	.source-editor :global(.cm-editor) {
		height: 100%;
		min-height: 6em;
	}

	.source-editor :global(.cm-scroller) {
		font: inherit;
	}
</style>
