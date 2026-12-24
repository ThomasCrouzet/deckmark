// Commitlint rule `english-only`.
//
// The rule rejects a commit message that is not written in English. It is an
// offline heuristic, not a language detector: it looks for non-Latin words,
// for frequent words of French, Spanish, German, Italian and Portuguese, and
// for accented words. It compares that evidence with the frequent English
// words of the same paragraph. A short message without any such word passes,
// so a reviewer still reads the message.
//
// Text that names another language is not evidence: code spans, quoted text,
// URLs, trailers, Git comment lines and the diff of `git commit --verbose`.

// Words that open a commit subject in another language. One is enough when the
// paragraph has no frequent English word.
const STRONG = new Set(
	`ajoute ajouter ajout corrige corriger supprime supprimer améliore améliorer
	 modifie renomme renommer déplace déplacer nettoie nettoyer
	 réécrit empêche évite affiche permet mise
	 añade agrega elimina actualiza mejora corregir añadir
	 adiciona atualiza melhora aggiunge aggiorna rimuove corregge
	 hinzugefügt hinzufügen behebt behoben entfernt aktualisiert verbessert`.split(/\s+/)
);

// Frequent short words. No entry is a frequent word in English technical text.
const WEAK = new Set(
	`à le la les des du un une est sont dans pour avec sur sans et aux ou qui que
	 quand lors afin depuis cette ces leur leurs pas ne au ce cet son ses
	 el los las una para por pero cuando desde del
	 der das und für mit nicht ist ein eine einen wird beim zum zur auf
	 il gli della delle dei che nel nella sono
	 não uma quando dos das pelo pela`.split(/\s+/)
);

const ENGLISH = new Set(
	`a an the and or of to in on for with without from by at as is are was were be
	 been not no it its this that these those when while after before each every
	 all only one two if then than into so can must do does has have keep add fix
	 update remove use run make stop read write show set let correct replace`.split(/\s+/)
);

// Loan words that English text keeps with their accents.
const LOAN = new Set(['café', 'cafés', 'naïve', 'résumé', 'façade', 'déjà', 'über', 'voilà']);

const SCISSORS = /^# -+ >8 -+$/;
const TRAILER = /^[A-Za-z][A-Za-z-]*(?:-[A-Za-z]+)+: \S/;
const NON_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const ACCENT = /[^\u0000-\u007f]/; // eslint-disable-line no-control-regex

/** @param {string} raw */
function prose(raw) {
	const lines = [];
	for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
		if (SCISSORS.test(line)) break;
		if (line.startsWith('#') || TRAILER.test(line)) continue;
		lines.push(line);
	}
	return lines
		.join('\n')
		.replace(/```[\s\S]*?(?:```|$)/g, ' ')
		.replace(/`[^`]*`/g, ' ')
		.replace(/"[^"\n]*"|«[^»]*»|“[^”]*”/g, ' ')
		.replace(/\b[a-z]+:\/\/\S+/gi, ' ')
		.replace(/^[a-z]+(?:\([^)]*\))?!?:/i, ' ');
}

/**
 * Return the words that show another language, or an empty list.
 * @param {string} raw
 * @returns {string[]}
 */
export function foreignWords(raw) {
	for (const paragraph of prose(raw).split(/\n\s*\n/)) {
		// A token with a dot, slash, digit, hyphen or capital inside is a name.
		const words = paragraph
			.split(/[\s,;:!?()[\]{}]+|[.](?=\s|$)|(?<=\b[cdjlmnst])['’]/iu)
			.filter((word) => /^\p{L}+$/u.test(word))
			.map((word) => word.toLowerCase());
		const nonLatin = words.filter((word) => NON_LATIN.test(word) && word.length > 1);
		if (nonLatin.length > 0) return nonLatin;
		let score = 0;
		let english = 0;
		const found = new Set();
		for (const word of words) {
			if (ENGLISH.has(word)) english += 1;
			if (found.has(word)) continue;
			const points =
				(STRONG.has(word) ? 2 : WEAK.has(word) ? 1 : 0) +
				(ACCENT.test(word) && !LOAN.has(word) ? 1 : 0);
			if (points === 0) continue;
			score += points;
			found.add(word);
		}
		if (score >= 2 && score > english) return [...found];
	}
	return [];
}

/** @param {{ raw?: string | null }} parsed @returns {[boolean, string]} */
export function englishOnly(parsed) {
	const words = foreignWords(parsed.raw ?? '');
	return [
		words.length === 0,
		`Write commit messages in English (found: ${words.slice(0, 5).join(', ')}). Put quoted interface text between backticks.`
	];
}
