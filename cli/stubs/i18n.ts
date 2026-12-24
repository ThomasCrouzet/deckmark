import { interpolate } from '../../src/lib/i18n/locale';
import { en, type MessageKey } from '../../src/lib/i18n/messages/en';

export type { MessageKey };

/** Command output is English. The rune store of the application is not loaded. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
	return interpolate(en[key], params);
}
