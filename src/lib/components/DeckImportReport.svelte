<script lang="ts">
	import type { DeckImportReport } from '#lib/deck-import/types.js';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate } from '#lib/i18n/locale.js';
	import { deckImportEn, type DeckImportMessageKey } from '#lib/i18n/messages/deck-import-en.js';
	import { deckImportFr } from '#lib/i18n/messages/deck-import-fr.js';

	let { report }: { report: DeckImportReport } = $props();
	const MAX_ROWS = 50;
	const messages = $derived(i18n.locale === 'fr' ? deckImportFr : deckImportEn);

	function td(key: DeckImportMessageKey, params?: Record<string, string | number>): string {
		return interpolate(messages[key], params);
	}
</script>

<!-- A keyboard user must reach a long report to scroll it. -->
<section class="deck-report" aria-label={td('title')} data-testid="deck-import-report" tabindex="0">
	<strong>{td('title')}</strong>
	{#if report.decks.length}
		<p>{td('intro')}</p>
		<ul class="deck-list">
			{#each report.decks.slice(0, MAX_ROWS) as deck (deck.path)}
				<li data-deck-path={deck.path}>
					<strong>{deck.path}</strong>
					<p>
						{td('slides', { format: td(`format.${deck.format}`), n: deck.slides })}{#if deck.notes},
							{td('notes', { n: deck.notes })}{/if}
					</p>
					<p class="deck-original">{td('original', { path: deck.original })}</p>
					{#if deck.losses.length}
						<details>
							<summary>{td('unmapped', { n: deck.losses.length })}</summary>
							<ul class="deck-losses">
								{#each deck.losses as loss (loss.code)}
									<li data-deck-loss={loss.code}>
										{td(`loss.${loss.code}`)} ({loss.count}){#if loss.details.length}: {loss.details.join(
												' · '
											)}{/if}
									</li>
								{/each}
							</ul>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
		{#if report.decks.length > MAX_ROWS}<p>
				{td('more', { n: report.decks.length - MAX_ROWS })}
			</p>{/if}
	{/if}
	{#if report.refused.length}
		<p>{td('refused')}</p>
		<ul class="deck-losses">
			{#each report.refused.slice(0, MAX_ROWS) as entry (entry.path)}
				<li data-deck-refused={entry.path}>{entry.path}: {td(`reason.${entry.reason}`)}</li>
			{/each}
		</ul>
		{#if report.refused.length > MAX_ROWS}<p>
				{td('more', { n: report.refused.length - MAX_ROWS })}
			</p>{/if}
	{/if}
</section>

<style>
	.deck-report {
		flex: none;
		max-height: 35dvh;
		margin: 12px 24px 0;
		padding: 12px;
		overflow: auto;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-chrome);
		font-size: var(--text-ui);
		overflow-wrap: anywhere;
	}
	.deck-report p {
		margin: 4px 0 0;
	}
	.deck-list {
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
	}
	.deck-list > li + li {
		margin-top: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--color-line);
	}
	.deck-original {
		color: var(--color-muted);
	}
	.deck-losses {
		margin: 4px 0 0;
		padding-inline-start: 20px;
		list-style: disc;
	}
</style>
