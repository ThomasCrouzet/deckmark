// The commit-msg hook in lefthook.yml reads this file. CI does not lint
// commits, so the published history stays as it is. See CONTRIBUTING.md.
import { englishOnly } from './scripts/ci-commit-language.mjs';

export default {
	extends: ['@commitlint/config-conventional'],
	plugins: [{ rules: { 'english-only': englishOnly } }],
	rules: { 'english-only': [2, 'always'] },
	helpUrl: 'https://github.com/ThomasCrouzet/deckmark/blob/main/CONTRIBUTING.md#commit-messages'
};
