/** A title with its shortcut in brackets, or the plain title when no shortcut is set. */
export function withShortcut(title: string, shortcut: string | null | undefined): string {
	return shortcut ? `${title} (${shortcut})` : title;
}
