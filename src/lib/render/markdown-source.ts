/**
 * Tests whether Markdown contains math notation. The inline pattern matches the
 * tokenizer and excludes prices such as "$10" and "$x$5". This avoids loading
 * KaTeX when it is not needed.
 */
export function hasMath(md: string): boolean {
	return /\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\\$|[^\n$])+?(?<!\s)\$(?!\d)/.test(md);
}

/** Quickly tests whether a markdown string contains a Mermaid block. */
export function hasMermaid(md: string): boolean {
	return /^[ \t]*(```|~~~)[ \t]*mermaid\b/m.test(md);
}
