<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import {
		Braces,
		CodeXml,
		FileText,
		LayoutTemplate,
		Presentation,
		Search,
		X
	} from '@lucide/svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { t } from '#lib/i18n/index.js';
	import type { DocumentKind } from '#lib/document-kind.js';
	import { stripMdExtension } from '#lib/file-names.js';
	import type { CodeLanguageDef, CodeLanguageId } from '#lib/code/languages.js';
	import { templatesStore, type TemplateChoice } from '#lib/templates.svelte.js';
	let {
		onCreate,
		onCreateFromTemplate,
		onClose
	}: {
		onCreate: (
			kind: DocumentKind,
			options?: { language?: CodeLanguageId; name?: string }
		) => Promise<void>;
		onCreateFromTemplate: (templateId: string) => Promise<void>;
		onClose: () => void;
	} = $props();
	let note = $state<HTMLButtonElement | null>(null);
	let codeButton = $state<HTMLButtonElement | null>(null);
	let busy = $state(false);
	let ready = $state(false);
	let query = $state('');
	let codeOpen = $state(false);
	let codeFormGeneration = 0;
	let languageId = $state<CodeLanguageId>('plain');
	let codeName = $state('');
	let nameEdited = $state(false);
	let languageSelect = $state<HTMLSelectElement | null>(null);
	let languages = $state<readonly CodeLanguageDef[]>([]);
	let languageByExtension = $state<Record<string, CodeLanguageId>>({});
	let languageModule: typeof import('#lib/code/languages.js') | null = null;

	const selectedLanguage = $derived(
		languages.find((language) => language.id === languageId) ?? languages[0]
	);
	const codeExtension = $derived(/\.([a-z0-9]+)$/i.exec(codeName.trim())?.[1]?.toLowerCase() ?? '');
	const codeNameValid = $derived(
		codeExtension === '' ||
			!selectedLanguage ||
			(languageByExtension[codeExtension] ?? 'plain') === selectedLanguage.id
	);
	const codeNameError = $derived(
		codeNameValid || !selectedLanguage
			? ''
			: t('documents.codeExtensionMismatch', {
					extension: codeExtension,
					language: selectedLanguage.label
				})
	);

	function suggestedCodeName(language: CodeLanguageDef): string {
		const extension = language.extensions[0] ?? 'txt';
		return `${stripMdExtension(t('files.untitledFilename'))}.${extension}`;
	}

	async function loadLanguages(): Promise<readonly CodeLanguageDef[]> {
		languageModule ??= await import('#lib/code/languages.js');
		if (languages.length === 0) {
			languages = languageModule.CODE_LANGUAGES;
			const byExtension: Record<string, CodeLanguageId> = {};
			for (const language of languages) {
				for (const extension of language.extensions) byExtension[extension] = language.id;
			}
			languageByExtension = byExtension;
		}
		return languages;
	}

	async function openCodeForm() {
		const generation = ++codeFormGeneration;
		const previousFocus = document.activeElement;
		codeOpen = true;
		const catalog = await loadLanguages();
		if (!codeOpen || generation !== codeFormGeneration) return;
		const plain = catalog[0]!;
		languageId = plain.id;
		codeName = suggestedCodeName(plain);
		nameEdited = false;
		requestAnimationFrame(() => {
			if (codeOpen && generation === codeFormGeneration && document.activeElement === previousFocus)
				languageSelect?.focus();
		});
	}

	async function closeCodeForm() {
		if (!codeOpen) return;
		const generation = ++codeFormGeneration;
		codeOpen = false;
		await tick();
		if (codeOpen || generation !== codeFormGeneration) return;
		codeButton?.focus({ preventScroll: true });
	}

	function chooseLanguage(id: CodeLanguageId) {
		languageId = id;
		if (!nameEdited) {
			const language = languages.find((entry) => entry.id === id) ?? languages[0];
			if (language) codeName = suggestedCodeName(language);
		}
	}

	async function createCode() {
		if (busy || !codeNameValid || !selectedLanguage) return;
		const trimmed = codeName.trim() || suggestedCodeName(selectedLanguage);
		const complete = /\.([a-z0-9]+)$/i.test(trimmed)
			? trimmed
			: `${trimmed}.${selectedLanguage.extensions[0] ?? 'txt'}`;
		await run(() =>
			onCreate('code', {
				language: selectedLanguage.id,
				name: complete
			})
		);
	}

	async function createJson() {
		const catalog = await loadLanguages();
		const json = catalog.find((entry) => entry.id === 'json') ?? catalog[0]!;
		await run(() => onCreate('code', { language: json.id, name: suggestedCodeName(json) }));
	}

	onMount(() => {
		void templatesStore
			.load()
			.catch(() => {})
			.finally(() => (ready = true));
		note?.focus();
	});
	onDestroy(() => {
		codeFormGeneration += 1;
	});

	const matches = (template: TemplateChoice, search: string) => {
		const value = search.trim().toLocaleLowerCase();
		if (!value) return true;
		return `${template.name} ${template.description}`.toLocaleLowerCase().includes(value);
	};
	const builtin = $derived(
		templatesStore.choices.filter((tpl) => tpl.builtin && matches(tpl, query))
	);
	const saved = $derived(
		templatesStore.choices.filter((tpl) => !tpl.builtin && matches(tpl, query))
	);
	const empty = $derived(ready && builtin.length === 0 && saved.length === 0);
	// Keep the dialog inside a 768 px-high viewport. The three most common
	// starters stay visible; the expander reveals the rest. A search always
	// shows every match, so nothing becomes unreachable.
	const FEATURED_TEMPLATES = 3;
	let expanded = $state(false);
	const searching = $derived(query.trim().length > 0);
	const showAll = $derived(expanded || searching);
	const visibleBuiltin = $derived(showAll ? builtin : builtin.slice(0, FEATURED_TEMPLATES));
	const hiddenTemplates = $derived(Math.max(0, builtin.length - FEATURED_TEMPLATES));

	async function run(action: () => Promise<void>) {
		if (busy) return;
		busy = true;
		try {
			await action();
		} finally {
			busy = false;
		}
	}
