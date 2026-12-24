// Name rule of a named version (#949).
//
// The backup reader and the command-line interface use this rule, so the module
// has no storage dependency.

/** Max length of a version name, in UTF-16 units. */
export const MAX_VERSION_LABEL = 80;

/** Returns the stored form of a name, or `null` when the name is not valid. */
export function normalizeVersionLabel(value: string): string | null {
	const label = value
		.replace(/[\s\p{Cc}]+/gu, ' ')
		.trim()
		.normalize('NFC');
	return label.length > 0 && label.length <= MAX_VERSION_LABEL ? label : null;
}
