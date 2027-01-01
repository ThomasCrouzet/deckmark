export const docsCheckEn = {
	'docsCheck.title': 'Documentation check',
	'docsCheck.close': 'Close documentation check',
	'docsCheck.project': 'Project',
	'docsCheck.run': 'Run check',
	'docsCheck.cancel': 'Cancel',
	'docsCheck.running': 'Checking documents...',
	'docsCheck.empty': 'Create a project before you run a documentation check.',
	'docsCheck.noIssues': 'No documentation issues found.',
	'docsCheck.summary':
		'{documents} {documents|document|documents}, {errors} {errors|error|errors}, {warnings} {warnings|warning|warnings}',
	'docsCheck.export': 'Export JSON',
	'docsCheck.exported': 'JSON report downloaded.',
	'docsCheck.exportFailed': 'The JSON report could not be saved.',
	'docsCheck.failed': 'The documentation check failed. Try again.',
	'docsCheck.skipped': 'Not checked',
	'docsCheck.openIssue': 'Open {path} at line {line}',
	'docsCheck.limits': 'Checks stay on this device. No file changes and no network requests.',
	'docsCheck.severity.error': 'Error',
	'docsCheck.severity.warning': 'Warning',
	'docsCheck.issue.anchor-missing': 'Missing anchor "{target}".',
	'docsCheck.issue.fence-unclosed': 'Code fence is not closed.',
	'docsCheck.issue.frontmatter-invalid': 'Invalid YAML front matter.',
	'docsCheck.issue.frontmatter-unclosed': 'Front matter is not closed.',
	'docsCheck.issue.heading-duplicate': 'Duplicate heading anchor "{target}".',
	'docsCheck.issue.heading-hierarchy': 'Heading level jumps near "{target}".',
	'docsCheck.issue.image-alt-missing': 'Image has no alt text.',
	'docsCheck.issue.image-missing': 'Missing image "{target}".',
	'docsCheck.issue.image-remote': 'Remote image "{target}" is not downloaded.',
	'docsCheck.issue.link-ambiguous': 'Several documents match "{target}".',
	'docsCheck.issue.link-missing': 'Missing link target "{target}".',
	'docsCheck.issue.link-outside-project': '"{target}" is outside the project.',
	'docsCheck.issue.presentation-image-empty': 'Presentation image has no source.',
	'docsCheck.issue.presentation-parse-failed': 'Presentation metadata is invalid.',
	'docsCheck.issue.presentation-resource-missing': 'Missing presentation image "{target}".',
	'docsCheck.skip.presentation-layout':
		'Text overflow needs layout measurement. The model clamps element bounds.',
	'docsCheck.skip.remote-resources':
		'Remote resources are not downloaded. The checker reports them as warnings.',
	'docsCheck.skip.html-content': 'Raw HTML content is not validated.',
	'docsCheck.skip.external-anchors': 'Anchors in external pages are not checked.'
} as const;

export type DocsCheckMessageKey = keyof typeof docsCheckEn;
