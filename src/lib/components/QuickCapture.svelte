<script lang="ts">
	// Desktop quick capture. This component replaces the full application shell
	// in the capture window. It does not mount the editor, sidebar, or modals.
	import { onMount } from 'svelte';
	import { browser } from '$app/env';
	import { t, i18n } from '#lib/i18n/index.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { themeStore } from '#lib/ui/theme.svelte.js';
	import { db, type ProjectRow } from '#lib/db.js';
	import { normalizeRename } from '#lib/file-utils.js';
	import { CODE_LANGUAGES } from '#lib/code/languages.js';
	import { captureErrorMessage, hideCaptureWindow, onCaptureReset } from '#lib/capture.js';
	import { CircleAlert, Clipboard, X } from '@lucide/svelte';

	type CaptureKind = 'note' | 'snippet';

	let title = $state('');
	let body = $state('');
	let kind = $state<CaptureKind>('note');
	let language = $state(CODE_LANGUAGES[0]!.id);
	let projectId = $state('');
	let projects = $state<ProjectRow[]>([]);
	let templates = $state<Array<{ id: string; name: string }>>([]);
	let templateId = $state('');
	let busy = $state(false);
	let error = $state('');
	let status = $state('');
	let textarea = $state<HTMLTextAreaElement | null>(null);
	let titleInput = $state<HTMLInputElement | null>(null);
	let unlisten: (() => void) | undefined;
	// Only the two note errors mark the note field. A save failure or a
	// template failure is not a fault of the field.
	const fieldError = $derived(
		!!error && (error === t('capture.contentRequired') || error === t('capture.clipboardFailed'))
	);
	// A template read must not publish into a newer capture session or a newer
	// template choice. Each reset, save, cancel, and selection increments one
	// counter. Only the latest request may change the form.
	let captureGeneration = 0;
	let templateRequest = 0;

	async function loadTemplates(): Promise<void> {
		if (!browser || typeof indexedDB === 'undefined') return;
		try {
			const { templatesStore } = await import('#lib/templates.svelte.js');
			await templatesStore.load();
			templates = templatesStore.choices
				.filter((template) => template.kind === 'note')
				.map((template) => ({ id: template.id, name: template.name }));
		} catch {
			templates = [];
		}
	}

	async function applyTemplate(): Promise<void> {
		const request = ++templateRequest;
		const generation = captureGeneration;
		const requestedId = templateId;
		const requestedKind = kind;
		error = '';
		if (!requestedId || requestedKind !== 'note' || body.trim()) return;
		try {
			const { templatesStore } = await import('#lib/templates.svelte.js');
			if (request !== templateRequest || generation !== captureGeneration) return;
			const resolved = await templatesStore.resolve(requestedId);
			if (request !== templateRequest || generation !== captureGeneration) return;
			if (templateId !== requestedId || kind !== requestedKind || body.trim()) return;
			if (!resolved) {
				error = t('capture.templateMissing');
				return;
			}
			if (!title.trim()) title = resolved.name.replace(/\.md$/i, '');
			body = resolved.content;
			textarea?.focus();
		} catch (cause) {
			if (request === templateRequest && generation === captureGeneration) {
				error = t('capture.templateFailed', { message: captureErrorMessage(cause) });
			}
		}
	}

	async function loadProjects(): Promise<void> {
		if (!browser || typeof indexedDB === 'undefined') return;
		try {
			projects = await db.projects.orderBy('updatedAt').reverse().toArray();
			if (projectId && !projects.some((project) => project.id === projectId)) projectId = '';
		} catch {
			projects = [];
		}
	}

	function reset(): void {
		captureGeneration += 1;
		templateRequest += 1;
		title = '';
		body = '';
		error = '';
		status = '';
		kind = 'note';
		language = CODE_LANGUAGES[0]!.id;
		projectId = '';
		templateId = '';
		void loadProjects();
		void loadTemplates();
		void Promise.resolve().then(() => textarea?.focus());
	}

	function fileName(): string {
		const firstLine = body
			.trim()
			.split('\n')
			.map((line) => line.trim())
			.find((line) => line.length > 0);
		const source = title.trim() || firstLine || '';
		const safe = source
			.replace(/[\\/:*?"<>|[\]\r\n]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 120);
		return normalizeRename(safe);
	}

	/** Snippets keep a plain title: the file extension belongs to notes only. */
	function snippetTitle(): string {
		const firstLine = body
			.trim()
			.split('\n')
			.map((line) => line.trim())
			.find((line) => line.length > 0);
		return (title.trim() || firstLine || '').slice(0, 200);
	}

	async function pasteFromClipboard(): Promise<void> {
		templateRequest += 1;
		error = '';
		status = '';
		try {
			if (!navigator.clipboard?.readText) throw new Error('clipboard unavailable');
			const text = await navigator.clipboard.readText();
			if (!text) return;
			body = body.trim() ? `${body}\n${text}` : text;
			textarea?.focus();
		} catch {
			error = t('capture.clipboardFailed');
		}
	}

	async function save(): Promise<void> {
		if (busy) return;
		templateRequest += 1;
		if (!body.trim()) {
			error = t('capture.contentRequired');
			textarea?.focus();
			return;
		}
		busy = true;
		error = '';
		status = '';
		try {
			if (kind === 'snippet') {
				const { snippetsStore } = await import('#lib/snippets.svelte.js');
				const result = await snippetsStore.save({
					title: snippetTitle(),
					code: body,
					language,
					tags: [],
					...(projectId ? { projectId } : {})
				});
				if (!result.ok) throw new Error(t('capture.duplicateSnippet'));
			} else {
				const { filesStore } = await import('#lib/files.svelte.js');
				const name = fileName();
				if (projectId) {
					const { createProjectDocument } = await import('#lib/projects.js');
					// Reserve the path and commit the final body in one transaction.
					await createProjectDocument(projectId, name, body);
				} else {
					filesStore.createNew(name, body, { origin: 'created', kind: 'note' });
				}
				await filesStore.flushPendingAwait();
			}
			status = t(kind === 'snippet' ? 'capture.snippetSaved' : 'capture.saved');
			await new Promise((resolve) => setTimeout(resolve, 350));
			await hideCaptureWindow();
		} catch (cause) {
			error = t('capture.saveFailed', { message: captureErrorMessage(cause) });
		} finally {
			busy = false;
		}
	}

	async function cancel(): Promise<void> {
		if (busy) return;
		captureGeneration += 1;
		templateRequest += 1;
		try {
			await hideCaptureWindow();
		} catch (cause) {
			error = captureErrorMessage(cause);
		}
	}

	function handleKeydown(event: KeyboardEvent): void {
		// An active IME owns Escape and Enter. Key code 229 covers the browsers
		// that report the end of a composition with `isComposing` false.
		if (event.defaultPrevented || isComposingKey(event)) return;
		if (isClosingEscape(event)) {
			event.preventDefault();
			void cancel();
			return;
		}
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void save();
		}
	}

	onMount(() => {
		themeStore.load();
		i18n.load();
		void loadProjects();
		void loadTemplates();
		void Promise.resolve().then(() => textarea?.focus());
		void onCaptureReset(reset)
			.then((dispose) => (unlisten = dispose))
			.catch(() => {});
		return () => {
			captureGeneration += 1;
			templateRequest += 1;
			unlisten?.();
			unlisten = undefined;
		};
	});
</script>

<svelte:window onkeydown={handleKeydown} />

<main
	data-testid="quick-capture"
	class="capture-window flex h-[100dvh] w-full flex-col overflow-hidden bg-raised text-ink"
	aria-labelledby="quick-capture-title"
>
	<header class="capture-head">
		<div class="min-w-0 flex-1">
			<h1 id="quick-capture-title" class="truncate text-ui font-semibold text-ink">
				{t('capture.title')}
			</h1>
			<p class="truncate text-xs text-dim">{t('capture.hint')}</p>
		</div>
		<button
			type="button"
			class="ui-icon-btn"
			onclick={() => void cancel()}
			disabled={busy}
			aria-label={t('capture.cancel')}
			data-testid="capture-cancel-icon"
		>
			<X aria-hidden="true" />
		</button>
	</header>

	<div class="capture-form">
		<div class="capture-row">
			<label class="capture-field capture-field--grow">
				<span class="ui-field-label">{t('capture.titleLabel')}</span>
				<input
					bind:this={titleInput}
					bind:value={title}
					oninput={() => {
						templateRequest += 1;
					}}
					type="text"
					class="ui-field"
					placeholder={t('capture.titlePlaceholder')}
					disabled={busy}
					data-testid="capture-title"
				/>
			</label>
			<label class="capture-field capture-field--select">
				<span class="ui-field-label">{t('capture.kind')}</span>
				<select
					bind:value={kind}
					onchange={() => {
						templateRequest += 1;
						templateId = '';
					}}
					class="ui-select"
					disabled={busy}
					data-testid="capture-kind"
				>
					<option value="note">{t('capture.kindNote')}</option>
					<option value="snippet">{t('capture.kindSnippet')}</option>
				</select>
			</label>
			<label class="capture-field capture-field--select">
				<span class="ui-field-label">{t('capture.project')}</span>
				<select
					bind:value={projectId}
					class="ui-select"
					disabled={busy}
					data-testid="capture-project"
				>
					<option value="">{t('capture.library')}</option>
					{#each projects as project (project.id)}
						<option value={project.id}>{project.name}</option>
					{/each}
				</select>
			</label>
		</div>

		{#if kind === 'snippet'}
			<label class="capture-field">
				<span class="ui-field-label">{t('capture.language')}</span>
				<select
					bind:value={language}
					class="ui-select"
					disabled={busy}
					data-testid="capture-language"
				>
					{#each CODE_LANGUAGES as entry (entry.id)}
						<option value={entry.id}>{entry.label}</option>
					{/each}
				</select>
			</label>
		{:else if templates.length > 0}
			<label class="capture-field">
				<span class="ui-field-label">{t('capture.template')}</span>
				<select
					bind:value={templateId}
					onchange={() => void applyTemplate()}
					class="ui-select"
					disabled={busy || !!body.trim()}
					data-testid="capture-template"
				>
					<option value="">{t('capture.blankTemplate')}</option>
					{#each templates as template (template.id)}
						<option value={template.id}>{template.name}</option>
					{/each}
				</select>
			</label>
		{/if}

		<div class="capture-note-label">
			<label for="capture-content-field" class="text-ui font-medium text-ink">
				{t('capture.content')}
			</label>
			<button
				type="button"
				class="ui-btn ui-btn--ghost"
				onclick={() => void pasteFromClipboard()}
				disabled={busy}
				data-testid="capture-paste"
			>
				<Clipboard aria-hidden="true" />
				<span>{t('capture.paste')}</span>
			</button>
		</div>
		<textarea
			id="capture-content-field"
			bind:this={textarea}
			bind:value={body}
			oninput={() => {
				templateRequest += 1;
			}}
			class="ui-field capture-note"
			class:capture-note--code={kind === 'snippet'}
			placeholder={kind === 'snippet'
				? t('capture.codePlaceholder')
				: t('capture.contentPlaceholder')}
			disabled={busy}
			aria-invalid={fieldError ? 'true' : undefined}
			aria-describedby={fieldError ? 'capture-error' : undefined}
			data-testid="capture-content"></textarea>

		{#if error}
			<p id="capture-error" class="capture-error" role="alert" data-testid="capture-error">
				<CircleAlert aria-hidden="true" /><span>{error}</span>
			</p>
		{/if}
		<div class="sr-only" role="status" aria-live="polite">{status}</div>
		{#if status}
			<p class="text-xs text-muted" data-testid="capture-status">{status}</p>
		{/if}
	</div>

	<footer class="capture-actions">
		<span class="min-w-0 flex-1 text-xs text-muted">{t('capture.keyboardHint')}</span>
		<button
			type="button"
			class="ui-btn"
			onclick={() => void cancel()}
			disabled={busy}
			data-testid="capture-cancel"
		>
			<span>{t('capture.cancel')}</span>
			<kbd class="ui-btn-kbd capture-kbd" aria-hidden="true">Esc</kbd>
		</button>
		<button
			type="button"
			class="ui-btn ui-btn--primary capture-save"
			onclick={() => void save()}
			disabled={busy || !body.trim()}
			data-testid="capture-save"
		>
			{kind === 'snippet' ? t('capture.saveSnippet') : t('capture.save')}
		</button>
	</footer>
</main>

<style>
	/* D16: the window keeps its native shape (capture.rs). The content takes the
	   frame of op/screens/desktop/_lib.jsx CapWin: Chrome header and footer, a
	   Raised form. */
	.capture-head {
		display: flex;
		flex: none;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 0 8px 0 16px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		line-height: 1.4;
	}
	.capture-form {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 8px;
		min-height: 0;
		padding: 10px 16px;
		overflow-y: auto;
	}
	.capture-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 8px;
	}
	.capture-field {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.capture-field--grow {
		flex: 1 1 120px;
	}
	/* The frame selects are 168 wide. They grow when a French label needs it. */
	.capture-field--select {
		flex: 0 1 168px;
		min-width: 120px;
	}
	.capture-note-label {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 32px;
	}
	.capture-note {
		flex: 1 1 auto;
		min-height: 96px;
		padding: 10px;
		font-size: 14px;
		line-height: 1.5;
		resize: none;
	}
	/* The unlayered global :focus-visible outline wins over the layered field
	   primitive. A field shows its focus as the 2 px Focus border only. */
	.ui-field:focus-visible,
	.ui-select:focus-visible {
		outline: none;
	}
	/* The frame draws the error border even while the field has focus. */
	.capture-note[aria-invalid='true'] {
		border-color: var(--color-danger);
		box-shadow: inset 0 0 0 1px var(--color-danger);
	}
	/* A code snippet keeps the monospace face of 3.1.0. */
	.capture-note--code {
		font-family: var(--font-mono);
	}
	.capture-error {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		color: var(--color-danger);
		font-size: 12px;
		line-height: 1.4;
	}
	.capture-error :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
	}
	.capture-actions {
		display: flex;
		flex: none;
		align-items: center;
		gap: 8px;
		min-height: 56px;
		padding: 0 16px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	/* Primary button: 112 in the frame, wider for "Enregistrer la note". */
	.capture-save {
		min-width: 112px;
	}
	/* The window is 560 wide, under the global 768 px rule that hides key
	   hints. Show the Esc hint on a fine pointer only (D15). */
	@media not (any-pointer: coarse) {
		.capture-kbd {
			display: inline;
		}
	}
</style>
