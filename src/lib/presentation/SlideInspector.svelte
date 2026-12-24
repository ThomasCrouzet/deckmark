<script lang="ts">
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import type { PresentationEditor, NumericProperty } from './editor.svelte';
	import { MAX_DURATION_MINUTES } from './model';
	import {
		AlignCenterHorizontal,
		AlignCenterVertical,
		AlignEndHorizontal,
		AlignEndVertical,
		AlignHorizontalDistributeCenter,
		AlignStartHorizontal,
		AlignStartVertical,
		AlignVerticalDistributeCenter,
		ArrowUpRight,
		BringToFront,
		ChevronDown,
		ChevronUp,
		Circle,
		Image,
		Minus,
		SendToBack,
		SlidersHorizontal,
		Square,
		Type
	} from '@lucide/svelte';
	type Icon = typeof Square;
	let {
		editor,
		multiSelect = false,
		onClose,
		onToggleMultiSelect
	}: {
		editor: PresentationEditor;
		multiSelect?: boolean;
		onClose: () => void;
		onToggleMultiSelect: () => void;
	} = $props();
	const numeric: NumericProperty[] = [
		'x',
		'y',
		'width',
		'height',
		'rotation',
		'fontSize',
		'strokeWidth'
	];
	function numberProperty(key: NumericProperty, event: Event) {
		const value = Number((event.currentTarget as HTMLInputElement).value);
		if (Number.isFinite(value)) editor.setProperty(key, value);
	}
	const alignIcons: Record<string, Icon> = {
		left: AlignStartVertical,
		center: AlignCenterVertical,
		right: AlignEndVertical,
		top: AlignStartHorizontal,
		middle: AlignCenterHorizontal,
		bottom: AlignEndHorizontal
	};
	const typeIcons: Record<string, Icon> = {
		text: Type,
		image: Image,
		rectangle: Square,
		'rounded-rectangle': Square,
		ellipse: Circle,
		line: Minus,
		arrow: ArrowUpRight
	};
</script>

