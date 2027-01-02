<script lang="ts">
	// The marks of agent text in the document view (issue #1031). This
	// component carries the marks along with the active document, sends them to
	// the editor or to the Read view, and puts the controls in the top bar.
	import {
		followText,
		loadMarks,
		marksOf,
		saveAllMarks,
		sweepMarks
	} from '#lib/agent/mark-store.js';
	import { agentMarkState, setMarksVisible } from '#lib/agent/mark-state.svelte.js';
	import { agentEditState, type AgentSuggestion } from '#lib/agent/editor-transactions.svelte.js';
	import {
		agentEditorFor,
		onAgentEditorChange,
		type AgentPreview
	} from '#lib/agent/editor-bridge.js';
	import { agentText as td } from '#lib/agent/mark-labels.js';
	import { markReadView, revealInReadView } from '#lib/agent/mark-read.js';
	import { lineFeeds, type AgentMark } from '#lib/agent/marks.js';
	import { agentViewState } from '#lib/agent/view-state.svelte.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { ChevronDown, ChevronUp, Highlighter } from '@lucide/svelte';
	import { onMount, tick, untrack } from 'svelte';

	interface Props {
		suggestion: AgentSuggestion | null;
		/** False when the view cannot show the suggestion in place. */
		inPlace: boolean;
	}

	let { suggestion, inPlace = $bindable() }: Props = $props();

	const active = $derived(filesStore.active);
	const marks = $derived(active ? marksOf(active.id) : []);
	let surfaceVersion = $state(0);
	let position = $state(-1);
	// A slide and a code file have no view that shows marks.
	let hasView = $state(false);

	function previewIn(content: string): AgentPreview | null {
		if (!suggestion || suggestion.documentId !== active?.id) return null;
		const before = lineFeeds(suggestion.before);
		const from = before ? content.indexOf(before) : content.length;
		return from < 0 ? null : { from, to: from + before.length, after: lineFeeds(suggestion.after) };
	}

	function readArticle(): HTMLElement | null {
		return document.querySelector<HTMLElement>('article.mdsh-preview[data-render-generation]');
	}

	$effect(() => {
		if (!active || active.contentDeferred) return;
		const id = active.id;
		void loadMarks(id, () => {
			const file = filesStore.library.find((entry) => entry.id === id);
			return file && !file.contentDeferred ? file.content : null;
		});
	});

	$effect(() => {
		void surfaceVersion;
		void agentViewState.mode;
		if (!active || active.contentDeferred) {
			inPlace = false;
			hasView = false;
			return;
		}
		const { id, content: source } = active;
		untrack(() => followText(id, source));
		const content = lineFeeds(source);
		const visible = agentMarkState.visible ? marksOf(id) : [];
		const preview = previewIn(content);
		const editor = agentEditorFor(id);
		const shown = editor?.showAgentText(content, visible, preview) ?? false;
		const article = readArticle();
		hasView = !!editor || !!article;
		if (article) markReadView(article, content, visible);
		inPlace = shown && !!preview;
	});

	$effect(() => {
		void active?.id;
		void agentViewState.mode;
		position = -1;
	});

	function reveal(range: AgentMark): void {
		if (!active) return;
		const content = lineFeeds(active.content);
		const article = readArticle();
		if (article) revealInReadView(article, content, range);
		agentEditorFor(active.id)?.revealAgentText(content, range);
	}

	export async function revealSuggestion(): Promise<void> {
		if (!suggestion) return;
		if (active?.id !== suggestion.documentId) {
			await filesStore.setActive(suggestion.documentId);
			await tick();
		}
		const preview = active && previewIn(lineFeeds(active.content));
		if (preview) reveal(preview);
	}

	function step(delta: number): void {
		if (!active || !marks.length) return;
		const start = position < 0 && delta < 0 ? 0 : position;
		position = (start + delta + marks.length) % marks.length;
		const mark = marks[position]!;
		reveal(mark);
		agentEditState.announcement = td('agent.changePosition', {
			n: position + 1,
			count: marks.length,
			text: lineFeeds(active.content).slice(mark.from, mark.to)
		});
	}

	function toolbarSlot(node: HTMLElement) {
		document.getElementById('app-toolbar-slot')?.appendChild(node);
		return { destroy: () => node.remove() };
	}

	onMount(() => {
		void sweepMarks();
		const changed = () => (surfaceVersion += 1);
		const stop = onAgentEditorChange(changed);
		const rendered = (event: Event) => {
			if ((event as CustomEvent<{ reason: string }>).detail.reason === 'render') changed();
		};
		const hidden = () => {
			if (document.visibilityState === 'hidden') saveAllMarks();
		};
		window.addEventListener('mdsh:render-layout', rendered);
		window.addEventListener('pagehide', saveAllMarks);
		document.addEventListener('visibilitychange', hidden);
		return () => {
			stop();
			window.removeEventListener('mdsh:render-layout', rendered);
			window.removeEventListener('pagehide', saveAllMarks);
			document.removeEventListener('visibilitychange', hidden);
			saveAllMarks();
		};
	});
</script>

{#if marks.length && hasView}
	<div class="agent-changes" use:toolbarSlot>
		<button
			type="button"
			class="ui-icon-btn"
			aria-pressed={agentMarkState.visible}
			aria-label={td('agent.showChanges')}
			title={td('agent.showChanges')}
			data-testid="agent-changes-toggle"
			onclick={() => setMarksVisible(!agentMarkState.visible)}
		>
			<Highlighter size={16} aria-hidden="true" />
		</button>
		{#if agentMarkState.visible}
			<button
				type="button"
				class="ui-icon-btn"
				aria-label={td('agent.previousChange')}
				title={td('agent.previousChange')}
				data-testid="agent-changes-previous"
				onclick={() => step(-1)}
			>
				<ChevronUp size={16} aria-hidden="true" />
			</button>
			<button
				type="button"
				class="ui-icon-btn"
				aria-label={td('agent.nextChange')}
				title={td('agent.nextChange')}
				data-testid="agent-changes-next"
				onclick={() => step(1)}
			>
				<ChevronDown size={16} aria-hidden="true" />
			</button>
		{/if}
	</div>
{/if}

<style>
	.agent-changes {
		display: inline-flex;
		flex: none;
		align-items: center;
	}
	/* A mark has a line and a name, so it does not use color alone. */
	:global(.mdsh-agent-mark) {
		background: var(--color-accent-tint);
		text-decoration: underline dotted 2px var(--color-accent);
		text-underline-offset: 3px;
	}
	:global(.mdsh-agent-del) {
		background: var(--color-danger-tint);
		text-decoration: line-through 2px var(--color-danger);
	}
	:global(.mdsh-agent-ins) {
		padding: 0 2px;
		background: var(--color-accent-tint);
		color: var(--color-ink);
		text-decoration: underline 2px var(--color-success);
		text-underline-offset: 3px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	:global(div.mdsh-agent-ins) {
		padding: 4px 8px;
		border-left: 3px solid var(--color-success);
	}
	:global([data-agent-label])::before {
		content: attr(data-agent-label);
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	@media print {
		:global(.mdsh-agent-mark),
		:global(.mdsh-agent-del) {
			background: none;
			text-decoration: none;
		}
		:global(.mdsh-agent-ins) {
			display: none;
		}
		:global([data-agent-label])::before {
			content: none;
		}
	}
</style>
