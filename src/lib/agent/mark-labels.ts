// The texts of the agent marks and of the suggestion bar (issue #1031).

import { i18n } from '#lib/i18n/index.js';
import { interpolate } from '#lib/i18n/locale.js';
import { agentEn, type AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
import { agentFr } from '#lib/i18n/messages/agent-fr.js';

const messages: Record<string, Record<string, string>> = { en: agentEn, fr: agentFr };

export function agentText(key: AgentMessageKey, params?: Record<string, string | number>): string {
	const template = messages[i18n.locale]?.[key] ?? agentEn[key] ?? key;
	return interpolate(template, params, i18n.locale);
}

/** The new text of a waiting change, beside the text that it replaces. */
export function newTextElement(text: string, block: boolean): HTMLElement {
	const element = document.createElement(block ? 'div' : 'span');
	element.className = 'mdsh-agent-ins';
	element.dataset.agentLabel = agentText('agent.newText');
	element.textContent = text.replace(/^\n+|\n+$/g, '');
	return element;
}
