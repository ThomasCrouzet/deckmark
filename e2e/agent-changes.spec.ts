import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resetAppState, createFirstFile, openRowMenu, writeSourceContent } from './helpers';
import { mockAgentBridge, type AgentMock } from './agent-helpers';
import { selectText } from './source-fidelity-harness';

// The before and after text of a suggestion, and the marks of agent text
// (issue #1031). Serve a Desktop build and set AGENT_DESKTOP=1, as for the
// other agent specs.
test.skip(process.env.AGENT_DESKTOP !== '1', 'Requires a Desktop build and AGENT_DESKTOP=1.');
test.use({ reducedMotion: 'reduce' });

type Mode = 'source' | 'wysiwyg' | 'read';

const FILLER = Array.from({ length: 80 }, (_, n) => `Filler paragraph ${n + 1}.`).join('\n\n');

async function boot(page: Page, content: string): Promise<AgentMock> {
	const mock = await mockAgentBridge(page);
	await resetAppState(page, { mode: 'source' });
	await createFirstFile(page);
	await writeSourceContent(page, content);
	return mock;
}

async function setMode(page: Page, mode: Mode): Promise<void> {
	await page.locator(`button[data-mode="${mode}"]`).first().click();
	await expect(surface(page, mode)).toBeVisible({ timeout: 20_000 });
}

function surface(page: Page, mode: Mode): Locator {
	const selector = { source: '.cm-content', wysiwyg: '.ProseMirror', read: '.mdsh-preview' }[mode];
	return page.locator(selector).first();
}

/** The text of every mark, joined. Spaces and line breaks are not compared. */
async function marked(page: Page, mode: Mode): Promise<string> {
	const parts = await surface(page, mode).locator('.mdsh-agent-mark').allTextContents();
	return parts.join('').replace(/\s+/g, '');
}

async function expectMarked(page: Page, mode: Mode, text: string): Promise<void> {
	await expect.poll(() => marked(page, mode), { timeout: 10_000 }).toBe(text.replace(/\s+/g, ''));
}

async function edit(
	mock: AgentMock,
	before: string,
	after: string,
	level: 'suggest' | 'collaborate' = 'collaborate'
): Promise<void> {
	const result = await mock.deliverAction('edit-text', { before, after }, { level });
	expect(result).toMatchObject({ status: level === 'suggest' ? 'suggested' : 'applied' });
}

/** The text that the app stores for the active document. */
async function stored(page: Page): Promise<string> {
	return page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const rows = request.result.transaction('drafts').objectStore('drafts').getAll();
					rows.onsuccess = () => {
						request.result.close();
						resolve(rows.result[0].content);
					};
				};
			})
	);
}

async function inView(target: Locator): Promise<boolean> {
	return target.evaluate((node) => {
		const box = node.getBoundingClientRect();
		const x = box.left + Math.min(4, box.width / 2);
		const y = box.top + Math.min(4, box.height / 2);
		const hit = document.elementFromPoint(x, y);
		return box.height > 0 && !!hit && (node.contains(hit) || hit.contains(node));
	});
}

