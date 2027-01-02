// The sample documents: the guided tour and the welcome samples.
//
// §P1.9 - The guided tour is opt-in. An explicit button on the Welcome screen
// creates it. Only the two welcome samples below are automatic, and only on a
// first run.
//
// Three files linked by wiki-links `[[Target]]`, matched by filename (see
// `MetaIndex.resolveWikiLink`) - opening them together shows off backlinks
// and the link graph, not just a single empty editor.
//
// The text follows the interface language. Shortcut labels come from the same
// helpers as the rest of the interface, so each platform reads its own keys.

import { detectLocale, LOCALE_STORAGE_KEY, type Locale } from '#lib/i18n/index.js';
import { formatKbd, modKey } from '#lib/platform.js';
import { IS_DESKTOP_EDITION } from './edition';
import { readPreference } from '#lib/preferences.js';
import { db, type DraftRow } from './db';
import { WELCOME_DECK_ID, WELCOME_NOTE_ID } from './files.svelte';
import {
	createDeck,
	createElement,
	createSlide,
	serializePresentation
} from './presentation/model';

export interface DemoDoc {
	name: string;
	content: string;
}

/** Wraps a shortcut, written in Mac notation, as inline code for this platform. */
function key(macShortcut: string): string {
	return `\`${formatKbd(macShortcut)}\``;
}

function englishDemo(): DemoDoc[] {
	const followLink = `\`${modKey()}+click\``;
	const followKey = `\`${formatKbd('⌥')}Enter\``;
	return [
		{
			name: 'Welcome to the DeckMark demo.md',
			content: `# Welcome to the DeckMark demo

A short, offline tour of what DeckMark can do. Nothing here is pinned: multi-select
these three files in the sidebar and trash them whenever you are done.

## Try it

- Switch modes: Edit (${key('⌘⇧Y')}), Source (${key('⌘/')}), Read (${key('⌘R')}).
- Open the command palette (${key('⌘⇧P')}) and run "Links graph" - these three
  files show up as connected nodes.
- Follow a link below: ${followLink} it in Edit mode, or put the caret in it and
  press ${followKey}. In Read mode, a plain click is enough. Once there, look at
  the sidebar: it shows this file as a backlink.

## Explore

- [[Math and diagrams]] - KaTeX math and a live Mermaid diagram.
- [[Task list]] - a markdown checklist you can toggle in Edit mode.
`
		},
		{
			name: 'Math and diagrams.md',
			content: `# Math and diagrams

Back to [[Welcome to the DeckMark demo]].

## Math (KaTeX)

Inline: $E = mc^2$.

Block:

$$
\\frac{d}{dx}\\left( \\int_{0}^{x} f(u)\\,du \\right) = f(x)
$$

## Diagram (Mermaid)

\`\`\`mermaid
graph LR
  A[Write markdown] --> B[Edit or source]
  B --> C[Auto-saved locally]
  C --> D[Export md / PDF / HTML / ZIP]
\`\`\`

Switch to Edit mode (${key('⌘⇧Y')}) - the diagram above renders live as you edit
it, not only in Read mode.
`
		},
		{
			name: 'Task list.md',
			content: `# Task list

Back to [[Welcome to the DeckMark demo]].

A plain markdown checklist - click a box in Edit mode to toggle it.

- [x] Open this demo
- [ ] Switch to Source mode (${key('⌘/')}) and look at the raw markdown
- [ ] Open the command palette (${key('⌘⇧P')})
- [ ] Open the link graph and see these three files connected
- [ ] Delete the demo files when you are done

## Also try (palette & settings)

These stay offline and optional - open them from the command palette (${key('⌘⇧P')})
or Settings (${key('⌘,')}):

- **Presentation mode** - split a note on a line that is only \`---\` into
  fullscreen slides.
- **Version history** - local snapshots with a lightweight diff and restore.
- **Templates** - dated builtins and your own document starters.
- **Encrypted backup** - portable JSON export of drafts, workspaces, and custom templates with an optional AES-GCM passphrase.
`
		}
	];
}

