export const backupVerifyFr = {
	'settings.backupAge': 'Âge de la sauvegarde : {days} {days|jour|jours}',
	'settings.restoreCheckNone':
		'Aucune vérification de restauration réussie enregistrée sur cet appareil.',
	'settings.restoreCheckLast':
		'Dernière vérification de restauration réussie : {date} (sauvegarde du {backup}).',
	'settings.restoreCheckPending': 'La dernière sauvegarde n’est pas encore vérifiée.',
	'settings.restoreCheckDone': 'La dernière sauvegarde est vérifiée.',
	'settings.backupGuideTitle': 'Sauvegarder et vérifier en trois étapes',
	'settings.backupGuideExport':
		'Exportez un fichier de sauvegarde. Chiffrez-le si d’autres personnes peuvent lire son emplacement.',
	'settings.backupGuideCopy': 'Copiez le fichier sur un autre appareil ou disque.',
	'settings.backupGuideCheck':
		'Vérifiez la copie. La vérification lit le fichier, compare ses empreintes et ne le modifie pas.',
	'settings.backupGuideStart': 'Démarrer l’export guidé...',
	'settings.backupGuideVerify': 'Vérifier ce fichier de sauvegarde...',
	'settings.backupGuideChoice': 'Chiffrer cette sauvegarde ?',
	'settings.backupGuideChoiceMessage':
		'Un fichier chiffré demande sa phrase secrète à chaque restauration. DeckMark ne peut pas récupérer une phrase perdue.',
	'settings.backupGuideEncrypt': 'Chiffrer',
	'settings.backupGuidePlain': 'Ne pas chiffrer',
	'settings.checkingBackup': 'Vérification de la sauvegarde...',
	'settings.backupCheckFailed':
		'La vérification de la sauvegarde a échoué. Ne comptez pas sur ce fichier. Exportez une nouvelle sauvegarde.',
	'settings.backupCheckWarnings':
		'La sauvegarde peut être restaurée. La vérification a relevé ces points :',
	'settings.backupCheckPassed':
		'La sauvegarde peut être restaurée. Toutes les vérifications ont réussi.',
	'settings.backupCheckMore': '{n} {n|autre|autres} {n|élément|éléments} dans le rapport.',
	'settings.backupReportSave': 'Enregistrer le rapport de vérification',
	'settings.backupReportHint':
		'Le rapport ne contient aucun titre, chemin ou texte de vos documents. DeckMark ne l’envoie pas.',
	'settings.backupReportFailed': 'Le rapport de vérification n’a pas pu être enregistré.',
	'settings.restoreDamageWarning':
		'La vérification d’intégrité a détecté des dommages. Une restauration peut donner des données modifiées ou absentes. Gardez votre bibliothèque actuelle ou utilisez une autre sauvegarde.',
	'backupIssue.file-too-large': 'Le fichier dépasse la limite de sauvegarde de 64 Mio.',
	'backupIssue.invalid-encoding': 'Le fichier n’est pas un texte UTF-8.',
	'backupIssue.truncated': 'Le fichier se termine avant la fin de son texte JSON.',
	'backupIssue.invalid-json': 'Le fichier n’est pas un JSON valide.',
	'backupIssue.invalid-envelope':
		'L’enveloppe de chiffrement est endommagée ou non prise en charge.',
	'backupIssue.passphrase-required':
		'La sauvegarde est chiffrée. Une phrase secrète est nécessaire.',
	'backupIssue.wrong-passphrase':
		'La phrase secrète est incorrecte, ou les données chiffrées sont endommagées.',
	'backupIssue.not-a-backup': 'Le fichier n’est pas une sauvegarde DeckMark.',
	'backupIssue.invalid-schema': 'La version de schéma est absente ou non valide.',
	'backupIssue.unsupported-schema': 'Une version plus récente de DeckMark a créé cette sauvegarde.',
	'backupIssue.invalid-rows': 'Un ou plusieurs éléments enregistrés ne sont pas valides.',
	'backupIssue.invalid-structure': 'La structure de la sauvegarde n’est pas valide.',
	'backupIssue.limit-exceeded': 'La sauvegarde dépasse une limite de restauration.',
	'backupIssue.integrity-absent':
		'La sauvegarde n’a pas de données d’intégrité. Une version plus ancienne l’a créée.',
	'backupIssue.integrity-invalid': 'Les données d’intégrité sont endommagées.',
	'backupIssue.integrity-unsupported': 'Cette version ne peut pas lire les données d’intégrité.',
	'backupIssue.hashing-unavailable':
		'Cet environnement ne peut pas calculer les empreintes SHA-256.',
	'backupIssue.count-mismatch': 'Le nombre d’éléments diffère des données d’intégrité.',
	'backupIssue.hash-mismatch': 'Les données enregistrées diffèrent des données exportées.',
	'backupIssue.document-missing': 'Un document de l’export est absent.',
	'backupIssue.asset-missing': 'Une ressource de projet de l’export est absente.',
	'backupIssue.workspace-reference-missing':
		'Un espace de travail cite un document absent de la sauvegarde.',
	'backupIssue.comment-reference-missing':
		'Un commentaire cite un document absent de la sauvegarde.',
	'backupIssue.link-unresolved': 'Un lien de document n’a pas de cible dans la sauvegarde.',
	'backupIssue.asset-unresolved':
		'Un document de projet affiche une image absente de la sauvegarde.',
	'backupIssue.presentation-invalid': 'Une présentation ne peut pas s’ouvrir en diapositives.'
} as const;
