import { parseMarkdownSource, type MarkdownParserInput } from './markdown-parser';

self.onmessage = async (event: MessageEvent<MarkdownParserInput>) => {
	try {
		const output = await parseMarkdownSource(event.data);
		for (const stage of output.stages) stage.thread = 'worker';
		self.postMessage({ output });
	} catch (error) {
		self.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
