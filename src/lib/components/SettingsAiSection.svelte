<script lang="ts">
	// AI settings domain. The settings panel lazy-loads this component, so the
	// provider controls and their local state stay out of the startup path.
	import { t } from '#lib/i18n/index.js';
	import { aiStore, aiErrorMessage } from '#lib/ai/store.svelte.js';
	import { Info, TriangleAlert } from '@lucide/svelte';

	let aiModels = $state<string[]>([]);
	let aiBusy = $state(false);
	let aiStatus = $state('');
	let aiKeyDraft = $state('');

	async function loadAiModels() {
		if (aiBusy) return;
		aiBusy = true;
		aiStatus = '';
		try {
			aiModels = await aiStore.listModels();
			if (!aiStore.settings.model && aiModels[0]) aiStore.update({ model: aiModels[0] });
			aiStatus = t('settings.aiModelsLoaded', { n: aiModels.length });
		} catch (error) {
			aiStatus = aiErrorMessage(error);
		} finally {
			aiBusy = false;
		}
	}

	async function testAiConnection() {
		if (aiBusy) return;
		aiBusy = true;
		aiStatus = t('settings.aiTesting');
		try {
			const reply = await aiStore.testConnection();
			aiStatus = t('settings.aiTestOk', { reply: reply.slice(0, 40) });
		} catch (error) {
			aiStatus = aiErrorMessage(error);
		} finally {
			aiBusy = false;
		}
	}

	function saveAiKey() {
		void (async () => {
			aiBusy = true;
			try {
				await aiStore.setApiKey(aiKeyDraft);
				aiKeyDraft = '';
				aiStatus = aiStore.keyConfigured
					? t(
							aiStore.usesNativeVault
								? 'settings.aiKeyConfiguredNative'
								: 'settings.aiKeyConfigured'
						)
					: '';
			} catch (error) {
				aiStatus = aiErrorMessage(error);
			} finally {
				aiBusy = false;
			}
		})();
	}

	function clearAiKey() {
		void (async () => {
			aiBusy = true;
			try {
				await aiStore.clearApiKey();
				aiStatus = '';
			} catch (error) {
				aiStatus = aiErrorMessage(error);
			} finally {
				aiBusy = false;
			}
		})();
	}
</script>

<!-- AI: optional provider-agnostic connection. The settings panel draws the
     section heading and the lead text (settings.ai, settings.aiHelp). -->