{#snippet action(
	id: string,
	label: MessageKey,
	run: () => void,
	disabled = false,
	Icon: Icon | undefined = undefined
)}
	<button
		type="button"
		class={Icon ? 'icon-action' : 'text-action'}
		data-testid={'slide-' + id}
		onclick={run}
		{disabled}
		aria-label={Icon ? t(label) : undefined}
		title={Icon ? t(label) : undefined}
	>
		{#if Icon}<Icon size={16} />{:else}{t(label)}{/if}
	</button>
{/snippet}

<aside class="slide-inspector" aria-label={t('slides.properties')} data-testid="slide-inspector">
	<div class="inspector-heading">
		<h2><SlidersHorizontal size={16} aria-hidden="true" />{t('slides.properties')}</h2>
		<div class="inspector-actions">
			<button
				class="text-action"
				data-testid="slide-multiselect"
				aria-pressed={multiSelect}
				onclick={onToggleMultiSelect}
			>
				{t('slides.multiSelect')}
			</button>
			<button class="close-properties" onclick={onClose}>{t('settings.close')}</button>
		</div>
	</div>
	{#if editor.primary}
		<p class="selection-count">{t('slides.selectionCount', { n: editor.selected.length })}</p>
		<fieldset>
			<legend>{t('slides.position')}</legend>
			<div class="fields">
				{#each numeric as key (key)}
					<label class="number-field">
						<span class="field-key">{t(`slides.${key}`)}</span>
						<input
							type="number"
							data-testid={'slide-prop-' + key}
							step={key === 'rotation' ? 1 : 0.5}
							value={Math.round(editor.primary[key] * 100) / 100}
							onchange={(event) => numberProperty(key, event)}
						/>
					</label>
				{/each}
			</div>
		</fieldset>
		<fieldset>
			<legend>{t('slides.fill')}</legend>
			<div class="colours">
				{#each ['fill', 'stroke', 'color'] as key (key)}
					<label class="colour-field">
						{t(`slides.${key}` as MessageKey)}
						<input
							type="color"
							data-testid={'slide-prop-' + key}
							value={editor.primary[key as 'fill' | 'stroke' | 'color'] === 'transparent'
								? '#ffffff'
								: editor.primary[key as 'fill' | 'stroke' | 'color']}
							onchange={(event) =>
								editor.setProperty(key as 'fill' | 'stroke' | 'color', event.currentTarget.value)}
						/>
					</label>
				{/each}
			</div>
			<label class="checkbox">
				<input
					type="checkbox"
					class="ui-check"
					checked={editor.primary.fill === 'transparent'}
					onchange={(event) =>
						editor.setProperty('fill', event.currentTarget.checked ? 'transparent' : '#dbeafe')}
				/>{t('slides.transparent')}
			</label>
			<label class="property-row">
				<span>{t('slides.textAlign')}</span>
				<select
					class="ui-select"
					data-testid="slide-prop-textAlign"
					value={editor.primary.textAlign}
					onchange={(event) => editor.setProperty('textAlign', event.currentTarget.value)}
				>
					{#each ['left', 'center', 'right'] as alignment (alignment)}<option value={alignment}>
							{t(`slides.${alignment}` as MessageKey)}
						</option>{/each}
				</select>
			</label>
		</fieldset>
		{#if editor.primary.type === 'line' || editor.primary.type === 'arrow'}
			<div class="endpoints">
				{#each ['startId', 'endId'] as endpoint (endpoint)}
					<label class="property-row">
						<span>{t(`slides.${endpoint}` as MessageKey)}</span>
						<select
							class="ui-select"
							data-testid={'slide-prop-' + endpoint}
							value={editor.primary[endpoint as 'startId' | 'endId'] ?? ''}
							onchange={(event) =>
								editor.change(() => {
									const element = editor.primary;
									if (!element) return;
									if (event.currentTarget.value)
										element[endpoint as 'startId' | 'endId'] = event.currentTarget.value;
									else delete element[endpoint as 'startId' | 'endId'];
								})}
						>
							<option value="">{t('slides.unattached')}</option>
							{#each editor.slide.elements.filter((element) => element.id !== editor.primary?.id && element.type !== 'arrow' && element.type !== 'line') as element, index (element.id)}
								<option value={element.id}>
									{t(`slides.${element.type}`)}
									{index + 1}{element.content ? `: ${element.content.slice(0, 30)}` : ''}
								</option>
							{/each}
						</select>
					</label>
				{/each}
			</div>
		{/if}
		<div class="actions group-actions">
			{@render action('group', 'slides.group', () => editor.group(), editor.selected.length < 2)}
			{@render action(
				'ungroup',
				'slides.ungroup',
				() => editor.ungroup(),
				!editor.elements.some((element) => element.groupId)
			)}
		</div>
		<div class="actions connect-action">
			<button
				type="button"
				class="text-action"
				data-testid="slide-connect"
				onclick={() => editor.connect()}
				disabled={editor.selected.length !== 2}
			>
				<ArrowUpRight size={16} aria-hidden="true" />{t('slides.connect')}
			</button>
		</div>
		<div class="actions icon-actions">
			{@render action('front', 'slides.front', () => editor.layer('front'), false, BringToFront)}
			{@render action('back', 'slides.back', () => editor.layer('back'), false, SendToBack)}
			{@render action('forward', 'slides.forward', () => editor.layer('forward'), false, ChevronUp)}
			{@render action(
				'backward',
				'slides.backward',
				() => editor.layer('backward'),
				false,
				ChevronDown
			)}
		</div>
		<div class="actions icon-actions align-actions">
			{#each ['left', 'center', 'right', 'top', 'middle', 'bottom'] as alignment (alignment)}
				{@render action(
					'align-' + alignment,
					`slides.align${alignment[0]!.toUpperCase()}${alignment.slice(1)}` as MessageKey,
					() =>
						editor.align(alignment as 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'),
					false,
					alignIcons[alignment]
				)}
			{/each}
			{@render action(
				'distribute-horizontal',
				'slides.distributeHorizontal',
				() => editor.distribute('x'),
				editor.selected.length < 3,
				AlignHorizontalDistributeCenter
			)}
			{@render action(
				'distribute-vertical',
				'slides.distributeVertical',
				() => editor.distribute('y'),
				editor.selected.length < 3,
				AlignVerticalDistributeCenter
			)}
		</div>
	{/if}
	<fieldset class="slides-group">
		<legend>{t('slides.slides')}</legend>
		<label class="property-row">
			<span>{t('slides.background')}</span><input
				type="color"
				class="swatch-input"
				data-testid="slide-background"
				value={editor.slide.background}
				onchange={(event) =>
					editor.change(() => {
						editor.slide.background = event.currentTarget.value;
					})}
			/>
		</label>
		<label class="property-row">
			<span>{t('slides.aspect')}</span>
			<select
				class="ui-select"
				data-testid="slide-aspect"
				value={editor.deck.width === editor.deck.height
					? '1:1'
					: editor.deck.width / editor.deck.height < 1.5
						? '4:3'
						: '16:9'}
				onchange={(event) => editor.setAspect(event.currentTarget.value)}
			>
				<option value="16:9">16:9</option><option value="4:3">4:3</option><option value="1:1">
					1:1
				</option>
			</select>
		</label>
		<label class="property-row">
			<span>{t('slides.theme')}</span>
			<select
				class="ui-select"
				data-testid="slide-theme"
				value={editor.deck.theme}
				onchange={(event) =>
					editor.change(() => {
						editor.deck.theme = event.currentTarget.value;
						for (const slide of editor.deck.slides) {
							slide.background =
								editor.deck.theme === 'dark'
									? '#172033'
									: editor.deck.theme === 'amber'
										? '#fff7e6'
										: '#ffffff';
							for (const element of slide.elements) {
								if (element.type === 'text')
									element.color = editor.deck.theme === 'dark' ? '#f8fafc' : '#172033';
							}
						}
					})}
			>
				<option value="light">{t('slides.themeLight')}</option><option value="dark">
					{t('slides.themeDark')}
				</option><option value="amber">{t('slides.themeAmber')}</option>
			</select>
		</label>
		<label class="property-row">
			<span>{t('slides.duration')}</span>
			<input
				type="number"
				class="ui-field duration-field"
				data-testid="slide-duration"
				min="1"
				max={MAX_DURATION_MINUTES}
				step="1"
				value={editor.deck.durationMinutes ?? ''}
				onchange={(event) => {
					const field = event.currentTarget;
					// The browser reports an entry that is not a number as an empty value.
					if (field.validity.badInput || !editor.setDuration(field.value))
						field.value = String(editor.deck.durationMinutes ?? '');
				}}
			/>
		</label>
	</fieldset>
	{#if editor.slide.elements.length}
		<fieldset class="objects-group">
			<legend>{t('slides.objects')}</legend>
			<div class="object-list">
				{#each editor.slide.elements as element, index (element.id)}
					{@const TypeIcon = typeIcons[element.type] ?? Square}
					<button
						type="button"
						class="object-row"
						aria-pressed={editor.selectedSet.has(element.id)}
						data-testid="slide-object-list-item"
						onclick={(event) =>
							editor.select(
								element.id,
								multiSelect || event.shiftKey || event.metaKey || event.ctrlKey
							)}
					>
						<TypeIcon size={16} aria-hidden="true" /><span class="object-text">
							<span class="object-name">{t(`slides.${element.type}`)} {index + 1}</span>
							{#if element.type !== 'image' && element.content}<span class="object-sub">
									{element.content.slice(0, 28)}
								</span>{/if}
						</span>
					</button>
				{/each}
			</div>
		</fieldset>
	{/if}
</aside>

<style>
	/* Properties column (op/screens/slides/_lib.jsx PropsPanel and
	   ObjectProps): 320 wide, Chrome, left Line, rows with px 8. */
	.slide-inspector {
		flex: none;
		width: var(--inspector-w, 320px);
		height: 100%;
		overflow: auto;
		padding: 0 8px 16px;
		border-left: 1px solid var(--color-line);
		background: var(--color-chrome);
		color: var(--color-ink);
		font-size: 13px;
	}
	.inspector-heading {
		position: sticky;
		top: 0;
		margin: 0 -8px;
		padding: 0 8px;
		background: var(--color-chrome);
		border-bottom: 1px solid var(--color-line);
		z-index: var(--z-raised);
	}
	h2 {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 32px;
		margin: 8px 0 0;
		padding: 0 10px;
		border-radius: var(--radius-control, 4px);
		background: var(--color-selected);
		font-size: 13px;
		font-weight: 500;
	}
	h2 :global(svg) {
		color: var(--color-ink);
	}
	.inspector-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 4px 0;
	}
	.selection-count {
		display: flex;
		align-items: center;
		min-height: 24px;
		margin: 4px 0 0;
		padding: 0 8px;
		color: var(--color-muted);
		font-size: 12px;
	}
	fieldset {
		margin: 0;
		padding: 0 0 8px;
		border: 0;
		border-bottom: 1px solid var(--color-line);
		min-width: 0;
	}
	legend {
		float: left;
		display: flex;
		align-items: center;
		width: 100%;
		min-height: 28px;
		margin-top: 4px;
		padding: 0 8px;
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 500;
	}
	legend + * {
		clear: both;
	}
	.fields {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
		padding: 0 8px;
	}
	.fields > :last-child:nth-child(odd) {
		grid-column: span 2;
	}
	label {
		display: flex;
		min-width: 0;
	}
	/* Number field: the key sits inside the field (Num): mono 12 Dim, value
	   mono Ink at the end. */
	.number-field {
		align-items: center;
		gap: 8px;
		height: var(--control-h, 32px);
		padding: 0 0 0 10px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
	}
	.number-field:focus-within {
		border-color: var(--color-focus);
		box-shadow: inset 0 0 0 1px var(--color-focus);
	}
	.field-key {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.number-field input {
		flex: 1 1 40px;
		min-width: 40px;
		height: 100%;
		padding: 0 10px 0 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		font-family: var(--font-mono);
		font-size: 12px;
		text-align: right;
		outline: none;
	}
	.colours {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
		padding: 0 8px 4px;
	}
	.colour-field {
		flex-direction: column;
		gap: 4px;
		color: var(--color-muted);
		font-size: 12px;
	}
	input[type='color'] {
		width: 100%;
		height: var(--control-h, 32px);
		padding: 4px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
		cursor: pointer;
	}
	input[type='color']::-webkit-color-swatch-wrapper {
		padding: 0;
	}
	input[type='color']::-webkit-color-swatch {
		border: 1px solid var(--color-line);
		border-radius: 2px;
	}
	input[type='color']::-moz-color-swatch {
		border: 1px solid var(--color-line);
		border-radius: 2px;
	}
	input.swatch-input {
		flex: none;
		width: 64px;
	}
	.checkbox {
		align-items: center;
		gap: 6px;
		min-height: 32px;
		padding: 0 4px;
	}
	/* Property row (IRow): label 116 Muted, control at the end. */
	.property-row {
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 40px;
		padding: 0 8px;
	}
	.property-row > span {
		flex: 0 1 116px;
		min-width: 0;
		color: var(--color-muted);
	}
	.property-row select {
		flex: 0 1 160px;
		width: 160px;
		min-width: 0;
	}
	.endpoints {
		padding-bottom: 4px;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		padding: 0 8px;
	}
	.group-actions {
		margin-top: 4px;
	}
	.icon-actions {
		gap: 2px;
		flex-wrap: wrap;
	}
	.align-actions {
		padding-bottom: 4px;
		border-bottom: 1px solid var(--color-line);
		margin: 0 -8px;
		padding-inline: 16px;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: var(--control-h, 32px);
		padding: 0 12px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
		color: var(--color-ink);
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.group-actions button,
	.connect-action button {
		flex: 1;
		min-width: 0;
	}
	.icon-action {
		width: var(--icon-btn, 32px);
		min-width: var(--icon-btn, 32px);
		padding: 0;
		border-color: transparent;
		background: transparent;
		color: var(--color-muted);
	}
	.close-properties {
		margin-left: auto;
		border-color: transparent;
		background: transparent;
	}
	button:hover:not(:disabled) {
		background: var(--color-hover);
	}
	button[aria-pressed='true'] {
		background: var(--color-selected);
	}
	button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	button:focus-visible,
	input:focus-visible,
	select:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.number-field input:focus-visible {
		outline: none;
	}
	.object-list {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	/* Object rows (Row): 32 high (44 with a sub line), icon 16 Muted. */
	.object-row {
		justify-content: flex-start;
		gap: 8px;
		width: 100%;
		min-height: 32px;
		padding: 4px 8px;
		border-color: transparent;
		background: transparent;
		font-weight: 400;
		text-align: start;
	}
	.object-row :global(svg) {
		flex: none;
		color: var(--color-muted);
	}
	.object-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.object-name,
	.object-sub {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.object-sub {
		color: var(--color-dim);
		font-size: 12px;
	}
	.objects-group {
		border-bottom: 0;
	}
	@media (pointer: coarse) {
		.number-field input,
		.field-key {
			font-size: 15px;
		}
		.object-row {
			min-height: 44px;
		}
	}
	/* A docked panel on a mid-width editor leaves the canvas at least 55
	   percent of a 1194 px tablet. */
	@container (max-width: 1239px) {
		.slide-inspector {
			width: 264px;
		}
	}
	@container (max-width: 1000px) {
		.slide-inspector {
			position: absolute;
			bottom: 44px;
			right: 0;
			z-index: var(--z-sticky);
			width: 100%;
			max-height: 65%;
			border-left: 0;
			border-top: 1px solid var(--color-line);
		}
	}
	@container (max-width: 320px) {
		.slide-inspector {
			position: static;
			height: auto;
			max-height: none;
			overflow: visible;
		}
		.inspector-heading {
			position: static;
		}
		.fields,
		.colours {
			grid-template-columns: minmax(0, 1fr);
		}
		.fields > :last-child:nth-child(odd) {
			grid-column: auto;
		}
		.inspector-actions,
		.group-actions,
		.property-row {
			flex-wrap: wrap;
		}
		button,
		legend {
			max-width: 100%;
			overflow-wrap: anywhere;
			white-space: normal;
		}
	}
	.duration-field {
		width: 88px;
	}
</style>
