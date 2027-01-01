// French messages of the Agents panel. Defines exactly the keys of agent-en.
import type { AgentMessageKey } from './agent-en';

export const agentFr: Record<AgentMessageKey, string> = {
	'agent.title': 'Agents',
	'agent.help':
		"Un agent travaille avec cet espace via un serveur MCP local. Le serveur n'ouvre aucun port réseau et fonctionne hors ligne.",
	'agent.desktopOnly':
		"Les agents se connectent sur les éditions de bureau. L'édition web ne peut pas héberger un serveur local.",
	'agent.allow': 'Autoriser les agents',
	'agent.allowHint': "Désactivé par défaut. Un client ne se connecte qu'après votre accord.",
	'agent.folders': 'Dossiers accessibles aux agents',
	'agent.foldersHint':
		'Par défaut, les projets ouverts dans DeckMark. Chaque entrée est retirable.',
	'agent.addFolder': 'Ajouter un dossier',
	'agent.removeFolder': 'Retirer le dossier {name}',
	'agent.noFolders': "Aucun dossier n'est accessible aux agents.",
	'agent.folderRelative':
		'Saisissez le chemin complet du dossier. « {folder} » n’est pas un chemin complet.',
	'agent.folderMissing': 'Le dossier « {folder} » n’existe pas.',
	'agent.folderNotDirectory': '« {folder} » est un fichier, pas un dossier.',
	'agent.folderUnreadable':
		'DeckMark ne peut pas lire le dossier « {folder} ». Vérifiez ses autorisations.',
	'agent.folderNotApproved':
		'« {folder} » ne fait pas partie des dossiers accessibles aux agents. Ajoutez d’abord le dossier.',
	'agent.clients': 'Clients connectés',
	'agent.noClients': "Aucun client ne s'est encore connecté.",
	'agent.level': 'Niveau',
	'agent.levelRead': 'Lecture',
	'agent.levelReadHint': 'Tout lire et observer.',
	'agent.levelSuggest': 'Suggestion',
	'agent.levelSuggestHint':
		'Lecture, plus des propositions de modification de document que vous acceptez ou refusez. Toute autre écriture est refusée.',
	'agent.levelCollaborate': 'Collaboration',
	'agent.levelCollaborateHint': 'Agir directement, avec annulation et journal des appels.',
	'agent.levelBlocked':
		"Le niveau Collaboration est bloqué tant que la revue de sécurité des agents n'est pas passée.",
	'agent.revoke': 'Révoquer',
	'agent.revoked': 'Révoqué',
	'agent.log': "Journal d'appels",
	'agent.noLog': 'Aucun appel pour le moment.',
	'agent.connect': 'Connecter',
	'agent.connectHint': 'Afficher la commande ou le bloc de configuration de ce client.',
	'agent.skillInfo':
		'Skill agent : {name} version {version}, sha256 {hash}. Cette application lit seulement cet index ; vérifiez une copie téléchargée avec deckmark mcp skill verify.',
	'agent.skillCopyVerified':
		'Copie installée à {path} : version {version}, sha256 {hash}. État : vérifiée. La copie correspond à l’index publié.',
	'agent.skillCopyChanged':
		'Copie installée à {path} : version {version}, sha256 {hash}. État : modifiée. La copie ne correspond pas à l’index publié. Réinstallez le skill publié ou autorisez à nouveau le client.',
	'agent.skillCopyMissing': 'Aucune copie installée à {path}. État : absente.',
	'agent.skillCopyUnreadable':
		'La copie installée à {path} n’est pas lisible par DeckMark. État : illisible. Vérifiez-la avec : {check}. Remplacez la copie par un fichier lisible, ou réinstallez le skill publié.',
	'agent.testConnection': 'Tester la connexion',
	'agent.testing': 'Test de la connexion.',
	'agent.testOk': 'La connexion fonctionne. {n} outils sont disponibles.',
	'agent.testFailed': 'La connexion a échoué. Lancez le diagnostic pour la cause.',
	'agent.copy': 'Copier',
	'agent.copied': 'Copié.',
	'agent.writeConfig': 'Écrire la configuration',
	'agent.configWritten': 'Configuration écrite. Sauvegarde : {path}',
	'agent.configFailed': "L'écriture de la configuration a échoué.",
	'agent.doctor': 'Diagnostic',
	'agent.doctorHint': "Afficher l'état de la connexion et les problèmes.",
	'agent.consentTitle': '{client} demande accès à DeckMark. Autoriser ?',
	'agent.consentHint':
		"L'agent reçoit le niveau que vous choisissez. La suppression, le commit git et la restauration demandent toujours une confirmation. Vous pouvez révoquer l'accès à tout moment.",
	'agent.allowButton': 'Autoriser',
	'agent.refuseButton': 'Refuser',
	'agent.alwaysConfirm':
		"Toujours confirmés dans l'app : suppression ou corbeille, commit git, écrasement hors de DeckMark, restauration d'une sauvegarde.",
	'agent.neverAvailable':
		"Jamais accessibles aux agents : le coffre de secrets, l'installation des mises à jour, ce panneau.",
	'agent.status': 'État',
	'agent.appRunning': 'App ouverte',
	'agent.appNotRunning': 'App fermée',
	'agent.problem': '{code} : {message}',
	'agent.confirmTitle': '{client} demande à exécuter {action}. Autoriser ?',
	'agent.confirmHint':
		'Cette action demande toujours une confirmation. Refuser laisse le document et l’app inchangés.',
	'agent.confirmAllow': 'Autoriser une fois',
	'agent.confirmRefuse': 'Refuser',
	'agent.confirmTimeoutHint':
		'Sans réponse, la demande expire après {seconds} secondes et l’action n’est pas exécutée.',
	'agent.resolveFailed':
		'La réponse de consentement n’a pas pu être enregistrée. Réessayez depuis le panneau Agents.',
	'agent.scopes': 'Portées',
	'agent.scopesHint': 'Les dossiers accessibles à ce client. Vide : tous les dossiers approuvés.',
	'agent.addScope': 'Ajouter une portée',
	'agent.scopePlaceholder': 'Chemin du dossier',
	'agent.removeScope': 'Retirer la portée {name}',
	'agent.startSession': 'Démarrer une session',
	'agent.sessionTokenMissingHint':
		'La session de {client} n’a pas de fichier de jeton utilisable. Démarrez une nouvelle session dans Réglages, Agents, puis reconnectez. Un fichier de jeton écrit à la main doit être un fichier ordinaire que vous possédez, avec le mode 0600.',
	'agent.sessionTokenHint':
		'Jeton pour {client} (affiché une fois) : {token}. La commande Connect référence le fichier de jeton {file} ; une configuration écrite à la main définit DECKMARK_CLIENT_TOKEN avec le jeton.',
	'agent.sessionExpiry': 'Expire le {date}',
	'agent.copyToken': 'Copier le jeton',
	'agent.consentOrigin': 'Demandé le {time} par {binary}',
	'agent.sameUserLimit':
		'Un processus du même utilisateur qui lit les fichiers 0600 reste hors de cette protection.',
	'agent.announceSuggested': 'Suggestion de l’agent reçue.',
	'agent.announceApplied': 'Changement de l’agent appliqué.',
	'agent.announceAccepted': 'Suggestion acceptée.',
	'agent.announceRejected': 'Suggestion refusée.',
	'agent.announceStale': 'La suggestion est périmée et n’a pas été appliquée.',
	'agent.announceStopped': 'Agent arrêté.',
	'agent.suggestionLabel': 'Suggestion de l’agent : {action} sur {document}',
	'agent.acceptSuggestion': 'Accepter la suggestion',
	'agent.rejectSuggestion': 'Refuser la suggestion',
	'agent.suggestionStale':
		'Cette suggestion est périmée : le document a changé depuis la lecture de l’agent.',
	'agent.closeStale': 'Fermer ce message',
	'agent.currentText': 'Texte actuel',
	'agent.newText': 'Nouveau texte',
	'agent.suggestionPosition': 'Suggestion {n} sur {count}',
	'agent.previousSuggestion': 'Suggestion précédente',
	'agent.nextSuggestion': 'Suggestion suivante',
	'agent.showSuggestion': 'Afficher dans le document',
	'agent.notInView':
		'Cette vue ne peut pas afficher le changement à sa place. Le texte complet est ici.',
	'agent.markLabel': 'Texte de l’agent : ',
	'agent.showChanges': 'Afficher les changements de l’agent',
	'agent.previousChange': 'Changement précédent de l’agent',
	'agent.nextChange': 'Changement suivant de l’agent',
	'agent.changePosition': 'Changement de l’agent {n} sur {count} : {text}',
	'agent.stopAgent': 'Arrêter l’agent',
	'agent.resumeAgent': 'Reprendre l’agent',
	'agent.stoppedLabel': 'Agent arrêté'
};
