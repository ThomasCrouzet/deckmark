// Loaded with the lazy performance panel, not with the startup catalog.
export const performanceFr: Record<string, string> = {
	'settings.performance': 'Performance',
	'settings.performanceHint': 'Enregistrez les temps d’interaction locaux. Rien n’est envoyé.',
	'performance.description':
		'Le tableau de bord enregistre les temps d’interaction dans ce navigateur seulement. Les échantillons restent dans IndexedDB sur cet appareil. L’application ne fait aucune requête réseau pour eux et n’envoie aucun résultat automatiquement.',
	'performance.enable': 'Enregistrer les échantillons de performance locaux',
	'performance.enabled': 'L’enregistrement est actif. Les échantillons restent sur cet appareil.',
	'performance.disabled': 'L’enregistrement est inactif. Aucun échantillon n’est enregistré.',
	'performance.samples': 'Échantillons enregistrés',
	'performance.noSamples':
		'Aucun échantillon pour le moment. Utilisez l’application avec l’enregistrement actif, puis rouvrez ce panneau.',
	'performance.interaction': 'Interaction',
	'performance.runs': 'Mesures',
	'performance.p50': 'p50 (ms)',
	'performance.p95': 'p95 (ms)',
	'performance.max': 'Max (ms)',
	'performance.startup': 'Démarrage de l’application',
	'performance.modeSwitch': 'Changement de mode',
	'performance.documentSwitch': 'Changement de document',
	'performance.search': 'Recherche',
	'performance.longestFrame': 'Plus long intervalle entre images',
	'performance.longtask': 'Tâche longue',
	'performance.clear': 'Supprimer tous les échantillons',
	'performance.cleared': 'Tous les échantillons sont supprimés.',
	'performance.exportJson': 'Télécharger le rapport JSON',
	'performance.exportMarkdown': 'Télécharger le rapport Markdown',
	'performance.exported': 'Le rapport a été téléchargé. Joignez-le vous-même à un ticket.',
	'performance.import': 'Lire un rapport de mesure',
	'performance.importHint':
		'Sélectionnez un rapport JSON deckmark-interactions/1 écrit par scripts/benchmark-interactions.mjs.',
	'performance.imported': 'Le rapport a été lu.',
	'performance.importRejected': 'Le fichier n’est pas un rapport deckmark-interactions/1.',
	'performance.importCorpus': 'Corpus : {id} version {version}, sha256 {sha}.',
	'performance.importEnvironment':
		'Classe de machine : {machineClass}. Navigateur : {browser} {version}.',
	'performance.metric': 'Métrique',
	'performance.reportP50': 'p50 du rapport (ms)',
	'performance.reportP95': 'p95 du rapport (ms)',
	'performance.comparable':
		'Le corpus, la classe de machine et le navigateur correspondent aux échantillons locaux. Les valeurs peuvent être comparées.',
	'performance.notComparable':
		'Le rapport utilise un autre corpus, une autre classe de machine ou un autre navigateur. Ne comparez pas les valeurs.',
	'performance.budgetNote':
		'Aucun budget ne s’applique à une bibliothèque personnelle. Les budgets de docs/PERFORMANCE.md s’appliquent au corpus library-900 sur une machine desktop-browser-4core.',
	'performance.storageError': 'Les échantillons n’ont pas pu être stockés dans IndexedDB.'
};