function frenchDemo(): DemoDoc[] {
	const followLink = `\`${modKey()}+clic\``;
	const followKey = `\`${formatKbd('⌥')}Entrée\``;
	return [
		{
			name: 'Bienvenue dans la démo DeckMark.md',
			content: `# Bienvenue dans la démo DeckMark

Une courte visite hors ligne de ce que DeckMark sait faire. Rien n'est épinglé :
sélectionnez ces trois fichiers dans la barre latérale et mettez-les à la corbeille
quand vous avez terminé.

## À essayer

- Changez de mode : Éditer (${key('⌘⇧Y')}), Source (${key('⌘/')}), Lire (${key('⌘R')}).
- Ouvrez la palette de commandes (${key('⌘⇧P')}) et lancez « Graphe des liens » :
  ces trois fichiers apparaissent comme des nœuds reliés.
- Suivez un lien ci-dessous : ${followLink} dessus en mode édition, ou placez le
  curseur dedans et appuyez sur ${followKey}. En mode lecture, un simple clic
  suffit. Une fois sur place, regardez la barre latérale : elle affiche ce fichier
  comme rétrolien.

## À explorer

- [[Maths et diagrammes]] - des formules KaTeX et un diagramme Mermaid en direct.
- [[Liste de tâches]] - une liste de tâches Markdown que vous pouvez cocher en mode édition.
`
		},
		{
			name: 'Maths et diagrammes.md',
			content: `# Maths et diagrammes

Retour à [[Bienvenue dans la démo DeckMark]].

## Maths (KaTeX)

En ligne : $E = mc^2$.

Bloc :

$$
\\frac{d}{dx}\\left( \\int_{0}^{x} f(u)\\,du \\right) = f(x)
$$

## Diagramme (Mermaid)

\`\`\`mermaid
graph LR
  A[Écrire en Markdown] --> B[Édition ou source]
  B --> C[Enregistrement local automatique]
  C --> D[Export md / PDF / HTML / ZIP]
\`\`\`

Passez en mode édition (${key('⌘⇧Y')}) : le diagramme ci-dessus s'affiche en direct
pendant que vous le modifiez, pas seulement en mode lecture.
`
		},
		{
			name: 'Liste de tâches.md',
			content: `# Liste de tâches

Retour à [[Bienvenue dans la démo DeckMark]].

Une simple liste de tâches Markdown : cliquez sur une case en mode édition pour la cocher.

- [x] Ouvrir cette démo
- [ ] Passer en mode Source (${key('⌘/')}) et regarder le Markdown brut
- [ ] Ouvrir la palette de commandes (${key('⌘⇧P')})
- [ ] Ouvrir le graphe des liens et voir ces trois fichiers reliés
- [ ] Supprimer les fichiers de démo quand vous avez terminé

## À essayer aussi (palette et réglages)

Ces fonctions restent hors ligne et facultatives : ouvrez-les depuis la palette de
commandes (${key('⌘⇧P')}) ou les Réglages (${key('⌘,')}) :

- **Mode présentation** - découpez une note en diapositives plein écran avec une
  ligne qui contient seulement \`---\`.
- **Historique des versions** - instantanés locaux avec comparaison légère et restauration.
- **Modèles** - modèles intégrés datés et vos propres modèles de document.
- **Sauvegarde chiffrée** - export JSON portable des brouillons, des espaces de travail et des modèles personnalisés, avec une phrase secrète AES-GCM facultative.
`
		}
	];
}

/** Builds the three linked demo files in the interface language. */
export function demoDocs(locale: Locale): DemoDoc[] {
	return locale === 'fr' ? frenchDemo() : englishDemo();
}

// Issue 951 - The welcome samples of a first run: one note that links to one
// deck. They are ordinary documents, so a backup, a search and the trash
// include them.

/** Builds one slide with a large heading and a short body. */
function sampleSlide(index: number, heading: string, body: string, notes: string) {
	return createSlide({
		id: `welcome-slide-${index}`,
		notes,
		elements: [
			createElement('text', {
				id: `welcome-heading-${index}`,
				x: 96,
				y: 120,
				width: 1088,
				height: 170,
				// The heading style doubles this size. One line must fit the box, also
				// with a wide system font such as DejaVu Sans.
				fontSize: 32,
				content: `# ${heading}`
			}),
			createElement('text', {
				id: `welcome-body-${index}`,
				x: 96,
				y: 310,
				width: 1088,
				height: 290,
				fontSize: 36,
				content: body
			})
		]
	});
}

