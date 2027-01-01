// Texts of DeckMark Desktop that replace the Web edition texts (issue #1048).
// Only the Desktop build loads them.

import type { MessageKey } from './en';
import type { PerformanceMessageKey } from './performance-en';

export const desktopEn: Partial<Record<MessageKey, string>> = {
	'welcome.persistence':
		'Drafts are saved locally on this computer. Export a backup to protect against storage loss.',
	'landing.privateText':
		'No server and no tracking. Drafts stay on this computer. The app works without a connection.',
	'settings.backupDownloadHint':
		'Keep the exported file in another place, for example on another disk. Check it here before you need to restore it.',
	'settings.aiModelsDesktopUnavailable':
		'Model discovery is not available here. Type the model identifier.',
	'settings.aiDirect': 'Remote provider',
	'settings.fileNavigation':
		'Use Ctrl+Tab for the next file and Ctrl+Shift+Tab for the previous file.',
	'disk.renameUnlinked':
		'DeckMark cannot rename this file on disk. Save the renamed draft to a new file. The original file stays on disk.',
	'settings.shortcutReserved':
		'This combination is reserved by the system or the text editor. Choose another.',
	'settings.shortcutInstructions':
		'Focus a shortcut field, then press Ctrl (Cmd on Mac), optionally Shift, and a letter or punctuation key. System and editing shortcuts are reserved. Changes apply locally.',
	'diskLinks.notSupported': 'Disk links are not available.',
	'files.editOriginalUnavailable':
		'The original file cannot be selected. Open a local file to edit in place.',
	'semantic.enable': 'Enable the local search index on this computer',
	'collection.viewsStorageUnavailable':
		'Saved views cannot be read or stored. Check access to local storage and try again.',
	'palette.clipboardUnavailable': 'Clipboard unavailable.',
	'palette.importDirectoryNotFolder': 'Select a folder, not single files.',
	'settings.storagePersistent': 'Persistent local storage',
	'settings.storageBestEffort': 'Local storage without a retention guarantee',
	'storage.hintDraft': 'Stored in DeckMark only. Not written to a disk file.',
	'storage.hintError': 'DeckMark could not save the draft.',
	'exportProfiles.webLimits': 'Export profiles apply to HTML and PDF only.',
	'slides.audienceBlocked': 'The audience window did not open. Present on one display.',
	'semantic.preferenceNote':
		'Local preferences could not be saved. The choices apply to this session only.'
};

export const performanceDesktopEn: Partial<Record<PerformanceMessageKey, string>> = {
	'performance.description':
		'The dashboard records interaction times on this computer only. The samples stay on this device. The app makes no network request for them and sends no result automatically.',
	'performance.importHint': 'Select an interaction report (JSON) to compare it with your samples.',
	'performance.importCorpus': 'Corpus: {id} version {version}.',
	'performance.importEnvironment':
		'Machine class: {machineClass}. Web engine: {browser} {version}.',
	'performance.comparable':
		'The corpus, machine class and web engine match the local samples. The values can be compared.',
	'performance.notComparable':
		'The report uses a different corpus, machine class or web engine. Do not compare the values.',
	'performance.budgetNote':
		'These times are indicative. They depend on your computer and your library.',
	'performance.storageError': 'The samples could not be stored on this computer.'
};
