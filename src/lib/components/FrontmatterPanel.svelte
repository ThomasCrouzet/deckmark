<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { Plus, X } from '@lucide/svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { parseFrontmatter } from '#lib/frontmatter.js';
	import {
		FrontmatterEditError,
		parseNumericInput,
		readFrontmatterKeys,
		readFrontmatterProperties,
		updateFrontmatter,
		type FrontmatterProperty,
		type FrontmatterValue
	} from '#lib/frontmatter-edit.js';
	import { reportWarning } from '#lib/report.js';
	import { t } from '#lib/i18n/index.js';

	let { open, onClose }: { open: boolean; onClose: () => void } = $props();

	let properties = $state<FrontmatterProperty[]>([]);
	let values = $state<Record<string, FrontmatterValue>>({});
	// A number field keeps the exact text the user typed until the value is
	// complete. Parsed state changes only for a complete number.
	let numberDrafts = $state<Record<string, string>>({});
	let numberErrors = $state<Record<string, string>>({});
	let original = $state<Record<string, FrontmatterValue>>({});
	let error = $state('');
	let addError = $state('');
	let saveError = $state('');
	let newKey = $state('');
	let newValue = $state('');
	let busy = $state(false);
	let content = $state('');
	let fileId: string | null = null;

	onMount(() => {
		const active = filesStore.active;
		if (!active) return;
		fileId = active.id;
		content = active.content;
		properties = readFrontmatterProperties(content);
		original = Object.fromEntries(properties.map((entry) => [entry.key, entry.value]));
		values = { ...original };
		const id = fileId;
		void parseFrontmatter(content).then((parsed) => {
			if (fileId === id) error = parsed.error ?? '';
		});
	});

	function setValue(key: string, value: FrontmatterValue) {
		values = { ...values, [key]: value };
	}

	function clearNumberError(key: string) {
		if (!(key in numberErrors)) return;
		const next = { ...numberErrors };
		delete next[key];
		numberErrors = next;
	}

	function clearNumberDraft(key: string) {
		clearNumberError(key);
		if (!(key in numberDrafts)) return;
		const next = { ...numberDrafts };
		delete next[key];
		numberDrafts = next;
	}

	function numberText(property: FrontmatterProperty): string {
		return numberDrafts[property.key] ?? String(values[property.key] ?? '');
	}

	function changeNumber(key: string, text: string) {
		numberDrafts = { ...numberDrafts, [key]: text };
		clearNumberError(key);
		const parsed = parseNumericInput(text);
		if (parsed !== null) setValue(key, parsed);
	}

	function commitNumber(key: string) {
		const draft = numberDrafts[key];
		if (draft === undefined) return;
		const parsed = parseNumericInput(draft);
		if (parsed === null) {
			numberErrors = { ...numberErrors, [key]: t('properties.invalidNumber') };
			return;
		}
		setValue(key, parsed);
		clearNumberError(key);
	}

	/** Blocks Save on every incomplete number and focuses the first one. */
	function rejectIncompleteNumbers(): boolean {
		for (const property of properties) {
			if (property.kind !== 'number' || numberDrafts[property.key] === undefined) continue;
			const parsed = parseNumericInput(numberDrafts[property.key]!);
			if (parsed !== null) {
				setValue(property.key, parsed);
				continue;
			}
			const key = property.key;
			numberErrors = { ...numberErrors, [key]: t('properties.invalidNumber') };
			void tick().then(() => {
				document.getElementById(`frontmatter-input-${key}`)?.focus();
			});
			return true;
		}
		return false;
	}

	function remove(key: string) {
		clearNumberDraft(key);
		setValue(key, null);
	}

	function add() {
		const key = newKey.trim();
		addError = '';
		if (!/^[A-Za-z0-9_.-]+$/.test(key)) {
			addError = t('properties.invalidKey');
			return;
		}
		if (readFrontmatterKeys(content).includes(key) || key in values) {
			addError = t('properties.keyExists', { key });
			return;
		}
		properties = [...properties, { key, kind: 'string', raw: '', value: newValue.trim() }];
		original = { ...original, [key]: null };
		setValue(key, newValue.trim());
		newKey = '';
		newValue = '';
	}

	function save() {
		if (busy || error) return;
		if (rejectIncompleteNumbers()) return;
		saveError = '';
		const changes = Object.entries(values)
			.filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key] ?? null))
			.map(([key, value]) => ({ key, value }));
		if (changes.length === 0) {
			onClose();
			return;
		}
		const target = fileId ? filesStore.library.find((entry) => entry.id === fileId) : undefined;
		if (!target || target.content !== content) {
			saveError = t('properties.staleDocument');
			return;
		}
		busy = true;
		try {
			const next = updateFrontmatter(content, changes);
			filesStore.updateContent(target.id, next);
			if (target.content === next) {
				window.dispatchEvent(
					new CustomEvent('mdsh:properties-saved', {
						detail: { fileId: target.id, before: content, after: next }
					})
				);
			}
			onClose();
		} catch (reason) {
			reportWarning('frontmatter save', reason);
			if (reason instanceof FrontmatterEditError)
				saveError =
					reason.code === 'invalid-key'
						? t('properties.invalidKey')
						: t('properties.unsupportedValue', { key: reason.key ?? '' });
			else saveError = t('properties.saveFailed');
		} finally {
			busy = false;
		}
	}

	function kindLabel(property: FrontmatterProperty): string {
		return t(`properties.kind_${property.kind}` as 'properties.kind_string');
	}
