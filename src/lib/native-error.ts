import { t } from './i18n/index.js';
import type { MessageKey } from './i18n/index.js';

/** Typed error returned by a desktop command. */
export interface NativeErrorPayload {
	code: string;
	detail?: string;
	/** Project-relative path of another entry that caused the error. */
	path?: string;
}

/** Error raised by the desktop bridge before a command reaches Rust. */
export class NativeCommandError extends Error {
	readonly code: string;
	readonly detail: string;

	constructor(code: string, detail: string) {
		super(detail);
		this.name = 'NativeCommandError';
		this.code = code;
		this.detail = detail;
	}
}

export function nativeErrorCode(error: unknown): string | null {
	if (typeof error !== 'object' || error === null) return null;
	const code = (error as { code?: unknown }).code;
	return typeof code === 'string' && code.length > 0 ? code : null;
}

const MESSAGE_KEYS: Record<string, MessageKey> = {
	capability_expired: 'nativeError.capabilityExpired',
	capability_read_only: 'nativeError.capabilityReadOnly',
	content_conflict: 'nativeError.diskConflict',
	content_too_large: 'nativeError.contentTooLarge',
	extension_not_allowed: 'nativeError.extensionNotAllowed',
	git_command_failed: 'nativeError.gitCommandFailed',
	git_commit_message_invalid: 'nativeError.gitCommitMessageInvalid',
	git_invalid_path: 'nativeError.gitInvalidPath',
	git_no_staged_changes: 'nativeError.gitNoStagedChanges',
	git_output_too_large: 'nativeError.gitOutputTooLarge',
	git_repository_invalid: 'nativeError.gitRepositoryInvalid',
	git_review_required: 'nativeError.gitReviewRequired',
	git_unavailable: 'nativeError.gitUnavailable',
	invalid_path: 'nativeError.invalidPath',
	operation_failed: 'nativeError.operationFailed',
	path_changed: 'nativeError.pathChanged',
	project_entry_invalid: 'nativeError.projectEntryInvalid',
	registry_invalid: 'nativeError.registryInvalid',
	root_revoked: 'nativeError.registryInvalid',
	save_as_same_file: 'nativeError.saveAsSameFile',
	selection_too_many: 'nativeError.tooManyFiles',
	too_many_files: 'nativeError.tooManyFiles',
	unsupported_content: 'nativeError.unsupportedContent',
	unsupported_path: 'nativeError.unsupportedPath'
};

/** Select a localized message from the typed code. Raw details stay out of the UI. */
export function nativeErrorMessage(error: unknown): string {
	const code = nativeErrorCode(error);
	const path = (error as { path?: unknown } | null)?.path;
	return t((code && MESSAGE_KEYS[code]) || 'nativeError.operationFailed', {
		path: typeof path === 'string' ? path : ''
	});
}

/** Diagnostic reason for logs and tests: the typed code, or the internal error text. Not shown as UI text. */
export function nativeErrorDetail(error: unknown): string {
	const code = nativeErrorCode(error);
	if (code) return code;
	return error instanceof Error ? error.message : String(error);
}
