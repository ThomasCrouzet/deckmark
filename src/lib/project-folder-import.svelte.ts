import { t } from './i18n/index.js';
import { notify } from './notify.svelte.js';

/**
 * Hands a folder selection from the command palette to the Projects panel.
 * The panel imports it with the same reader and report as its own folder
 * button, so the web "Import a folder" command creates a project.
 */
class ProjectFolderImport {
	pending = $state<File[] | null>(null);

	/** Opens the folder chooser. Call it from the user gesture. */
	choose(): void {
		const input = document.createElement('input');
		input.type = 'file';
		input.multiple = true;
		input.setAttribute('webkitdirectory', '');
		input.onchange = () => {
			const files = Array.from(input.files ?? []);
			if (files.length === 0) return;
			// A browser that ignores the folder chooser lets the user pick
			// single files. They have no folder path, and the project would
			// take the name of the first file.
			if (!files.some((file) => file.webkitRelativePath.includes('/'))) {
				notify.error(t('palette.importDirectoryNotFolder'));
				return;
			}
			this.pending = files;
		};
		input.click();
	}

	/** Returns the pending selection once. */
	take(): File[] | null {
		const files = this.pending;
		this.pending = null;
		return files;
	}
}

export const projectFolderImport = new ProjectFolderImport();