</script>

{#if open}
	<div class="fm-backdrop panel-sheet-host" use:visualViewportPanel={'.fm-panel'}>
		<div
			class="fm-panel panel-sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="fm-title"
			tabindex="-1"
			use:focusTrap
			onkeydown={(event) => {
				if (isClosingEscape(event)) onClose();
			}}
			data-testid="frontmatter-panel"
		>
			<span class="panel-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head fm-head">
				<h2 id="fm-title" class="ui-dialog-title">{t('properties.title')}</h2>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('settings.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>
			{#if error}
				<div class="fm-error" role="alert" data-testid="frontmatter-error">
					<p>{t('properties.invalidYaml')}</p>
					<pre>{error}</pre>
					<p>{t('properties.repairInSource')}</p>
				</div>
			{:else}
				<div class="fm-scroll">
					<div class="fm-list">
						{#each properties as property (property.key)}
							<div class="fm-row" data-testid={`frontmatter-${property.key}`}>
								<label>
									<span class="fm-key">{property.key}</span>
									<small class="fm-kind">{kindLabel(property)}</small>
									{#if property.kind === 'boolean'}
										<span class="fm-check">
											<input
												type="checkbox"
												class="ui-check"
												checked={values[property.key] === true}
												onchange={(event) => setValue(property.key, event.currentTarget.checked)}
											/>
										</span>
									{:else if property.kind === 'tags'}
										<input
											type="text"
											class="ui-field fm-value"
											value={Array.isArray(values[property.key])
												? (values[property.key] as string[]).join(', ')
												: String(values[property.key] ?? '')}
											oninput={(event) =>
												setValue(
													property.key,
													event.currentTarget.value
														.split(',')
														.map((item) => item.trim())
														.filter(Boolean)
												)}
										/>
									{:else if property.kind === 'number'}
										<input
											id={`frontmatter-input-${property.key}`}
											type="text"
											class="ui-field fm-value fm-mono"
											inputmode="decimal"
											autocomplete="off"
											spellcheck="false"
											value={numberText(property)}
											aria-invalid={numberErrors[property.key] ? 'true' : undefined}
											aria-describedby={numberErrors[property.key]
												? `frontmatter-number-error-${property.key}`
												: undefined}
											oninput={(event) => changeNumber(property.key, event.currentTarget.value)}
											onblur={() => commitNumber(property.key)}
										/>
										{#if numberErrors[property.key]}
											<small
												id={`frontmatter-number-error-${property.key}`}
												class="fm-inline-error"
												role="alert"
												data-testid={`frontmatter-number-error-${property.key}`}
											>
												{numberErrors[property.key]}
											</small>
										{/if}
									{:else}
										<input
											type="text"
											class="ui-field fm-value"
											class:fm-mono={property.kind === 'date'}
											value={String(values[property.key] ?? '')}
											oninput={(event) => setValue(property.key, event.currentTarget.value)}
										/>
									{/if}
								</label>
								<button
									type="button"
									class="ui-icon-btn fm-remove"
									onclick={() => remove(property.key)}
									aria-label={t('properties.remove', { key: property.key })}
									data-testid={`frontmatter-remove-${property.key}`}
								>
									<X aria-hidden="true" />
								</button>
							</div>
						{/each}
					</div>
					<div class="fm-add">
						<input
							type="text"
							class="ui-field"
							bind:value={newKey}
							placeholder={t('properties.key')}
							aria-label={t('properties.key')}
							data-testid="frontmatter-new-key"
						/>
						<input
							type="text"
							class="ui-field"
							bind:value={newValue}
							placeholder={t('properties.value')}
							aria-label={t('properties.value')}
							data-testid="frontmatter-new-value"
						/>
						<button type="button" class="ui-btn" onclick={add} data-testid="frontmatter-add">
							<Plus aria-hidden="true" />
							{t('properties.add')}
						</button>
						{#if addError}
							<p class="fm-inline-error" role="alert" data-testid="frontmatter-add-error">
								{addError}
							</p>
						{/if}
					</div>
					<p class="fm-note">{t('properties.note')}</p>
					{#if saveError}
						<p
							class="fm-inline-error fm-save-error"
							role="alert"
							data-testid="frontmatter-save-error"
						>
							{saveError}
						</p>
					{/if}
				</div>
				<div class="fm-actions">
					<button type="button" class="ui-btn ui-btn--ghost" onclick={onClose}>
						{t('slides.cancel')}
					</button>
					<button
						type="button"
						class="ui-btn ui-btn--primary fm-save"
						disabled={busy}
						onclick={save}
						data-testid="frontmatter-save"
					>
						{t('properties.save')}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 Properties (op/screens/panels/properties.jsx): the product
	   dialog with the frame's rows. A row is a head line (key in mono 13, kind
	   12 Dim, a 24 px remove button) over a 32 px value field. The rows keep
	   their 8 px spacing (O6). Touch and phone: op/screens/phone/inspector-sheet.jsx. */
	.fm-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
		display: grid;
		place-items: center;
		padding: 16px;
		background: var(--color-scrim);
	}
	.fm-panel {
		display: flex;
		max-height: calc(100dvh - 32px);
		width: min(100%, 560px);
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		color: var(--color-ink);
		box-shadow: var(--shadow-float);
	}
	.fm-head {
		flex: none;
	}
	.fm-scroll {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		overflow-y: auto;
		padding: 4px 12px 16px;
	}
	.fm-list {
		display: flex;
		flex-direction: column;
	}
	.fm-row {
		position: relative;
		margin-bottom: 8px;
		padding: 2px 8px;
	}
	.fm-row label {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		column-gap: 8px;
		row-gap: 4px;
	}
	.fm-key {
		display: flex;
		min-height: 24px;
		align-items: center;
		padding-right: 0;
		color: var(--color-ink);
		font-family: var(--font-mono);
		font-size: 13px;
		overflow-wrap: anywhere;
	}
	.fm-kind {
		min-width: 0;
		padding-right: 32px;
		color: var(--color-dim);
		font-size: 12px;
	}
	.fm-row label > :is(input, .fm-check, .fm-inline-error) {
		grid-column: 1 / -1;
	}
	.fm-value {
		border-color: var(--color-line);
	}
	.fm-mono {
		font-family: var(--font-mono);
	}
	/* The touch sheet shows every value in the UI sans
	   (op/screens/phone/inspector-sheet.jsx). */
	:global(:root[data-touch-capable='true']) .fm-value.fm-mono {
		font-family: var(--font-sans);
	}
	.fm-check {
		display: flex;
		min-height: 32px;
		align-items: center;
		padding-left: 0;
	}
	.fm-remove {
		position: absolute;
		top: 2px;
		right: 8px;
		width: 24px;
		height: 24px;
		color: var(--color-dim);
	}
	.fm-remove :global(svg) {
		width: 16px;
		height: 16px;
	}
	.fm-row small.fm-inline-error {
		color: var(--color-danger);
	}
	.fm-add {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 12px 8px 8px;
		border-top: 1px solid var(--color-line);
	}
	.fm-add .ui-field {
		width: 100%;
	}
	.fm-note {
		margin: 0;
		padding: 4px 8px 0;
		color: var(--color-dim);
		font-size: 12px;
		line-height: 1.5;
	}
	.fm-actions {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
		padding: 12px 20px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.fm-save {
		min-width: 128px;
	}
	.fm-error {
		padding: 16px 20px;
		color: var(--color-danger);
	}
	.fm-inline-error {
		margin: 0;
		color: var(--color-danger);
		font-size: 12px;
	}
	.fm-save-error {
		padding: 8px 8px 0;
	}
	.fm-error pre {
		max-height: 160px;
		overflow: auto;
		white-space: pre-wrap;
		font-size: 12px;
	}

	/* Touch (op/screens/phone/inspector-sheet.jsx): a 56 px row with an 84 px
	   label column (key 15, kind 12 Dim), a 44 px field, a 44 px remove button
	   and a bottom hairline. The new property fields sit side by side. */
	:global(:root[data-touch-capable='true']) .fm-row {
		display: flex;
		min-height: 56px;
		align-items: center;
		gap: 8px;
		padding: 6px 0 6px 8px;
		border-bottom: 1px solid var(--color-line);
	}
	:global(:root[data-touch-capable='true']) .fm-row label {
		min-width: 0;
		flex: 1;
		grid-template-columns: 84px minmax(0, 1fr);
		grid-template-rows: auto auto;
		row-gap: 0;
	}
	:global(:root[data-touch-capable='true']) .fm-key {
		grid-column: 1;
		grid-row: 1;
		min-height: 0;
		font-family: var(--font-sans);
		font-size: 15px;
	}
	:global(:root[data-touch-capable='true']) .fm-kind {
		grid-column: 1;
		grid-row: 2;
		align-self: start;
		padding-right: 0;
	}
	:global(:root[data-touch-capable='true']) .fm-row label > :is(input, .fm-check) {
		grid-column: 2;
		grid-row: 1 / span 2;
	}
	:global(:root[data-touch-capable='true']) .fm-row label > .fm-inline-error {
		grid-column: 2;
		grid-row: 3;
	}
	:global(:root[data-touch-capable='true']) .fm-value {
		border-color: var(--color-edge);
	}
	:global(:root[data-touch-capable='true']) .fm-check {
		min-height: 44px;
	}
	:global(:root[data-touch-capable='true']) .fm-remove {
		position: static;
		width: 44px;
		height: 44px;
		color: var(--color-muted);
	}
	:global(:root[data-touch-capable='true']) .fm-remove :global(svg) {
		width: 20px;
		height: 20px;
	}
	:global(:root[data-touch-capable='true']) .fm-add {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		padding-top: 12px;
		border-top: 0;
	}
	:global(:root[data-touch-capable='true']) .fm-add > :is(.ui-btn, .fm-inline-error) {
		grid-column: 1 / -1;
		justify-self: start;
	}
	:global(:root[data-touch-capable='true']) .fm-note {
		padding-top: 12px;
		font-size: 13px;
	}
	:global(:root[data-touch-capable='true']) .fm-actions {
		padding: 8px 16px;
	}

	/* Phone sheet: Raised footer, two equal buttons. */
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .fm-scroll {
			padding: 0 8px 12px;
		}
		:global(:root[data-touch-capable='true']) .fm-actions {
			flex-wrap: nowrap;
			padding-bottom: calc(8px + var(--mdsh-safe-bottom));
			background: var(--color-raised);
		}
		:global(:root[data-touch-capable='true']) .fm-actions .ui-btn {
			min-width: 0;
			flex: 1 1 0;
			border-color: var(--color-edge);
		}
		:global(:root[data-touch-capable='true']) .fm-actions .ui-btn--primary {
			border-color: transparent;
		}
		:global(:root[data-touch-capable='true']) .fm-actions .ui-btn--ghost {
			background: var(--color-raised);
		}
	}
</style>
