// Texts of DeckMark Desktop that replace the Web edition texts (issue #1048).
// Only the Desktop build loads them.

import type { MessageKey } from './en';
import type { PerformanceMessageKey } from './performance-en';

export const desktopFr: Partial<Record<MessageKey, string>> = {
	'welcome.persistence':
		'Les brouillons sont enregistrés sur cet ordinateur. Exportez une sauvegarde pour les protéger contre une perte du stockage.',
	'landing.privateText':
		'Aucun serveur, aucun suivi. Vos brouillons restent sur cet ordinateur. L’application fonctionne sans connexion.',
	'settings.backupDownloadHint':
		'Conservez le fichier exporté ailleurs, par exemple sur un autre disque. Vérifiez-le ici avant de devoir le restaurer.',
	'settings.aiModelsDesktopUnavailable':
		'La découverte des modèles n’est pas disponible ici. Saisissez l’identifiant du modèle.',
	'settings.aiDirect': 'Fournisseur distant',
	'settings.fileNavigation': 'Ctrl+Tab ouvre le fichier suivant et Ctrl+Maj+Tab le précédent.',
	'disk.renameUnlinked':
		'DeckMark ne peut pas renommer ce fichier sur le disque. Enregistrez le brouillon renommé dans un nouveau fichier. Le fichier original reste sur le disque.',
	'settings.shortcutReserved':
		'Cette combinaison est réservée par le système ou l’éditeur de texte. Choisissez-en une autre.',
	'settings.shortcutInstructions':
		'Placez le focus dans un champ, puis appuyez sur Ctrl (Cmd sur Mac), éventuellement Maj, et une lettre ou ponctuation. Les combinaisons du système et d’édition sont réservées. Les changements restent locaux.',
	'diskLinks.notSupported': 'Les liens disque ne sont pas disponibles.',
	'files.editOriginalUnavailable':
		'Le fichier original ne peut pas être sélectionné. Ouvrez un fichier local pour le modifier sur place.',
	'semantic.enable': 'Activer l’index de recherche local sur cet ordinateur',
	'collection.viewsStorageUnavailable':
		'Impossible de lire ou d’enregistrer les vues. Vérifiez l’accès au stockage local et réessayez.',
	'palette.clipboardUnavailable': 'Presse-papiers indisponible.',
	'palette.importDirectoryNotFolder': 'Sélectionnez un dossier, pas des fichiers isolés.',
	'settings.storagePersistent': 'Stockage local persistant',
	'settings.storageBestEffort': 'Stockage local sans garantie de conservation',
	'storage.hintDraft': 'Stocké uniquement dans DeckMark. Aucun fichier disque.',
	'storage.hintError': 'DeckMark n’a pas pu enregistrer le brouillon.',
	'exportProfiles.webLimits': 'Les profils d’export s’appliquent au HTML et au PDF uniquement.',
	'slides.audienceBlocked':
		'La fenêtre du public ne s’est pas ouverte. Présentez sur un seul écran.',
	'semantic.preferenceNote':
		'Les préférences locales n’ont pas pu être enregistrées. Les choix s’appliquent à cette session seulement.'
};

export const performanceDesktopFr: Partial<Record<PerformanceMessageKey, string>> = {
	'performance.description':
		'Le tableau de bord enregistre les temps d’interaction sur cet ordinateur seulement. Les échantillons restent sur cet appareil. L’application ne fait aucune requête réseau pour eux et n’envoie aucun résultat automatiquement.',
	'performance.importHint':
		'Sélectionnez un rapport d’interactions (JSON) pour le comparer à vos échantillons.',
	'performance.importCorpus': 'Corpus : {id} version {version}.',
	'performance.importEnvironment':
		'Classe de machine : {machineClass}. Moteur web : {browser} {version}.',
	'performance.comparable':
		'Le corpus, la classe de machine et le moteur web correspondent aux échantillons locaux. Les valeurs peuvent être comparées.',
	'performance.notComparable':
		'Le rapport utilise un autre corpus, une autre classe de machine ou un autre moteur web. Ne comparez pas les valeurs.',
	'performance.budgetNote':
		'Ces temps sont indicatifs : ils dépendent de votre ordinateur et de votre bibliothèque.',
	'performance.storageError': 'Impossible d’enregistrer les échantillons sur cet ordinateur.'
};