</script>

<div class="backdrop bg-scrim" use:visualViewportPanel={'.dialog'}>
	<div
		class="dialog mdsh-dialog-panel"
		class:dialog--wide={expanded}
		role="dialog"
		aria-modal="true"
		aria-labelledby="new-document-title"
		tabindex="-1"
		use:focusTrap
		onkeydown={(event) => {
			if (isComposingKey(event) || event.defaultPrevented) return;
			if (isClosingEscape(event)) {
				event.preventDefault();
				event.stopPropagation();
				if (busy) return;
				if (codeOpen) void closeCodeForm();
				else onClose();
			}
		}}
	>
		<span class="grabber" aria-hidden="true"></span>
		<header class="ui-dialog-head head">
			<h2 id="new-document-title" class="ui-dialog-title">{t('documents.new')}</h2>
		</header>
		<div class="dialog-body">
			<div class="cards">
				<button
					bind:this={note}
					type="button"
					data-testid="create-note"
					disabled={busy}
					onclick={() => void run(() => onCreate('note'))}
				>
					<FileText aria-hidden="true" />
					<span class="card-text">
						<strong>{t('documents.createNote')}</strong><span class="card-sub">
							{t('documents.noteDescription')}
						</span>
					</span>
					<span class="card-key"><kbd class="ui-kbd" aria-hidden="true">↵</kbd></span>
				</button>
				<button
					type="button"
					data-testid="create-presentation"
					disabled={busy}
					onclick={() => void run(() => onCreate('presentation'))}
				>
					<Presentation aria-hidden="true" />
					<span class="card-text">
						<strong>{t('documents.createPresentation')}</strong><span class="card-sub">
							{t('documents.presentationDescription')}
						</span>
					</span>
					<span class="card-key"><kbd class="ui-kbd" aria-hidden="true">↵</kbd></span>
				</button>
				<button
					bind:this={codeButton}
					type="button"
					data-testid="create-code"
					disabled={busy}
					aria-expanded={codeOpen}
					onclick={openCodeForm}
				>
					<CodeXml aria-hidden="true" />
					<span class="card-text">
						<strong>{t('documents.createCode')}</strong><span class="card-sub">
							{t('documents.codeDescription')}
						</span>
					</span>
					<span class="card-key"><kbd class="ui-kbd" aria-hidden="true">↵</kbd></span>
				</button>
				<button
					type="button"
					data-testid="create-json"
					disabled={busy}
					onclick={() => void createJson()}
				>
					<Braces aria-hidden="true" />
					<span class="card-text">
						<strong>{t('documents.createJson')}</strong><span class="card-sub">
							{t('documents.jsonDescription')}
						</span>
					</span>
					<span class="card-key"><kbd class="ui-kbd" aria-hidden="true">↵</kbd></span>
				</button>
			</div>
			{#if codeOpen}
				<form
					class="code-form"
					onsubmit={(event) => {
						event.preventDefault();
						void createCode();
					}}
				>
					<label>
						<span class="ui-field-label">{t('documents.codeLanguage')}</span>
						<select
							bind:this={languageSelect}
							class="ui-select"
							value={languageId}
							data-testid="create-code-language"
							onchange={(event) => chooseLanguage(event.currentTarget.value as CodeLanguageId)}
						>
							{#each languages as language (language.id)}
								<option value={language.id}>{language.label}</option>
							{/each}
						</select>
					</label>
					<label>
						<span class="ui-field-label">{t('documents.codeFileName')}</span>
						<input
							type="text"
							class="ui-field"
							bind:value={codeName}
							data-testid="create-code-name"
							aria-label={t('documents.codeFileName')}
							aria-invalid={!codeNameValid}
							oninput={() => (nameEdited = true)}
						/>
					</label>
					{#if codeNameError}
						<p class="code-error ui-field-error" role="alert" data-testid="create-code-error">
							{codeNameError}
						</p>
					{/if}
					<p class="code-hint ui-field-hint">{t('documents.codeNameHint')}</p>
					<div class="code-actions">
						<button
							type="submit"
							class="ui-btn ui-btn--primary"
							data-testid="create-code-submit"
							disabled={busy || !codeNameValid}
						>
							{t('documents.createCodeFile')}
						</button>
						<button
							type="button"
							class="ui-btn"
							data-testid="create-code-cancel"
							disabled={busy}
							onclick={() => void closeCodeForm()}
						>
							{t('slides.cancel')}
						</button>
					</div>
				</form>
			{/if}

			<section class="templates" aria-labelledby="template-choice-title">
				<h3 id="template-choice-title">{t('templates.choose')}</h3>
				<label class="template-search">
					<Search aria-hidden="true" />
					<span class="sr-only">{t('templates.search')}</span>
					<input
						type="search"
						bind:value={query}
						placeholder={t('templates.search')}
						aria-label={t('templates.search')}
						data-testid="template-search"
					/>
				</label>
				{#each [{ key: 'builtin', label: t('templates.builtinGroup'), items: visibleBuiltin }, { key: 'saved', label: t('templates.userGroup'), items: saved }] as group (group.key)}
					{#if group.items.length > 0}
						<h4 class="ui-group-title">{group.label}</h4>
						<div class="template-list">
							{#each group.items as template (template.id)}
								<button
									type="button"
									disabled={busy}
									data-testid={`create-template-${template.id}`}
									onclick={() => void run(() => onCreateFromTemplate(template.id))}
								>
									<LayoutTemplate aria-hidden="true" />
									<span class="card-text">
										<strong>{template.name}</strong>
										<span class="card-sub">{template.description}</span>
									</span>
									<em>
										{t(
											template.kind === 'presentation' ? 'documents.presentation' : 'documents.note'
										)}
									</em>
								</button>
							{/each}
							{#if group.key === 'builtin' && hiddenTemplates > 0}
								{#if !showAll}
									<button
										type="button"
										class="template-expander"
										aria-expanded={false}
										data-testid="template-expander"
										onclick={() => (expanded = true)}
									>
										{t('templates.showAll', { n: builtin.length })}
									</button>
								{:else if !searching}
									<button
										type="button"
										class="template-expander"
										aria-expanded={true}
										data-testid="template-expander"
										onclick={() => (expanded = false)}
									>
										{t('templates.showFewer')}
									</button>
								{/if}
							{/if}
						</div>
					{/if}
				{/each}
				{#if !ready}
					<p class="template-empty" role="status">{t('templates.loading')}</p>
				{:else if empty}
					<p class="template-empty" role="status">{t('templates.noMatch')}</p>
				{/if}
			</section>
		</div>
		<div class="ui-dialog-actions actions">
			<button type="button" class="cancel ui-btn ui-btn--ghost" disabled={busy} onclick={onClose}>
				{t('slides.cancel')}<kbd class="ui-btn-kbd" aria-hidden="true">Esc</kbd>
			</button>
		</div>
		<!-- The close button is last in the focus order and drawn in the header. -->
		<button
			type="button"
			class="ui-icon-btn close"
			disabled={busy}
			onclick={onClose}
			aria-label={t('prompt.close')}
		>
			<X aria-hidden="true" />
		</button>
	</div>
</div>

<style>
	/* DeckMark 4 "Create a document" (op/screens/shell/new-document.jsx):
	   dialog 480, type rows 52 with a Line border, template rows 44, and the
	   Chrome action row with a quiet Cancel. */
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-raised);
		display: grid;
		place-items: center;
		padding: 16px;
	}
	.dialog {
		display: flex;
		flex-direction: column;
		min-width: 0;
		width: min(100%, 480px);
		max-height: calc(100dvh - 32px);
		overflow: hidden;
		border: var(--mdsh-dialog-border);
		border-radius: var(--mdsh-dialog-radius);
		background: var(--color-raised);
		color: var(--color-ink);
		box-shadow: var(--mdsh-dialog-shadow);
	}
	.grabber {
		display: none;
	}
	.dialog {
		position: relative;
	}
	.head {
		flex: none;
		min-height: 48px;
		padding-right: 48px;
	}
	.close {
		position: absolute;
		top: 12px;
		right: 8px;
	}
	.dialog-body {
		display: flex;
		min-height: 0;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 16px;
		padding: 8px 20px 20px;
		overflow-y: auto;
	}
	.cards {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.cards button,
	.template-list button {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
		width: 100%;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		text-align: start;
		cursor: pointer;
	}
	.cards button {
		min-height: 52px;
	}
	.cards button :global(svg),
	.template-list button :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
	}
	.cards button :global(svg) {
		color: var(--color-ink);
	}
	.cards button:hover:not(:disabled),
	.cards button[aria-expanded='true'] {
		border-color: var(--color-edge);
		background: var(--color-hover);
	}
	.card-text {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.card-text strong {
		font-size: var(--text-ui);
		font-weight: 500;
		line-height: 1.4;
	}
	.card-sub {
		color: var(--color-dim);
		font-size: 12px;
		line-height: 1.4;
	}
	.card-key {
		display: flex;
		flex: none;
	}
	/* The Enter hint shows on the hovered or focused type row only. */
	.cards button:not(:hover, :focus-visible) .card-key {
		visibility: hidden;
	}
	.cards button:focus-visible,
	.template-list button:focus-visible {
		outline-offset: -2px;
	}
	button:disabled {
		opacity: 0.55;
		cursor: wait;
	}
	.templates {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-height: 0;
	}
	h3 {
		margin: 0;
		font-size: var(--text-ui);
		font-weight: 500;
		line-height: 1.4;
	}
	h4 {
		margin: 0;
		padding: 0 4px;
	}
	.template-search {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--control-h);
		padding: 0 10px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control);
		background: var(--color-raised);
		color: var(--color-dim);
	}
	.template-search :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
	}
	.template-search:focus-within {
		border-color: var(--color-focus);
		box-shadow: inset 0 0 0 1px var(--color-focus);
	}
	.template-search input {
		min-height: calc(var(--control-h) - 2px);
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-ui);
		outline: none;
	}
	.template-search input::placeholder {
		color: var(--color-dim);
		opacity: 1;
	}
	.template-search input:focus-visible {
		outline: none;
	}
	.template-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.template-list button {
		min-height: 44px;
		padding: 0 8px;
		border-color: transparent;
	}
	.template-list button :global(svg) {
		color: var(--color-muted);
	}
	.template-list button:hover:not(:disabled) {
		background: var(--color-hover);
	}
	.template-list button em {
		flex: none;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
		font-style: normal;
	}
	.template-list .template-expander {
		min-height: 32px;
		color: var(--color-dim);
		font-size: var(--text-ui);
	}
	.template-empty {
		margin: 0;
		padding: 0 8px;
		color: var(--color-muted);
		font-size: 12px;
	}
	.actions {
		flex: none;
	}
	.code-form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 12px;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control);
		background: var(--color-chrome);
	}
	.code-form label {
		display: grid;
		gap: 6px;
	}
	.code-hint,
	.code-error {
		grid-column: 1 / -1;
		margin: 0;
	}
	.code-actions {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	@media (max-width: 480px) {
		.code-form {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	@media (max-width: 480px) {
		.backdrop {
			padding: 12px;
		}
		.dialog-body {
			padding: 8px 16px 16px;
		}
	}
	@media (max-width: 260px) {
		/* 200 percent browser zoom on a 320 pixel screen leaves 160 CSS pixels.
		   Keep the text laid out and clamp it: measurement checks reject a
		   zero-size child. */
		.cards button {
			min-height: 0;
			padding: 6px 8px;
			gap: 6px;
		}
		.card-sub {
			display: -webkit-box;
			overflow: hidden;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			font-size: 10px;
			line-height: 1.15;
		}
		.dialog-body {
			padding: 4px 8px 8px;
		}
	}
	@media (max-width: 240px) {
		.backdrop {
			padding: 8px;
		}
		.dialog {
			max-height: calc(100dvh - 16px);
		}
	}

	/* Expanded template list (op/screens/panels/templates.jsx): an 800 px
	   dialog with two columns, the 300 px type rows (56 px high) on the left
	   and the templates on the right, 20 px apart. A narrow window keeps one
	   column. */
	@media (min-width: 848px) {
		.dialog--wide {
			width: min(100%, 800px);
		}
		.dialog--wide .dialog-body {
			display: grid;
			grid-template-columns: 300px minmax(0, 1fr);
			align-items: start;
			column-gap: 20px;
			row-gap: 16px;
		}
		.dialog--wide .cards,
		.dialog--wide .code-form {
			grid-column: 1;
		}
		.dialog--wide .code-form {
			grid-template-columns: minmax(0, 1fr);
		}
		.dialog--wide .templates {
			grid-column: 2;
			grid-row: 1 / span 2;
		}
		.dialog--wide .cards button {
			min-height: 56px;
		}
		.dialog--wide .actions .ui-btn-kbd {
			display: none;
		}
	}

	/* Phone (below 600 px on a coarse pointer, op/screens/phone/new-sheet.jsx):
	   a bottom sheet with a grabber, touch rows without a border, and a full
	   width Cancel in the footer. */
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .backdrop {
			align-items: end;
			padding: var(--mdsh-safe-top) 0 0;
		}
		:global(:root[data-touch-capable='true']) .dialog {
			width: 100%;
			max-height: min(700px, 100%);
			border-bottom-right-radius: 0;
			border-bottom-left-radius: 0;
		}
		:global(:root[data-touch-capable='true']) .grabber {
			display: block;
			flex: none;
			width: 36px;
			height: 4px;
			margin: 8px auto;
			border-radius: 2px;
			background: var(--color-edge);
		}
		:global(:root[data-touch-capable='true']) .head {
			min-height: 48px;
			padding: 0 52px 0 16px;
		}
		:global(:root[data-touch-capable='true']) .close {
			top: 22px;
			right: 4px;
		}
		:global(:root[data-touch-capable='true']) .head :global(.ui-dialog-title) {
			font-size: 17px;
		}
		:global(:root[data-touch-capable='true']) .dialog-body {
			gap: 8px;
			padding: 0 8px 8px;
		}
		:global(:root[data-touch-capable='true']) .cards {
			gap: 8px;
			padding-bottom: 8px;
			border-bottom: 1px solid var(--color-line);
		}
		:global(:root[data-touch-capable='true']) .cards button,
		:global(:root[data-touch-capable='true']) .template-list button {
			gap: 8px;
			min-height: 48px;
			padding: 0 8px;
			border-color: transparent;
		}
		:global(:root[data-touch-capable='true']) .cards button :global(svg),
		:global(:root[data-touch-capable='true']) .template-list button :global(svg) {
			width: 20px;
			height: 20px;
		}
		:global(:root[data-touch-capable='true']) .card-text strong {
			font-size: 16px;
			font-weight: 400;
		}
		:global(:root[data-touch-capable='true']) .card-sub {
			font-size: 13px;
		}
		:global(:root[data-touch-capable='true']) .templates {
			gap: 8px;
		}
		:global(:root[data-touch-capable='true']) h3 {
			padding: 4px 8px 0;
			font-size: 15px;
		}
		:global(:root[data-touch-capable='true']) .template-search {
			margin: 0 8px;
		}
		:global(:root[data-touch-capable='true']) h4 {
			padding: 0 8px;
		}
		:global(:root[data-touch-capable='true']) .template-list .template-expander {
			font-size: 16px;
		}
		:global(:root[data-touch-capable='true']) .actions {
			padding: 8px 16px calc(8px + var(--mdsh-safe-bottom));
			background: var(--color-raised);
		}
		:global(:root[data-touch-capable='true']) .actions .cancel {
			width: 100%;
			border-color: var(--color-edge);
			background: var(--color-raised);
		}
	}
</style>
