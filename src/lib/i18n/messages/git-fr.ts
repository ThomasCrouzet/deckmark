import type { GitMessageKey } from './git-en';

export const gitFr: Record<GitMessageKey, string> = {
	'git.title': 'Modifications Git',
	'git.open': 'Modifications Git',
	'git.close': 'Fermer le panneau Git',
	'git.refresh': 'Actualiser l’état Git',
	'git.busy': 'Traitement en cours...',
	'git.loading': 'Lecture de l’état Git...',
	'git.count': '{n} {n|fichier|fichiers}',
	'git.branchUnknown': 'Aucune branche',
	'git.detached.short': 'HEAD détachée',
	'git.detached': 'HEAD est détachée. Créez ou sélectionnez une branche avant de valider.',
	'git.initial': 'Ce dépôt n’a pas encore de commit.',
	'git.parent.named':
		'Ce projet se trouve dans le dépôt parent « {name} ». L’indexation et la validation sont désactivées ici.',
	'git.parent.unnamed':
		'Ce projet se trouve dans un dépôt parent. L’indexation et la validation sont désactivées ici.',
	'git.readOnly': 'Lecture seule pour un dépôt parent.',
	'git.nested': 'Dépôts Git imbriqués dans ce projet : {paths}',
	'git.nestedTruncated': 'L’analyse des dépôts imbriqués a atteint sa limite de sécurité.',
	'git.outsideChanges':
		'{n} {n|modification|modifications} hors de ce projet {n|est masquée|sont masquées}.',
	'git.conflicts': 'Résolvez ces conflits d’index avant de valider : {paths}',
	'git.clean': 'Aucune modification dans ce projet.',
	'git.group.conflicted': 'Conflits',
	'git.group.staged': 'Indexé',
	'git.group.modified': 'Modifié',
	'git.group.untracked': 'Non suivi',
	'git.group.deleted': 'Supprimé',
	'git.group.empty': 'Aucun',
	'git.file.partlyStaged': 'Indexé en partie',
	'git.stage': 'Indexer {path}',
	'git.unstage': 'Retirer {path} de l’index',
	'git.diff': 'Différence pour {path}',
	'git.diff.worktree': 'Espace de travail',
	'git.diff.staged': 'Index',
	'git.diff.loading': 'Chargement de la différence...',
	'git.diff.empty': 'Aucune différence à afficher.',
	'git.diff.review.first': 'Première section',
	'git.diff.review.previous': 'Section précédente',
	'git.diff.review.next': 'Section suivante',
	'git.diff.review.last': 'Dernière section',
	'git.diff.review.partial':
		'Aperçu partiel : lignes {start} à {end} sur {total}. Section {page} sur {pages}.',
	'git.diff.review.complete':
		'Dernière section : lignes {start} à {end} sur {total}. Les {total} lignes sont consultables en {pages} sections.',
	'git.diff.review.tooLarge':
		'Cette différence dépasse la limite de sortie Git native de 1 MiB. Elle n’est pas affichée. Consultez le fichier avec un autre outil Git.',
	'git.selectFile': 'Sélectionnez un fichier pour afficher sa différence.',
	'git.commit.title': 'Créer un commit',
	'git.commit.message': 'Message du commit',
	'git.commit.placeholder': 'Décrivez la modification',
	'git.commit.count': '{n} {n|fichier|fichiers} {n|indexé|indexés}',
	'git.commit.action': 'Créer le commit',
	'git.commit.confirmTitle': 'Créer ce commit ?',
	'git.commit.confirmMessage':
		'Valider {n} {n|fichier|fichiers} {n|indexé|indexés} avec ce message : {message}',
	'git.commit.cancel': 'Annuler',
	'git.commit.empty': 'Saisissez un message de commit.',
	'git.commit.tooLong': 'Utilisez 2000 caractères ou moins.',
	'git.commit.noStaged': 'Indexez au moins un fichier avant de valider.',
	'git.commit.reviewRequired':
		'L’index ou le dépôt a changé après votre vérification. Consultez l’état actualisé et confirmez de nouveau.',
	'git.commit.done': 'Commit créé : {hash}',
	'git.log': 'Commits récents',
	'git.log.empty': 'Aucun commit.',
	'git.operationFailed': 'L’opération Git a échoué : {message}'
};