function welcomeDocs(locale: Locale): [note: DemoDoc, deck: DemoDoc] {
	const palette = key('⌘⇧P');
	const desktop = IS_DESKTOP_EDITION;
	if (locale === 'fr') {
		return [
			{
				name: 'Bienvenue dans DeckMark.md',
				content: `# Bienvenue dans DeckMark

Cette note et la présentation [[Exemple de présentation]] sont dans la même bibliothèque. Chacune est un simple fichier Markdown.

## Ouvrez la présentation et appuyez sur Présenter

1. Ouvrez [[Exemple de présentation]] : sélectionnez-la dans la liste des fichiers, ou utilisez \`${modKey()}+clic\` sur le lien.
2. Appuyez sur **Présenter**. Appuyez sur \`Échap\` pour revenir.

## Ensuite

- Modifiez cette note. DeckMark enregistre chaque changement ${desktop ? 'sur cet ordinateur' : 'dans ce navigateur'}.
- Écrivez \`[[\` et le nom d'un document pour créer un lien.
- Supprimez les deux exemples en une action : ouvrez la palette de commandes (${palette}) et lancez **Supprimer les exemples de bienvenue**.
`
			},
			{
				name: 'Exemple de présentation.md',
				content: serializePresentation(
					createDeck({
						slides: [
							sampleSlide(
								1,
								'Notes et diapositives',
								'Cette présentation est un fichier Markdown, comme la note qui y mène.',
								'Les notes du présentateur restent ici. Les diapositives ne les affichent pas.'
							),
							sampleSlide(
								2,
								'Modifiez sur le canevas',
								'- Faites un double clic sur un texte pour le modifier\n- Faites glisser un élément pour le déplacer\n- Ajoutez une image, une forme ou une flèche',
								''
							),
							sampleSlide(
								3,
								'À vous',
								'Appuyez sur **Échap** pour quitter, puis créez votre présentation.',
								''
							)
						]
					})
				)
			}
		];
	}
	return [
		{
			name: 'Welcome to DeckMark.md',
			content: `# Welcome to DeckMark

This note and the deck [[Sample deck]] are in the same library. Each one is a plain Markdown file.

## Open the deck and press Present

1. Open [[Sample deck]]: select it in the file list, or use \`${modKey()}+click\` on the link.
2. Press **Present**. Press \`Esc\` to come back.

## Next

- Edit this note. DeckMark saves each change ${desktop ? 'on this computer' : 'in this browser'}.
- Type \`[[\` and the name of a document to make a link.
- Delete the two samples in one action: open the command palette (${palette}) and run **Delete the welcome samples**.
`
		},
		{
			name: 'Sample deck.md',
			content: serializePresentation(
				createDeck({
					slides: [
						sampleSlide(
							1,
							'Notes and slides',
							'This deck is a Markdown file, the same as the note that links to it.',
							'Presenter notes stay here. The slides do not show them.'
						),
						sampleSlide(
							2,
							'Edit on the canvas',
							'- Double-click a text to edit it\n- Drag an element to move it\n- Add an image, a shape or an arrow',
							''
						),
						sampleSlide(3, 'Your turn', 'Press **Esc** to leave, then create your own deck.', '')
					]
				})
			)
		}
	];
}

/**
 * Writes the samples when the complete library is empty. One transaction holds
 * the check and the write. Returns the new rows, or no row when content exists.
 */
export async function seedWelcome(): Promise<DraftRow[]> {
	// The locale chunk can still load. Use the same detection as the interface.
	const locale = detectLocale(navigator.language, readPreference(LOCALE_STORAGE_KEY));
	const [note, deck] = welcomeDocs(locale);
	const now = Date.now();
	const row = { createdAt: now, updatedAt: now, origin: 'created', open: true } as const;
	const rows: DraftRow[] = [
		{ ...row, ...note, id: WELCOME_NOTE_ID, order: 0, kind: 'note' },
		{ ...row, ...deck, id: WELCOME_DECK_ID, order: 1, kind: 'presentation' }
	];
	return db.transaction('rw', db.tables, async () => {
		for (const table of db.tables) {
			// The disk-link epoch is metadata, not content.
			if (table.name !== 'metadata' && (await table.count()) > 0) return [];
		}
		await db.drafts.bulkAdd(rows);
		return rows;
	});
}
