import type { Ctx } from '@milkdown/kit/ctx';
import { remarkStringifyOptionsCtx } from '@milkdown/kit/core';

type StringifyOptions = (typeof remarkStringifyOptionsCtx)['_defaultValue'];
type TextHandler = NonNullable<NonNullable<StringifyOptions['handlers']>['text']>;

/** A line end of any form that Markdown accepts. */
const lineEnd = /(\r\n|\r|\n)/;
/** The spaces and tabs at the start of a segment. */
const leadingRun = /^[ \t]+/;
/** The spaces and tabs at the end of a segment. */
const trailingRun = /[ \t]+$/;

function isLineEnd(value: string | undefined): boolean {
	return value !== undefined && lineEnd.test(value);
}

/**
 * Keep each space or tab that touches a line end, and hand every other byte of
 * the text leaf to the handler of the package.
 *
 * Milkdown 7.23.1 changed `remarkHandlers.text` in `@milkdown/core`: a text leaf
 * that a line end follows now takes `state.safe`, and that call writes the space
 * before the line end as `&#x20;`. Milkdown 7.23.0 returned such a leaf as it
 * was. `mdast-util-to-markdown` writes the space that starts a line the same
 * way, so a paragraph whose text starts with a space takes an entity too.
 *
 * An entity is not the byte that the writer typed. The source restore compares
 * the serializer form with the accepted source bytes, so the entity can reach
 * the saved file and stay there. A run of spaces or tabs that touches a line end
 * stays literal instead. The rest of the leaf keeps the escaping of the package,
 * which reads the leaf value only.
 */
export function byteFaithfulTextHandler(upstream: TextHandler | undefined): TextHandler {
	return (node, parent, state, info) => {
		const value: string = node.value ?? '';
		/** Serialize text with the handler of the package and the given edges. */
		const delegate = (text: string, before: string, after: string) => {
			if (!upstream) return state.safe(text, { ...info, before, after });
			return upstream({ ...node, value: text }, parent, state, { ...info, before, after });
		};
		const parts = value.split(lineEnd);
		const lastIndex = parts.length - 1;
		let result = '';
		let before = info.before ?? '';
		for (let index = 0; index <= lastIndex; index += 1) {
			const part = parts[index] ?? '';
			if (index % 2 === 1) {
				result += part;
				before = '\n';
				continue;
			}
			const lead = leadingRun.exec(part)?.[0] ?? '';
			const rest = part.slice(lead.length);
			const trail = trailingRun.exec(rest)?.[0] ?? '';
			const core = rest.slice(0, rest.length - trail.length);
			const after = trail + (index < lastIndex ? '\n' : (info.after ?? ''));
			// A run at the start of a line, or at the end of one, stays literal. The
			// core then starts at a line start, so it keeps the break context and a
			// leading `#` or `>` still escapes.
			if (lead && (index > 0 || isLineEnd(before))) {
				result += lead;
				result += delegate(core, '\n', after);
			} else result += delegate(lead + core, before, after);
			result += trail;
		}
		return result;
	};
}

/**
 * Install the byte-faithful text handler on one editor context.
 *
 * The handler composes with a handler that another feature already installed,
 * for example the inline math guard of Crepe.
 */
export function configureByteFaithfulTextWhitespace(ctx: Ctx): void {
	ctx.update(remarkStringifyOptionsCtx, (current: StringifyOptions) => ({
		...current,
		handlers: {
			...current.handlers,
			text: byteFaithfulTextHandler(current.handlers?.text)
		}
	}));
}
