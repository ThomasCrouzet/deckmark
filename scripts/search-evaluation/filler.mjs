// Deterministic filler documents for the latency and noise measurements. The
// sentences cover subjects that no query names, so they are never relevant.
const SENTENCES = {
	en: [
		'The comet crosses the constellation shortly before dawn.',
		'A bishop pins the knight against the queen after the exchange.',
		'Limestone layers show where the ancient sea withdrew.',
		'The narrow gauge railway climbs through three tunnels.',
		'Worker bees seal the honeycomb with fresh wax.',
		'The surveyor marks the contour lines on the map sheet.',
		'Two actors rehearse the final scene behind the curtain.',
		'The telescope mirror needs a new aluminium coating.',
		'A pawn structure with an open file favours the rooks.',
		'Volcanic glass forms when lava cools within seconds.',
		'The signal box controls eleven sets of points.',
		'The queen bee leaves the hive on a warm afternoon.',
		'Old maps place the village on the wrong side of the valley.',
		'The costume designer dyes the linen with walnut shells.',
		'Saturn stays visible above the horizon until midnight.',
		'The endgame rewards the player with the active king.',
		'Granite boulders mark the edge of the former glacier.',
		'The stationmaster lowers the barrier before the express passes.',
		'Beekeepers feed the colony with syrup in the cold season.',
		'The compass needle points slightly east of true north.',
		'Stagehands paint the wooden scenery in dark green.',
		'Astronomers compare the spectrum of both galaxies.',
		'The opponent declines the gambit and castles early.',
		'Fossil shells appear in the clay below the quarry.'
	],
	fr: [
		"La comète traverse la constellation peu avant l'aube.",
		"Un fou cloue le cavalier contre la dame après l'échange.",
		"Les couches de calcaire montrent le retrait de l'ancienne mer.",
		'Le chemin de fer à voie étroite franchit trois tunnels.',
		'Les ouvrières ferment les alvéoles avec de la cire neuve.',
		'Le géomètre trace les courbes de niveau sur la carte.',
		'Deux comédiens répètent la scène finale derrière le rideau.',
		"Le miroir du télescope attend une nouvelle couche d'aluminium.",
		'Une colonne ouverte avantage les tours face aux pions.',
		'Le verre volcanique se forme quand la lave refroidit.',
		"Le poste d'aiguillage commande onze appareils de voie.",
		'La reine quitte la ruche un après-midi de chaleur.',
		'Les cartes anciennes placent le village du mauvais côté de la vallée.',
		'La costumière teint le lin avec du brou de noix.',
		"Saturne reste visible au-dessus de l'horizon avant minuit.",
		'La finale récompense le joueur dont le roi est actif.',
		"Des blocs de granit marquent la limite de l'ancien glacier.",
		"Le chef de gare abaisse la barrière avant l'express.",
		"L'apiculteur nourrit la colonie avec du sirop par temps froid.",
		"L'aiguille de la boussole dévie légèrement vers l'est.",
		'Les machinistes peignent le décor de bois en vert foncé.',
		'Les astronomes comparent le spectre des deux galaxies.',
		"L'adversaire refuse le gambit et roque très tôt.",
		"Des coquilles fossiles apparaissent dans l'argile sous la carrière."
	]
};

/** Small seeded generator (mulberry32). The same seed gives the same corpus. */
function generator(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = state;
		value = Math.imul(value ^ (value >>> 15), value | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

/** Returns `count` filler notes, half English and half French. */
export function fillerDocuments(count) {
	return Array.from({ length: count }, (_, index) => {
		const language = index % 2 === 0 ? 'en' : 'fr';
		const random = generator(index + 1);
		const sentences = SENTENCES[language];
		const paragraphs = Array.from({ length: 2 + Math.floor(random() * 6) }, () =>
			Array.from(
				{ length: 2 + Math.floor(random() * 4) },
				() => sentences[Math.floor(random() * sentences.length)]
			).join(' ')
		);
		const name = `filler-${String(index + 1).padStart(5, '0')}`;
		return {
			path: `${language}/filler/${name}.md`,
			content: `# ${name}\n\n${paragraphs.join('\n\n')}\n`
		};
	});
}