test.describe('the change before the decision (issue #1031)', () => {
	for (const mode of ['source', 'wysiwyg'] as const) {
		test(`${mode}: a change outside the visible area shows its text and its place`, async ({
			page
		}) => {
			const mock = await boot(page, `${FILLER}\n\nThe old sentence.\n\nThe end.`);
			await setMode(page, mode);
			await edit(mock, 'The old sentence.', 'The new sentence.', 'suggest');
			await expect(page.getByTestId('agent-suggestion-before')).toContainText('The old sentence.');
			await expect(page.getByTestId('agent-suggestion-after')).toContainText('The new sentence.');
			await page.getByTestId('agent-suggestion-show').click();
			const removed = surface(page, mode).locator('.mdsh-agent-del');
			const added = surface(page, mode).locator('.mdsh-agent-ins');
			await expect(removed).toHaveText('The old sentence.');
			await expect(added).toContainText('The new sentence.');
			await expect.poll(() => inView(removed)).toBe(true);
			await expect.poll(() => inView(added)).toBe(true);
			// The difference does not use color alone.
			await expect(removed).toHaveCSS('text-decoration-line', 'line-through');
			await expect(added).toHaveCSS('text-decoration-line', 'underline');
			expect(await stored(page)).toContain('The old sentence.');
			expect(await stored(page)).not.toContain('The new sentence.');
		});

		test(`${mode}: several lines, an insertion and a deletion`, async ({ page }) => {
			const mock = await boot(page, 'First line.\n\nSecond line.\n\nThird line.');
			await setMode(page, mode);
			const removed = surface(page, mode).locator('.mdsh-agent-del');
			const added = surface(page, mode).locator('.mdsh-agent-ins');
			await edit(mock, 'First line.\n\nSecond line.', 'One.\n\nTwo **bold**.\n\nThree.', 'suggest');
			await expect(page.getByTestId('agent-suggestion-before')).toContainText('Second line.');
			await expect(page.getByTestId('agent-suggestion-after')).toContainText('Two **bold**.');
			await expect
				.poll(async () => (await removed.allTextContents()).join(''))
				.toContain('Second line.');
			await expect(added).toContainText('Three.');
			await page.getByTestId('agent-suggestion-reject').click();
			await expect(removed).toHaveCount(0);

			// An insertion has no removed text.
			await edit(mock, '', '\n\nAdded at the end.', 'suggest');
			await expect(page.getByTestId('agent-suggestion-before')).toBeHidden();
			await expect(page.getByTestId('agent-suggestion-after')).toContainText('Added at the end.');
			await expect(added).toContainText('Added at the end.');
			await expect(removed).toHaveCount(0);
			await page.getByTestId('agent-suggestion-reject').click();

			// A deletion has no added text.
			await edit(mock, 'Second line.', '', 'suggest');
			await expect(page.getByTestId('agent-suggestion-before')).toContainText('Second line.');
			await expect(page.getByTestId('agent-suggestion-after')).toBeHidden();
			await expect(removed).toHaveText('Second line.');
			await expect(added).toHaveCount(0);
			await page.getByTestId('agent-suggestion-accept').click();
			await expect(surface(page, mode)).not.toContainText('Second line.');
			await expect(page.locator('.mdsh-agent-mark')).toHaveCount(0);
		});
	}

	test('Read mode and front matter: the text shows in the bar', async ({ page }) => {
		const mock = await boot(page, '---\nauthor: Ada\n---\n\nalpha beta');
		await setMode(page, 'wysiwyg');
		await edit(mock, 'author: Ada', 'author: Grace', 'suggest');
		await expect(page.getByTestId('agent-suggestion-before')).toContainText('author: Ada');
		await expect(page.getByTestId('agent-suggestion-after')).toContainText('author: Grace');
		await expect(page.getByTestId('agent-suggestion-place')).toBeVisible();
		await page.getByTestId('agent-suggestion-accept').click();
		await expect.poll(() => stored(page)).toBe('---\nauthor: Grace\n---\n\nalpha beta');
		await setMode(page, 'read');
		await edit(mock, 'beta', 'gamma', 'suggest');
		await expect(page.getByTestId('agent-suggestion-before')).toContainText('beta');
		await expect(page.getByTestId('agent-suggestion-after')).toContainText('gamma');
		await page.getByTestId('agent-suggestion-accept').click();
		await expectMarked(page, 'read', 'gamma');
	});

	test('several suggestions: the user goes from one to the next and accepts the one on screen', async ({
		page
	}) => {
		const mock = await boot(page, 'alpha beta gamma');
		await edit(mock, 'alpha', 'ALPHA', 'suggest');
		await edit(mock, 'beta', 'BETA', 'suggest');
		const position = page.getByTestId('agent-suggestion-position');
		await expect(position).toContainText('1');
		await expect(page.getByTestId('agent-suggestion-after')).toContainText('ALPHA');
		await page.getByTestId('agent-suggestion-next').click();
		await expect(page.getByTestId('agent-suggestion-after')).toContainText('BETA');
		await expect(surface(page, 'source').locator('.mdsh-agent-del')).toHaveText('beta');
		await page.getByTestId('agent-suggestion-accept').click();
		await expect.poll(() => stored(page)).toBe('alpha BETA gamma');
		await expect(page.getByTestId('agent-suggestion-after')).toContainText('ALPHA');
	});

	test('a stale suggestion can be closed', async ({ page }) => {
		const mock = await boot(page, 'alpha beta');
		await edit(mock, 'alpha', 'ALPHA', 'suggest');
		await surface(page, 'source').click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.insertText(' gamma');
		await page.getByTestId('agent-suggestion-accept').click();
		const stale = page.getByTestId('agent-suggestion-stale');
		await expect(stale).toBeVisible();
		await stale.getByRole('button').click();
		await expect(stale).toBeHidden();
	});
});