<div class="set-flow set-ai" data-testid="ai-settings">
	{#if aiStore.usesNativeVault}
		<p class="set-note" data-testid="ai-native-boundary">
			<Info aria-hidden="true" />
			<span>{t('settings.aiNativeBoundary')}</span>
		</p>
	{:else}
		<p class="set-note" data-testid="ai-browser-boundary">
			<Info aria-hidden="true" />
			<span>{t('settings.aiBrowserNoVault')}</span>
		</p>
	{/if}
	<div class="set-ai-switches">
		<label class="set-row">
			<span class="set-row-text">
				<span id="ai-enabled-label" class="set-row-label">{t('settings.aiEnabled')}</span>
				{#if aiStore.settings.enabled}
					<span id="ai-enabled-desc" class="set-row-desc" data-testid="ai-destination">
						{t('settings.aiDestination', { host: aiStore.providerHost })}
					</span>
				{:else}
					<span id="ai-enabled-desc" class="set-row-desc">{t('settings.aiDisabledHint')}</span>
				{/if}
			</span>
			<input
				type="checkbox"
				class="ui-switch"
				aria-labelledby="ai-enabled-label"
				aria-describedby="ai-enabled-desc"
				checked={aiStore.settings.enabled}
				onchange={(event) => aiStore.update({ enabled: event.currentTarget.checked })}
				data-testid="ai-enabled"
			/>
		</label>
		<div class="set-row" class:set-row--last={aiStore.settings.privacyMode === 'local'}>
			<span class="set-row-text">
				<span class="set-row-label">{t('settings.aiPrivacy')}</span>
			</span>
			<div class="mdsh-segmented ui-seg" role="group" aria-label={t('settings.aiPrivacy')}>
				<button
					type="button"
					aria-pressed={aiStore.settings.privacyMode === 'direct'}
					onclick={() => aiStore.update({ privacyMode: 'direct' })}
					data-testid="ai-mode-direct"
				>
					{t('settings.aiDirect')}
				</button>
				<button
					type="button"
					aria-pressed={aiStore.settings.privacyMode === 'local'}
					onclick={() => aiStore.update({ privacyMode: 'local' })}
					data-testid="ai-mode-local"
				>
					{t('settings.aiLocal')}
				</button>
			</div>
		</div>
		{#if aiStore.settings.privacyMode === 'local'}
			<p class="set-note set-note--warning" role="status">
				<TriangleAlert aria-hidden="true" />
				<span>{t('settings.aiLocalUnavailable')}</span>
			</p>
		{:else if aiStore.usesNativeVault}
			<p class="set-row set-row-desc set-row--note" role="note">
				{t('settings.aiNativeKeyNote')}
			</p>
		{:else}
			<label class="set-row set-row--check">
				<input
					type="checkbox"
					class="ui-check"
					aria-describedby="ai-allow-key-warning"
					checked={aiStore.settings.allowBrowserKey}
					onchange={(event) => aiStore.update({ allowBrowserKey: event.currentTarget.checked })}
					data-testid="ai-allow-key"
				/>
				<span class="set-row-text">
					<span class="set-row-label">{t('settings.aiAllowKey')}</span>
					<span id="ai-allow-key-warning" class="set-row-desc" role="note">
						{t('settings.aiAllowKeyWarning')}
					</span>
				</span>
			</label>
		{/if}
	</div>
	<div class="set-form">
		<label class="block">
			<span class="ui-field-label">{t('settings.aiBaseUrl')}</span>
			<input
				type="url"
				class="ui-field set-mono"
				value={aiStore.settings.baseUrl}
				onchange={(event) => aiStore.update({ baseUrl: event.currentTarget.value })}
				data-testid="ai-base-url"
			/>
		</label>
		<div class="set-field-row">
			<label class="set-field-grow">
				<span class="ui-field-label">{t('settings.aiModel')}</span>
				<input
					type="text"
					list="ai-model-list"
					class="ui-field set-mono"
					value={aiStore.settings.model}
					placeholder={t('settings.aiModelPlaceholder')}
					oninput={(event) => aiStore.update({ model: event.currentTarget.value })}
					data-testid="ai-model"
				/>
			</label>
			<button
				type="button"
				class="ui-btn"
				disabled={aiBusy || aiStore.usesNativeVault}
				onclick={() => void loadAiModels()}
				data-testid="ai-load-models"
			>
				{t('settings.aiLoadModels')}
			</button>
			<button
				type="button"
				class="ui-btn"
				disabled={aiBusy}
				onclick={() => void testAiConnection()}
				data-testid="ai-test"
			>
				{t('settings.aiTest')}
			</button>
		</div>
		<datalist id="ai-model-list">
			{#each aiModels as model (model)}<option value={model}></option>{/each}
		</datalist>
		<div class="set-field-row">
			<label class="set-field-grow">
				<span class="ui-field-label">{t('settings.aiKey')}</span>
				<input
					type="password"
					autocomplete="off"
					class="ui-field"
					bind:value={aiKeyDraft}
					placeholder={aiStore.keyConfigured
						? t(
								aiStore.usesNativeVault
									? 'settings.aiKeyConfiguredNative'
									: 'settings.aiKeyConfigured'
							)
						: t(
								aiStore.usesNativeVault
									? 'settings.aiKeyPlaceholderNative'
									: 'settings.aiKeyPlaceholder'
							)}
					data-testid="ai-key"
				/>
			</label>
			<button
				type="button"
				class="ui-btn"
				disabled={aiBusy}
				onclick={saveAiKey}
				data-testid="ai-key-save"
			>
				{t('settings.aiKeySave')}
			</button>
			<button
				type="button"
				class="ui-btn ui-btn--danger-ghost"
				disabled={aiBusy}
				onclick={clearAiKey}
				data-testid="ai-key-clear"
			>
				{aiStore.usesNativeVault ? t('settings.aiKeyClearNative') : t('settings.aiKeyClear')}
			</button>
		</div>
		<p class="set-hint">
			{aiStore.usesNativeVault ? t('settings.aiKeyHintNative') : t('settings.aiKeyHint')}
		</p>
		{#if aiStore.usesNativeVault}
			<p class="set-hint">{t('settings.aiModelsDesktopUnavailable')}</p>
		{/if}
		<div class="set-numbers">
			<label>
				<span class="ui-field-label">{t('settings.aiTemperature')}</span>
				<input
					type="number"
					min="0"
					max="2"
					step="0.1"
					class="ui-field set-mono"
					value={aiStore.settings.temperature}
					onchange={(event) => aiStore.update({ temperature: Number(event.currentTarget.value) })}
				/>
			</label>
			<label>
				<span class="ui-field-label">{t('settings.aiMaxTokens')}</span>
				<input
					type="number"
					min="1"
					max="32000"
					class="ui-field set-mono"
					value={aiStore.settings.maxTokens}
					onchange={(event) => aiStore.update({ maxTokens: Number(event.currentTarget.value) })}
				/>
			</label>
		</div>
		{#if aiStatus}
			<p class="set-status" role="status" data-testid="ai-status">{aiStatus}</p>
		{/if}
	</div>
</div>