test.describe('the marks of agent text (issue #1031)', () => {
	const MARKUP = 'Use `npm test` and **bold text** with a [link](https://example.com) now.';
	const MARKUP_TEXT = 'Use npm test and bold text with a link now.';

	for (const mode of ['source', 'wysiwyg'] as const) {
		for (const level of ['suggest', 'collaborate'] as const) {
			test(`${mode}, ${level}: the exact agent text is marked in each mode, with inline markup`, async ({
				page
			}) => {
				const mock = await boot(page, 'Intro.\n\nReplace me.\n\nOutro.');
				await setMode(page, mode);
				await edit(mock, 'Replace me.', MARKUP, level);
				if (level === 'suggest') await page.getByTestId('agent-suggestion-accept').click();
				await expectMarked(page, mode, mode === 'source' ? MARKUP : MARKUP_TEXT);
				await setMode(page, 'read');
				await expectMarked(page, 'read', MARKUP_TEXT);
				await setMode(page, 'wysiwyg');
				await expectMarked(page, 'wysiwyg', MARKUP_TEXT);
				await setMode(page, 'source');
				await expectMarked(page, 'source', MARKUP);
				expect(await stored(page)).toBe(`Intro.\n\n${MARKUP}\n\nOutro.`);
			});
		}
	}

	test('lists, a table and a code block keep their marks', async ({ page }) => {
		const mock = await boot(page, 'Intro.\n\nReplace me.\n\nOutro.');
		const block =
			'- one item\n- two items\n\n| Head | Name |\n| ---- | ---- |\n| cell | data |\n\n```js\nconst answer = 42;\n```';
		const text = 'one item two items Head Name cell data const answer = 42;';
		await edit(mock, 'Replace me.', block);
		await expectMarked(page, 'source', block);
		await setMode(page, 'read');
		await expectMarked(page, 'read', text);
		await setMode(page, 'wysiwyg');
		await expectMarked(page, 'wysiwyg', text);
	});

	test('Reject leaves the document and its marks unchanged', async ({ page }) => {
		const mock = await boot(page, 'alpha beta gamma');
		await edit(mock, 'alpha', 'ALPHA');
		await expectMarked(page, 'source', 'ALPHA');
		await edit(mock, 'beta', 'BETA', 'suggest');
		await page.getByTestId('agent-suggestion-reject').click();
		await expectMarked(page, 'source', 'ALPHA');
		await expect(surface(page, 'source')).toHaveText('ALPHA beta gamma');
	});

	test('the marks stay after a close, a reopen and a restart', async ({ page }) => {
		const mock = await boot(page, 'alpha beta');
		await edit(mock, 'alpha', 'ALPHA **one**');
		await expectMarked(page, 'source', 'ALPHA **one**');
		await page.waitForTimeout(900);
		await page.reload();
		await expectMarked(page, 'source', 'ALPHA **one**');
		await page.keyboard.press('Escape');
		const row = page.locator('aside li', {
			has: page.locator('button[aria-label^="Fermer "]')
		});
		await row.first().hover();
		await row.first().locator('button[aria-label^="Fermer "]').click();
		await expect(surface(page, 'source')).toBeHidden();
		await page.getByText('Documents conservés').click();
		await page.locator('aside details button.ui-row').first().click();
		await expectMarked(page, 'source', 'ALPHA **one**');
	});

	test('the toggle hides and shows the marks, keeps its state and changes no byte', async ({
		page
	}) => {
		const mock = await boot(page, 'alpha beta gamma');
		await edit(mock, 'alpha', 'ALPHA');
		await expectMarked(page, 'source', 'ALPHA');
		await page.waitForTimeout(700);
		const before = await stored(page);
		const toggle = page.getByTestId('agent-changes-toggle');
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		for (const mode of ['source', 'wysiwyg', 'read'] as const) {
			await setMode(page, mode);
			await expect(surface(page, mode)).toContainText('ALPHA');
			await expect(page.locator('.mdsh-agent-mark')).toHaveCount(0);
		}
		// The app records a mark while the toggle is off.
		await setMode(page, 'source');
		await edit(mock, 'gamma', 'GAMMA');
		await expect(surface(page, 'source')).toContainText('GAMMA');
		await page.waitForTimeout(900);
		await page.reload();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await expect(page.locator('.mdsh-agent-mark')).toHaveCount(0);
		await toggle.click();
		await expectMarked(page, 'source', 'ALPHAGAMMA');
		expect(await stored(page)).toBe(before.replace('gamma', 'GAMMA'));
	});

	for (const mode of ['source', 'wysiwyg'] as const) {
		test(`${mode}: undo removes the mark and redo restores it`, async ({ page }) => {
			const mock = await boot(page, 'alpha beta gamma');
			await setMode(page, mode);
			await edit(mock, 'gamma', 'GAMMA');
			await expectMarked(page, mode, 'GAMMA');
			await page.waitForTimeout(1500);
			await edit(mock, 'alpha', '**ALPHA**');
			await expectMarked(page, mode, mode === 'source' ? '**ALPHA**GAMMA' : 'ALPHAGAMMA');
			await page.waitForTimeout(1500);
			await surface(page, mode).click();
			await page.keyboard.press('ControlOrMeta+z');
			await expect(surface(page, mode)).toContainText('alpha beta GAMMA');
			await expectMarked(page, mode, 'GAMMA');
			await expect.poll(() => stored(page)).toBe('alpha beta GAMMA');
			await page.keyboard.press(mode === 'source' ? 'ControlOrMeta+y' : 'ControlOrMeta+Shift+z');
			await expect(surface(page, mode)).toContainText('ALPHA');
			await expect.poll(() => stored(page)).toBe('**ALPHA** beta GAMMA');
			await expectMarked(page, mode, mode === 'source' ? '**ALPHA**GAMMA' : 'ALPHAGAMMA');
		});

		test(`${mode}: the marks stay while the user types without a pause`, async ({ page }) => {
			const mock = await boot(page, 'start middle end');
			await setMode(page, mode);
			await edit(mock, 'middle', 'agentwords');
			await surface(page, mode).click();
			await page.keyboard.press('ControlOrMeta+Home');
			for (let n = 0; n < 'start agent'.length; n++) await page.keyboard.press('ArrowRight');
			// The pauses are near the publish delays, so a key arrives in each one.
			const text = 'abcdefghijklmnopqrstuvwxyz'.repeat(2);
			for (const [index, key] of [...text].entries()) {
				await page.keyboard.type(key);
				await page.waitForTimeout((index * 37) % 150);
			}
			await expect(surface(page, mode)).toContainText(`agent${text}words`);
			await page.waitForTimeout(1500);
			await expectMarked(page, mode, 'agentwords');
		});

		test(`${mode}: the text that the user types is not marked`, async ({ page }) => {
			const mock = await boot(page, 'start middle end');
			await setMode(page, mode);
			await edit(mock, 'middle', 'agentwords');
			await expectMarked(page, mode, 'agentwords');
			await surface(page, mode).click();
			await page.keyboard.press('ControlOrMeta+Home');
			for (let n = 0; n < 'start agent'.length; n++) await page.keyboard.press('ArrowRight');
			await page.keyboard.type('USER');
			await expect(surface(page, mode)).toContainText('agentUSERwords');
			await expectMarked(page, mode, 'agentwords');
			// The split mark stays in the other modes and after a restart.
			await page.waitForTimeout(1500);
			await setMode(page, 'read');
			await expect(surface(page, 'read')).toContainText('agentUSERwords');
			await expectMarked(page, 'read', 'agentwords');
			await page.waitForTimeout(700);
			await page.reload();
			await expectMarked(page, 'read', 'agentwords');
			// A letter that equals the letter next to it does not move the mark.
			await setMode(page, 'source');
			await surface(page, 'source').click();
			await page.keyboard.press('ControlOrMeta+Home');
			for (let n = 0; n < 'start '.length; n++) await page.keyboard.press('ArrowRight');
			await page.keyboard.type('a');
			await expect(surface(page, 'source')).toContainText('aagentUSERwords');
			await expect(surface(page, 'source').locator('.mdsh-agent-mark')).toHaveText([
				'agent',
				'words'
			]);
		});
	}

	test('undo of an agent change gives the exact source back', async ({ page }) => {
		const source =
			'|a|b|\n|-|:-:|\n|TARGET|word|\n\n- one\n- NEXT\n\n\n\n1) <b@c.fr> LAST end\n\n\n';
		const mock = await boot(page, source);
		await setMode(page, 'wysiwyg');
		await expect.poll(() => stored(page)).toBe(source);
		const states = [source];
		for (const word of ['TARGET', 'NEXT', 'LAST']) {
			await edit(mock, word, 'agent\n\n\n\n* text');
			states.push(states.at(-1)!.replace(word, 'agent\n\n\n\n* text'));
			await expect.poll(() => stored(page)).toBe(states.at(-1));
		}
		await surface(page, 'wysiwyg').focus();
		for (const state of states.slice(0, -1).reverse()) {
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => stored(page)).toBe(state);
		}
		for (const state of states.slice(1)) {
			await page.keyboard.press('ControlOrMeta+Shift+z');
			await expect.poll(() => stored(page)).toBe(state);
		}
		for (const state of states.slice(0, -1).reverse()) {
			await page.keyboard.press('ControlOrMeta+z');
			await expect.poll(() => stored(page)).toBe(state);
		}
		// The next edit of the user keeps the other bytes too.
		await selectText(page, surface(page, 'wysiwyg'), 'end');
		await page.keyboard.type('END');
		await expect.poll(() => stored(page)).toBe(source.replace('end', 'END'));
	});

	test('typing does not read the complete note again for the marks', async ({ page }) => {
		// The place of the marks needs a list with one item for each character.
		await page.addInitScript(() => {
			const state = window as unknown as { fullReads: number };
			state.fullReads = 0;
			const { join } = Array.prototype;
			Array.prototype.join = function (this: unknown[], separator?: string) {
				if (this.length > 5000) state.fullReads += 1;
				return join.call(this, separator);
			};
		});
		const reads = () => page.evaluate(() => (window as unknown as { fullReads: number }).fullReads);
		const mock = await boot(page, `first line\n\n${'Filler words. '.repeat(600)}\n\nlast line`);
		await setMode(page, 'wysiwyg');
		const typeAtEnd = async (text: string, line: string) => {
			await surface(page, 'wysiwyg').focus();
			await page.keyboard.press('ControlOrMeta+End');
			await page.waitForTimeout(1500);
			const before = await reads();
			await page.keyboard.type(text);
			await expect.poll(() => stored(page)).toContain(line);
			await page.waitForTimeout(500);
			return (await reads()) - before;
		};
		expect.soft(await typeAtEnd(' one', 'last line one'), 'without a mark').toBe(0);
		await edit(mock, 'first line', 'agent words');
		await expectMarked(page, 'wysiwyg', 'agent words');
		await page.waitForTimeout(3000);
		expect.soft(await typeAtEnd(' two', 'last line one two'), 'with a mark').toBe(0);
		// The marks stay correct, and the toggle still works right after a key.
		await expectMarked(page, 'wysiwyg', 'agent words');
		await page.keyboard.type('!');
		const toggle = page.getByTestId('agent-changes-toggle');
		await toggle.click();
		await expect(page.locator('.mdsh-agent-mark')).toHaveCount(0);
		await toggle.click();
		await expectMarked(page, 'wysiwyg', 'agent words');
	});

	test('after an external change only a mark that is found with certainty stays', async ({
		page
	}) => {
		const mock = await boot(page, 'alpha beta gamma\n\nlast');
		await edit(mock, 'beta', 'the agent wrote this sentence');
		await edit(mock, 'last', 'yes');
		await expectMarked(page, 'source', 'the agent wrote this sentence yes');
		await page.waitForTimeout(900);
		// Another program writes the file while the app is closed: the sentence
		// moves, and the short word appears two times.
		await page.goto('about:blank');
		const mutate = async (content: string) => {
			await page.route('**/__mutate__', (route) =>
				route.fulfill({ contentType: 'text/html', body: '<p>x</p>' })
			);
			await page.goto('/__mutate__');
			await page.evaluate(
				(text) =>
					new Promise<void>((resolve, reject) => {
						const request = indexedDB.open('mdsh');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const transaction = request.result.transaction('drafts', 'readwrite');
							const store = transaction.objectStore('drafts');
							const rows = store.getAll();
							rows.onsuccess = () => store.put({ ...rows.result[0], content: text });
							transaction.oncomplete = () => {
								request.result.close();
								resolve();
							};
						};
					}),
				content
			);
		};
		await mutate(
			'New first line.\n\nyes\n\nalpha the agent wrote this sentence gamma\n\nother\n\nyes'
		);
		await page.goto('/');
		await expectMarked(page, 'source', 'the agent wrote this sentence');
	});

	test('the saved file and each export contain no trace', async ({ page }) => {
		const mock = await boot(page, '# Title\n\nalpha beta');
		// The desktop app writes each export through the native disk commands.
		const exported = async (action: string): Promise<Buffer> => {
			const writes = async () =>
				(await mock.invocations()).filter(({ command }) => command.startsWith('disk_write'));
			const count = (await writes()).length;
			await page.locator('#app-toolbar .export-action').click();
			await page.locator(`#export-menu [data-menu-item="${action}"]`).click();
			await expect.poll(async () => (await writes()).length, { timeout: 20_000 }).toBe(count + 1);
			const { args } = (await writes()).at(-1)!;
			return Buffer.from(
				typeof args.content === 'string' ? args.content : (args.contents as number[])
			);
		};
		await edit(mock, 'alpha', 'ALPHA **one**');
		await expectMarked(page, 'source', 'ALPHA **one**');
		await page.waitForTimeout(700);
		const text = '# Title\n\nALPHA **one** beta';
		expect(await stored(page)).toBe(text);
		for (const mode of ['source', 'wysiwyg', 'read'] as const) {
			await setMode(page, mode);
			await expect(surface(page, mode).locator('.mdsh-agent-mark').first()).toBeVisible();
			expect((await exported('export-md')).toString().trim()).toBe(text);
			const html = (await exported('export-html')).toString();
			expect(html).toContain('ALPHA');
			expect(html).not.toMatch(/mdsh-agent|data-agent/);
		}
		const { default: JSZip } = await import('jszip');
		const zip = await JSZip.loadAsync(await exported('export-all'));
		for (const entry of Object.values(zip.files).filter((file) => !file.dir))
			expect(await entry.async('string'), entry.name).not.toMatch(/mdsh-agent|agentMarks/);
		// The print document of the PDF export lives in a shadow root.
		await page.evaluate(() => {
			window.print = () => {};
			new MutationObserver((records) => {
				for (const node of records.flatMap((record) => [...record.addedNodes]))
					if (node instanceof Element && node.shadowRoot)
						(window as unknown as { printed: ShadowRoot }).printed = node.shadowRoot;
			}).observe(document.body, { childList: true });
		});
		await page.locator('#app-toolbar .export-action').click();
		await page.locator('#export-menu [data-menu-item="export-pdf"]').click();
		const printed = () =>
			page.evaluate(() => (window as unknown as { printed?: ShadowRoot }).printed?.innerHTML ?? '');
		await expect.poll(printed, { timeout: 20_000 }).toContain('ALPHA');
		expect(await printed()).not.toMatch(/mdsh-agent|data-agent/);
		// Copied text from the Read view holds no mark.
		await surface(page, 'read').evaluate((article) => {
			getSelection()!.selectAllChildren(article);
		});
		const copied = await page.evaluate(() => {
			const data = new DataTransfer();
			const event = new ClipboardEvent('copy', {
				clipboardData: data,
				bubbles: true,
				cancelable: true
			});
			document.querySelector('.mdsh-preview')!.dispatchEvent(event);
			return data.getData('text/html');
		});
		expect(copied).toContain('ALPHA');
		expect(copied).not.toMatch(/<mark|mdsh-agent/);
		// The print style shows no mark.
		await page.emulateMedia({ media: 'print' });
		await expect(page.locator('.mdsh-agent-mark').first()).toHaveCSS(
			'background-color',
			'rgba(0, 0, 0, 0)'
		);
	});

	test('the stored marks leave this device with the document', async ({ page }) => {
		const mock = await boot(page, 'alpha beta');
		const rows = () =>
			page.evaluate(
				() =>
					new Promise<number>((resolve, reject) => {
						const request = indexedDB.open('mdsh');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const database = request.result;
							const count = database.transaction('agentMarks').objectStore('agentMarks').count();
							count.onsuccess = () => {
								database.close();
								resolve(count.result);
							};
						};
					})
			);
		await edit(mock, 'alpha', 'ALPHA');
		await expect.poll(rows).toBe(1);
		await (await openRowMenu(page)).locator('[data-menu-item="delete"]').click();
		await page.getByRole('dialog').getByRole('button', { name: 'Confirmer', exact: true }).click();
		await expect(page.locator('aside details', { hasText: 'Corbeille' })).toBeVisible();
		// The trash can give the document back, so the marks stay until then.
		const trash = page
			.locator('aside details')
			.filter({ has: page.locator('summary', { hasText: /^Corbeille/ }) });
		await trash.locator('summary').click();
		expect(await rows()).toBe(1);
		await trash.getByRole('checkbox').first().check();
		await trash.getByRole('button', { name: 'Supprimer la sélection', exact: true }).click();
		await page
			.getByRole('dialog')
			.getByRole('button', { name: 'Supprimer définitivement', exact: true })
			.click();
		await expect.poll(rows).toBe(0);
	});

	for (const [theme, mode] of (['dark', 'light'] as const).flatMap((theme) =>
		(['source', 'wysiwyg', 'read'] as const).map((mode) => [theme, mode] as const)
	)) {
		test(`${theme}, ${mode}: keyboard, screen reader text and contrast`, async ({ page }) => {
			const mock = await boot(page, `alpha\n\n${FILLER}\n\nomega`);
			await page.evaluate((value) => localStorage.setItem('mdsh:theme', value), theme);
			await page.waitForTimeout(700);
			await page.reload();
			await expect(surface(page, 'source')).toContainText('omega');
			await edit(mock, 'alpha', 'First agent text');
			await edit(mock, 'omega', 'Second agent text');
			await setMode(page, mode);
			const next = page.getByTestId('agent-changes-next');
			await next.focus();
			await page.keyboard.press('Enter');
			await page.keyboard.press('Enter');
			const second = surface(page, mode).locator('.mdsh-agent-mark', {
				hasText: 'Second agent text'
			});
			await expect.poll(() => inView(second), { message: mode }).toBe(true);
			await expect(page.getByTestId('agent-live-region')).toContainText('Second agent text');
			await page.getByTestId('agent-changes-previous').focus();
			await page.keyboard.press('Enter');
			await expect(page.getByTestId('agent-live-region')).toContainText('First agent text');
			const first = surface(page, mode).locator('.mdsh-agent-mark').first();
			await expect.poll(() => inView(first), { message: mode }).toBe(true);
			// The mark has a shape and a name, not only a color.
			await expect(first).toHaveCSS('text-decoration-line', 'underline');
			expect(await first.evaluate((node) => getComputedStyle(node, '::before').content)).toContain(
				'Texte de l’agent'
			);
			await edit(mock, 'Filler paragraph 1.', 'Changed paragraph.', 'suggest');
			const axe = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
				.analyze();
			expect(
				axe.violations.flatMap(({ id, nodes }) =>
					nodes.map((node) => `${mode} ${id}: ${node.html} ${node.failureSummary}`)
				)
			).toEqual([]);
			await page.getByTestId('agent-suggestion-reject').focus();
			await page.keyboard.press('Enter');
			await expect(page.getByTestId('agent-suggestion-bar')).toBeHidden();
		});
	}

	test('the labels are in English and in French', async ({ page }) => {
		const mock = await boot(page, 'alpha beta');
		await edit(mock, 'alpha', 'ALPHA');
		await edit(mock, 'beta', 'BETA', 'suggest');
		const toggle = page.getByTestId('agent-changes-toggle');
		await expect(toggle).toHaveAccessibleName('Afficher les changements de l’agent');
		await expect(page.getByTestId('agent-suggestion-bar')).toContainText('Texte actuel');
		await expect(page.getByTestId('agent-suggestion-bar')).toContainText('Nouveau texte');
		await page.waitForTimeout(900);
		await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
		await page.reload();
		await expect(toggle).toHaveAccessibleName('Show agent changes');
		await edit(mock, 'beta', 'BETA', 'suggest');
		await expect(page.getByTestId('agent-suggestion-bar')).toContainText('Current text');
		await expect(page.getByTestId('agent-suggestion-bar')).toContainText('New text');
	});
});
